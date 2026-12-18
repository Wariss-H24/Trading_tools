"""
Moteur de backtest : rejoue le moteur EN DIRECT (app.analysis.engine.analyze) sur l'historique.

- Même code que le direct : aucun filtre ni TP/SL n'est recopié ici, donc rien ne peut diverger.
- Pas de lookahead : les bougies M5/M15/M30/H1 en cours sont construites minute par minute
  à partir du M1, comme en direct. Le moteur ne voit jamais leur clôture future.
- Cadence : une analyse par clôture M1 (le direct analyse environ chaque seconde).
- TP et SL dans la même bougie M1 → SL d'abord (hypothèse prudente).
- Boom/Crash : un spike contre la position saute le SL. La sortie est comptée au pire
  prix de la bougie, pas au SL (sinon vendre du Boom paraît rentable à tort).

Un seul passage du moteur suffit pour comparer plusieurs ratios et scores minimum :
replay() enregistre les évènements, build_trades() simule ensuite les trades.

⚠ replay() remplace les stores globaux du moteur : à lancer dans son propre processus,
jamais dans celui du serveur.
"""

import logging
import random
import sys
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Optional

# Ajouter le dossier backend au path pour importer app.*
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.analysis import engine as live
from app.analysis.position_manager import compute_tp_sl
from app.analysis.signal_lock import MIN_TICKS_BEFORE_SIGNAL, SignalLockManager
from app.analysis.strategies.config import STRATEGY_KEYS, get_config
from app.assets import get_asset
from app.candle_store import Candle, CandleStore, TIMEFRAMES
from app.journal import MAX_HOLD_MIN
from app.tick_store import Tick, TickStore

logger = logging.getLogger(__name__)

# Coût Multipliers : commission à l'ouverture (fraction du notionnel)
DEFAULT_COST_PCT = 0.0002   # 0.02%

# Chauffe : 60 bougies M15
WARMUP_SECONDS = 60 * 900
# Confiance minimum pour que le direct verrouille (et journalise) un signal
LOCK_MIN_CONFIDENCE = 60


# ─────────────────────────────────────────────
# Structures
# ─────────────────────────────────────────────

@dataclass
class TradeResult:
    kind: str           # "signal" | "control" | "null" | "random"
    direction: str      # "BUY" | "SELL"
    entry_epoch: int
    entry_price: float
    tp: float
    sl: float
    exit_epoch: int
    exit_price: float
    status: str         # "TP" | "SL" | "EXPIRED"
    r_multiple: float   # résultat en R (SL = -1R)
    cost_r: float       # coût en R
    r_net: float        # r_multiple - cost_r
    confidence: int = 0
    strategies_agree: int = 0
    strategy_flags: dict = field(default_factory=dict)


@dataclass
class BacktestResult:
    symbol: str
    days: int
    total_m1_candles: int
    cost_pct: float
    signal_trades: list[TradeResult] = field(default_factory=list)
    control_trades: list[TradeResult] = field(default_factory=list)
    null_trades: list[TradeResult] = field(default_factory=list)


@dataclass
class Entry:
    """Entrée possible à la clôture de la bougie M1 `idx`."""
    idx: int
    direction: str
    confidence: int         # utilisée pour la distance du TP, comme en direct
    atr: Optional[float]    # ATR M5
    regime: str
    unstable: bool = False  # bloquée en direct par la garde « volatilité extrême »
    score: int = 0          # score du consensus
    agree: int = 0
    flags: dict = field(default_factory=dict)


@dataclass
class Replay:
    symbol: str
    analyses: int = 0
    blocked_unstable: int = 0                              # analyses en régime instable
    signals: list[Entry] = field(default_factory=list)     # vrais signaux du moteur
    raw: list[Entry] = field(default_factory=list)         # ≥ 1 stratégie active (avant consensus)
    samples: list[Entry] = field(default_factory=list)     # un instant par M15 (référence hasard)


# ─────────────────────────────────────────────
# Rejeu du moteur en direct
# ─────────────────────────────────────────────

class _Rejected(Exception):
    """Les stratégies refusent (mode strict) : la suite de l'analyse ne peut pas donner de signal."""


@contextmanager
def _patched(**attrs):
    old = {k: getattr(live, k) for k in attrs}
    for k, v in attrs.items():
        setattr(live, k, v)
    try:
        yield
    finally:
        for k, v in old.items():
            setattr(live, k, v)


def _feed(store: CandleStore, c: dict) -> None:
    """Ajoute une bougie M1 close et met à jour la bougie en cours des autres TF."""
    for gran in TIMEFRAMES:
        start = c["epoch"] // gran * gran
        last = store.last_candle(gran)
        if last and last.timestamp == start:
            last.high = max(last.high, c["high"])
            last.low = min(last.low, c["low"])
            last.close = c["close"]
        else:
            store.add_candle(Candle(start, c["open"], c["high"], c["low"], c["close"], gran))


def replay(m1: list[dict], symbol: str, ignore_unstable: bool = False) -> Replay:
    """
    Rejoue analyze() à chaque clôture M1 avec les réglages courants (get_config()).

    ignore_unstable : laisse passer les régimes « instables » et les marque
    (Entry.unstable) au lieu de les bloquer, pour mesurer l'effet de cette garde.
    """
    out = Replay(symbol=symbol)
    strict = get_config().strict
    store, ticks, lock = CandleStore(), TickStore(), SignalLockManager()
    orig_regime = live._volatility_regime_synthetic
    orig_context = live.compute_market_context
    orig_tf = live._analyze_tf
    orig_strategies = live.run_strategies
    orig_position = live.compute_position

    tfs: dict = {}
    state = {"unstable": False, "idx": 0, "plan": None}

    def regime(*a, **k):
        r = orig_regime(*a, **k)
        if r["regime"] == "unstable":
            state["unstable"] = True
            if ignore_unstable:
                return {**r, "regime": "normal"}
        return r

    def context(**k):
        # Seconde garde du direct : ATR M15 jugé « extrême » par market_context
        ctx = orig_context(**k)
        if ctx.volatility == "extreme":
            state["unstable"] = True
            if ignore_unstable:
                return replace(ctx, volatility="high")
        return ctx

    def analyze_tf(gran):
        tf = orig_tf(gran)
        if tf:
            tfs[tf.label] = tf
        return tf

    def entry(direction, confidence, **k) -> Entry:
        ref = tfs.get("5min") or tfs.get("15min")
        worst = max(tfs.values(), key=lambda t: live.REGIME_PRIORITY.get(t.regime, 0))
        return Entry(state["idx"], direction, confidence, ref.atr_val if ref else None,
                     worst.regime, state["unstable"], **k)

    def strategies(**k):
        s = orig_strategies(**k)
        active = {key: (sig.direction, sig.score) for key in STRATEGY_KEYS
                  if (sig := getattr(s, key)).active and sig.direction in ("BUY", "SELL")}
        if active and not s.filtered_out:
            out.raw.append(entry("", 0, flags=active))
        if s.filtered_out or (strict and not s.enter_now):
            raise _Rejected
        return s

    def position(**k):
        state["plan"] = (k["confidence"], k["atr_value"], k["regime"])
        return orig_position(**k)

    log_every = max(len(m1) // 10, 1)
    start = m1[0]["epoch"] + WARMUP_SECONDS
    with _patched(candle_store=store, tick_store=ticks, signal_lock=lock,
                  _volatility_regime_synthetic=regime, compute_market_context=context, _analyze_tf=analyze_tf,
                  run_strategies=strategies, compute_position=position):
        for i, c in enumerate(m1):
            _feed(store, c)
            if c["epoch"] < start:
                continue
            if i % log_every == 0:
                logger.info(f"[BACKTEST] {symbol} {i / len(m1):.0%} — {len(out.signals)} instants de signal")
            ticks.add(Tick(symbol, c["close"], c["epoch"] + 60, 0.01))
            # Le verrou ne sert qu'à stabiliser l'affichage : on analyse chaque instant,
            # build_trades() garantit un seul trade ouvert à la fois (comme le journal).
            lock._locked, lock._tick_count = None, MIN_TICKS_BEFORE_SIGNAL
            tfs.clear()
            state.update(unstable=False, idx=i, plan=None)
            try:
                r = live.analyze(symbol)
            except _Rejected:
                r = None
            out.analyses += 1
            out.blocked_unstable += state["unstable"]
            if tfs and c["epoch"] % 900 == 840:
                out.samples.append(entry("", 80))
            if r is None or r.position is None or r.confidence < LOCK_MIN_CONFIDENCE:
                continue
            conf, atr_val, reg = state["plan"]
            s = r.strategies
            out.signals.append(Entry(
                i, r.signal, conf, atr_val, reg, state["unstable"],
                score=s.final_score if s else 0, agree=s.strategies_agree if s else 0,
                flags={k: getattr(s, k).active for k in STRATEGY_KEYS} if s else {},
            ))
    return out


# ─────────────────────────────────────────────
# Simulation des trades sur bougies M1
# ─────────────────────────────────────────────

def _simulate_trade(
    direction: str, tp: float, sl: float, m1: list[dict],
    start_idx: int, max_hold: int, family: str = "volatility",
) -> tuple[str, int, float]:
    """Retourne (status, exit_idx, exit_price)."""
    buy = direction == "BUY"
    spike_against = family == ("crash" if buy else "boom")
    end = min(start_idx + max_hold, len(m1))
    for i in range(start_idx, end):
        h, l = m1[i]["high"], m1[i]["low"]
        if (l <= sl) if buy else (h >= sl):
            return "SL", i, (l if buy else h) if spike_against else sl
        if (h >= tp) if buy else (l <= tp):
            return "TP", i, tp
    return "EXPIRED", end - 1, m1[end - 1]["close"]


def _trade(kind: str, e: Entry, direction: str, m1: list[dict], symbol: str,
           min_rr: float, cost_pct: float) -> tuple[TradeResult, int]:
    asset = get_asset(symbol)
    price = m1[e.idx]["close"]
    _, _, tp_dist, sl_dist, _ = compute_tp_sl(
        asset, price, direction, e.atr, e.confidence, e.regime, min_rr)
    sign = 1 if direction == "BUY" else -1
    tp, sl = price + sign * tp_dist, price - sign * sl_dist
    status, x, exit_price = _simulate_trade(
        direction, tp, sl, m1, e.idx + 1, min(asset.max_duration, MAX_HOLD_MIN), asset.family)
    r = sign * (exit_price - price) / sl_dist
    cost_r = cost_pct * price / sl_dist
    return TradeResult(
        kind, direction, m1[e.idx]["epoch"], price, tp, sl, m1[x]["epoch"], exit_price, status,
        round(r, 4), round(cost_r, 4), round(r - cost_r, 4), e.confidence, e.agree, e.flags,
    ), x


def build_trades(entries: list[Entry], m1: list[dict], symbol: str, min_rr: float,
                 cost_pct: float = DEFAULT_COST_PCT, kind: str = "signal", with_control: bool = False,
                 ) -> tuple[list[TradeResult], list[TradeResult]]:
    """Trades successifs, un seul ouvert à la fois. Le contrôle est le trade inverse."""
    trades, controls, free_at = [], [], 0
    for e in entries:
        if e.idx < free_at or e.idx + 1 >= len(m1):
            continue
        t, x = _trade(kind, e, e.direction, m1, symbol, min_rr, cost_pct)
        trades.append(t)
        free_at = x + 1
        if with_control:
            inverse = "SELL" if e.direction == "BUY" else "BUY"
            controls.append(_trade("control", e, inverse, m1, symbol, min_rr, cost_pct)[0])
    return trades, controls


def random_entries(rep: Replay, seed: int = 42) -> list[Entry]:
    """Référence : direction tirée au sort, un instant par M15, sur les mêmes données."""
    rng = random.Random(seed)
    return [Entry(e.idx, rng.choice(("BUY", "SELL")), e.confidence, e.atr, e.regime, e.unstable)
            for e in rep.samples]


def run_backtest(
    candles_by_gran: dict[int, list[dict]],
    symbol: str,
    cost_pct: float = DEFAULT_COST_PCT,
    ignore_unstable: bool = False,
) -> BacktestResult:
    """Backtest avec les réglages courants (score, consensus, ratio…)."""
    m1 = candles_by_gran.get(60, [])
    if len(m1) < 100:
        raise ValueError(f"Pas assez de bougies M1 : {len(m1)}")
    rep = replay(m1, symbol, ignore_unstable)
    logger.info(f"[BACKTEST] régime instable : {rep.blocked_unstable / max(rep.analyses, 1):.0%} des analyses")
    result = BacktestResult(symbol, (m1[-1]["epoch"] - m1[0]["epoch"]) // 86400, len(m1), cost_pct)
    result.signal_trades, result.control_trades = build_trades(
        rep.signals, m1, symbol, get_config().min_rr, cost_pct, with_control=True)
    return result


# ─────────────────────────────────────────────
# Test nul — marche aléatoire
# ─────────────────────────────────────────────

def random_walk_m1(m1: list[dict], seed: int = 42, steps: int = 20) -> list[dict]:
    """Bougies M1 d'une marche aléatoire sans tendance, de même volatilité que `m1`."""
    rng = random.Random(seed)
    rets = [m1[i]["close"] / m1[i - 1]["close"] - 1 for i in range(1, len(m1))]
    vol = (sum(r * r for r in rets) / max(len(rets), 1)) ** 0.5 / steps ** 0.5
    price, out = m1[0]["close"], []
    for c in m1:
        path = [price]
        for _ in range(steps):
            path.append(path[-1] * (1 + rng.gauss(0, vol)))
        price = path[-1]
        out.append({"epoch": c["epoch"], "open": path[0], "high": max(path), "low": min(path), "close": price})
    return out


def run_null_test(
    real: BacktestResult, candles_by_gran: dict[int, list[dict]], symbol: str,
    cost_pct: float = DEFAULT_COST_PCT, seed: int = 42,
) -> list[TradeResult]:
    """
    Mêmes instants, directions et distances TP/SL (en %) sur une marche aléatoire.
    Si le moteur gagne autant sur du hasard → pas d'avantage réel.
    """
    m1 = candles_by_gran.get(60, [])
    if not m1 or not real.signal_trades:
        return []
    walk = random_walk_m1(m1, seed)
    index = {c["epoch"]: i for i, c in enumerate(walk)}
    max_hold = min(get_asset(symbol).max_duration, MAX_HOLD_MIN)
    out = []
    for t in real.signal_trades:
        i = index[t.entry_epoch]
        price = walk[i]["close"]
        scale, sign = price / t.entry_price, 1 if t.direction == "BUY" else -1
        tp_dist, sl_dist = abs(t.tp - t.entry_price) * scale, abs(t.entry_price - t.sl) * scale
        tp, sl = price + sign * tp_dist, price - sign * sl_dist
        status, x, exit_price = _simulate_trade(t.direction, tp, sl, walk, i + 1, max_hold)
        r = sign * (exit_price - price) / sl_dist
        out.append(TradeResult("null", t.direction, t.entry_epoch, price, tp, sl, walk[x]["epoch"],
                               exit_price, status, round(r, 4), t.cost_r, round(r - t.cost_r, 4),
                               t.confidence, t.strategies_agree, t.strategy_flags))
    return out
