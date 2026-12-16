"""
Moteur de backtest.

Rejoue le moteur d'analyse bougie par bougie sur des données historiques.
- No lookahead : à l'instant i, le moteur ne voit que les bougies [0..i]
- Quand TP et SL sont dans la même bougie M1 → SL d'abord (hypothèse prudente)
- Enregistre chaque signal + son contrôle inverse (direction opposée)
- Coût Multipliers paramétrable
- Test nul : même backtest sur marche aléatoire de même volatilité
"""

import logging
import random
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

# Ajouter le dossier backend au path pour importer app.*
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.analysis.indicators import (
    atr, ema, macd, rsi, support_resistance,
    bollinger_bands, adx, detect_fvg,
)
from app.analysis.confirmation import check_confirmation
from app.analysis.market_context import compute_market_context
from app.analysis.signal_lock import SignalLockManager
from app.analysis.strategies.scorer import run_all as run_strategies
from app.assets import get_asset
from app.candle_store import CandleStore, Candle, TIMEFRAMES

logger = logging.getLogger(__name__)

# Coût Multipliers : commission à l'ouverture (fraction du notionnel)
DEFAULT_COST_PCT = 0.0002   # 0.02%

# Durée max d'un trade en bougies M1 (60 min)
MAX_HOLD_M1 = 60


# ─────────────────────────────────────────────
# Structures de résultat
# ─────────────────────────────────────────────

@dataclass
class TradeResult:
    kind: str           # "signal" | "control"
    direction: str      # "BUY" | "SELL"
    entry_epoch: int
    entry_price: float
    tp: float
    sl: float
    exit_epoch: Optional[int]
    exit_price: Optional[float]
    status: str         # "TP" | "SL" | "EXPIRED"
    r_multiple: float   # résultat en R (SL = -1R)
    cost_r: float       # coût en R (déduit du r_multiple net)
    r_net: float        # r_multiple - cost_r
    confidence: int
    strategies_agree: int
    strategy_flags: dict  # {trend_pullback: bool, breakout_retest: bool, ...}


@dataclass
class BacktestResult:
    symbol: str
    days: int
    total_m1_candles: int
    cost_pct: float

    # Trades signal
    signal_trades: list[TradeResult] = field(default_factory=list)
    # Trades contrôle (direction inverse)
    control_trades: list[TradeResult] = field(default_factory=list)
    # Trades sur marche aléatoire
    null_trades: list[TradeResult] = field(default_factory=list)


# ─────────────────────────────────────────────
# Store temporaire isolé (pas de singleton)
# ─────────────────────────────────────────────

class _IsolatedStore:
    """
    Remplace candle_store et tick_store pour le backtest.
    Injecte les bougies historiques slice par slice.
    """
    def __init__(self):
        self._store = CandleStore(max_candles=300)

    def load_slice(self, candles_by_gran: dict[int, list[dict]], up_to_idx_m1: int):
        """
        Charge toutes les bougies dont l'epoch <= epoch de la bougie M1 à l'index up_to_idx_m1.
        Respecte le no-lookahead.
        """
        # Réinitialiser
        self._store = CandleStore(max_candles=300)

        m1_list = candles_by_gran.get(60, [])
        if up_to_idx_m1 >= len(m1_list):
            return
        cutoff_epoch = m1_list[up_to_idx_m1]["epoch"]

        for gran, candles in candles_by_gran.items():
            for c in candles:
                if c["epoch"] <= cutoff_epoch:
                    self._store.add_candle(Candle(
                        timestamp=c["epoch"],
                        open=c["open"], high=c["high"],
                        low=c["low"],   close=c["close"],
                        granularity=gran,
                    ))

    @property
    def store(self) -> CandleStore:
        return self._store


# ─────────────────────────────────────────────
# Analyse d'un instant (no-lookahead)
# ─────────────────────────────────────────────

def _analyze_snapshot(
    store: CandleStore,
    current_price: float,
    symbol: str,
    base_amount: float = 100.0,
) -> Optional[dict]:
    """
    Analyse complète sur un snapshot de bougies.
    Retourne un dict avec signal, confidence, tp_dist, sl_dist, strategies.
    Retourne None si données insuffisantes.
    """
    asset = get_asset(symbol)

    # Données M15 (référence principale)
    closes_m15 = store.get_closes(900)
    highs_m15  = store.get_highs(900)
    lows_m15   = store.get_lows(900)
    opens_m15  = store.get_opens(900)

    if len(closes_m15) < 30:
        return None

    # Indicateurs M15
    e20_m15  = ema(closes_m15, 20)
    e50_m15  = ema(closes_m15, 50)
    e200_m15 = ema(closes_m15, 200)
    r14_m15  = rsi(closes_m15, 14)
    m_m15    = macd(closes_m15)
    sr_m15   = support_resistance(highs_m15, lows_m15, 30)
    atr_m15  = atr(highs_m15, lows_m15, closes_m15, 14)
    adx_m15  = adx(highs_m15, lows_m15, closes_m15, 14)

    if atr_m15 is None or atr_m15 <= 0:
        return None

    # Contexte marché
    context = compute_market_context(
        closes=closes_m15, highs=highs_m15, lows=lows_m15,
        ema20=e20_m15, ema50=e50_m15,
        atr_val=atr_m15, price=current_price,
    )

    # Données autres TF
    closes_h1  = store.get_closes(3600)
    opens_h1   = store.get_opens(3600)
    highs_h1   = store.get_highs(3600)
    lows_h1    = store.get_lows(3600)
    closes_m5  = store.get_closes(300)
    opens_m5   = store.get_opens(300)
    highs_m5   = store.get_highs(300)
    lows_m5    = store.get_lows(300)
    closes_m30 = store.get_closes(1800)
    opens_m30  = store.get_opens(1800)
    highs_m30  = store.get_highs(1800)
    lows_m30   = store.get_lows(1800)

    e50_h1  = ema(closes_h1, 50)  if len(closes_h1)  >= 50  else None
    e200_h1 = ema(closes_h1, 200) if len(closes_h1)  >= 200 else None
    e20_m5  = ema(closes_m5, 20)  if len(closes_m5)  >= 20  else None
    e50_m5  = ema(closes_m5, 50)  if len(closes_m5)  >= 50  else None
    e200_m5 = ema(closes_m5, 200) if len(closes_m5)  >= 200 else None
    r14_m5  = rsi(closes_m5, 14)  if len(closes_m5)  >= 15  else None
    m_m5    = macd(closes_m5)     if len(closes_m5)  >= 26  else {}

    atr_series = [abs(closes_m15[i] - closes_m15[i-1]) for i in range(1, len(closes_m15))]
    atr_mean   = sum(atr_series[-20:]) / min(len(atr_series), 20) if atr_series else None

    # 4 Stratégies
    if len(closes_m15) < 50:
        return None

    strategies = run_strategies(
        closes_h1=closes_h1, opens_h1=opens_h1, highs_h1=highs_h1, lows_h1=lows_h1,
        ema50_h1=e50_h1, ema200_h1=e200_h1,
        closes_m15=closes_m15, opens_m15=opens_m15, highs_m15=highs_m15, lows_m15=lows_m15,
        ema20_m15=e20_m15, ema50_m15=e50_m15, ema200_m15=e200_m15,
        rsi_m15=r14_m15,
        support_m15=sr_m15["support"], resistance_m15=sr_m15["resistance"],
        atr_m15=atr_m15, atr_mean_m15=atr_mean,
        adx_m15=adx_m15.get("adx"), adx_regime_m15=adx_m15.get("trend_regime"),
        closes_m5=closes_m5, opens_m5=opens_m5, highs_m5=highs_m5, lows_m5=lows_m5,
        ema20_m5=e20_m5, ema50_m5=e50_m5, ema200_m5=e200_m5,
        rsi_m5=r14_m5,
        macd_line_m5=m_m5.get("macd_line"), macd_signal_m5=m_m5.get("signal_line"),
        macd_prev_m5=None, macd_signal_prev_m5=None,
        atr_m5=atr(highs_m5, lows_m5, closes_m5, 14) if len(closes_m5) >= 15 else None,
        closes_m30=closes_m30, opens_m30=opens_m30, highs_m30=highs_m30, lows_m30=lows_m30,
        current_price=current_price,
    )

    if strategies.filtered_out or not strategies.enter_now:
        return None
    if strategies.final_direction == "NEUTRAL":
        return None

    direction = strategies.final_direction

    # Confirmation structurelle (3 bougies M15)
    confirmation = check_confirmation(
        closes=closes_m15, highs=highs_m15, lows=lows_m15,
        direction=direction, n_candles=3,
    )
    if not confirmation.confirmed:
        return None

    # Volatilité — bloquer si instable
    atr_pct = (atr_m15 / current_price) * 100
    family  = asset.family
    calm_max, normal_max = {"volatility": (0.10, 0.50), "boom": (0.20, 0.80),
                             "crash": (0.20, 0.80), "step": (0.02, 0.10)}.get(family, (0.10, 0.50))
    if atr_pct >= normal_max:
        return None

    # TP / SL en ATR
    tp_factor = asset.volatility_factor
    tp_dist = atr_m15 * tp_factor
    sl_dist = atr_m15 * 1.5

    # Confiance approximative (score scorer)
    confidence = strategies.final_score

    strategy_flags = {
        "trend_pullback":  strategies.trend_pullback.active,
        "breakout_retest": strategies.breakout_retest.active,
        "multi_timeframe": strategies.multi_timeframe.active,
        "volatility_breakout": strategies.volatility_breakout.active,
        "smc":             strategies.smc.active,
        "p2dro":           strategies.p2dro.active,
    }

    return {
        "direction":       direction,
        "confidence":      confidence,
        "tp_dist":         tp_dist,
        "sl_dist":         sl_dist,
        "strategies_agree": strategies.strategies_agree,
        "strategy_flags":  strategy_flags,
    }


# ─────────────────────────────────────────────
# Simulation d'un trade sur bougies M1
# ─────────────────────────────────────────────

def _simulate_trade(
    direction: str,
    entry_price: float,
    tp: float,
    sl: float,
    m1_candles: list[dict],
    start_idx: int,
    cost_pct: float,
) -> tuple[str, int, float]:
    """
    Simule un trade sur les bougies M1 suivant l'entrée.
    Règle prudente : si TP et SL dans la même bougie → SL d'abord.
    Retourne (status, exit_idx, exit_price).
    """
    for i in range(start_idx, min(start_idx + MAX_HOLD_M1, len(m1_candles))):
        c = m1_candles[i]
        h, l = c["high"], c["low"]

        if direction == "BUY":
            sl_hit = l <= sl
            tp_hit = h >= tp
        else:
            sl_hit = h >= sl
            tp_hit = l <= tp

        if sl_hit:
            return "SL", i, sl
        if tp_hit:
            return "TP", i, tp

    # Expiration
    last_idx = min(start_idx + MAX_HOLD_M1, len(m1_candles)) - 1
    return "EXPIRED", last_idx, m1_candles[last_idx]["close"]


def _compute_r(direction: str, entry: float, exit_price: float, sl: float) -> float:
    sl_dist = abs(entry - sl)
    if sl_dist == 0:
        return 0.0
    sign = 1 if direction == "BUY" else -1
    return round(sign * (exit_price - entry) / sl_dist, 4)


# ─────────────────────────────────────────────
# Boucle principale du backtest
# ─────────────────────────────────────────────

def run_backtest(
    candles_by_gran: dict[int, list[dict]],
    symbol: str,
    cost_pct: float = DEFAULT_COST_PCT,
    base_amount: float = 100.0,
    warmup_m15: int = 60,   # bougies M15 de chauffe avant de commencer
) -> BacktestResult:
    """
    Rejoue le moteur bougie par bougie sur les données historiques.
    """
    m1_candles = candles_by_gran.get(60, [])
    m15_candles = candles_by_gran.get(900, [])

    if len(m1_candles) < 100:
        raise ValueError(f"Pas assez de bougies M1 : {len(m1_candles)}")

    days = (m1_candles[-1]["epoch"] - m1_candles[0]["epoch"]) // 86400
    result = BacktestResult(
        symbol=symbol,
        days=days,
        total_m1_candles=len(m1_candles),
        cost_pct=cost_pct,
    )

    isolated = _IsolatedStore()
    lock = SignalLockManager()

    # Warmup : on attend d'avoir assez de bougies M15
    warmup_epoch = m15_candles[warmup_m15]["epoch"] if len(m15_candles) > warmup_m15 else 0

    # Index M1 courant
    last_m15_epoch = 0
    open_signal_until: int = 0   # index M1 jusqu'auquel un trade est en cours

    total = len(m1_candles)
    log_every = max(total // 20, 1)

    for i, m1 in enumerate(m1_candles):
        if i % log_every == 0:
            pct = i / total * 100
            logger.info(f"[BACKTEST] {pct:.0f}% — bougie {i}/{total} — "
                        f"signaux: {len(result.signal_trades)}")

        # Warmup
        if m1["epoch"] < warmup_epoch:
            continue

        # Un trade est déjà en cours → on ne cherche pas de nouveau signal
        if i < open_signal_until:
            continue

        # Charger le snapshot jusqu'à cette bougie (no-lookahead)
        isolated.load_slice(candles_by_gran, i)
        store = isolated.store

        current_price = m1["close"]

        # Recalcul seulement à la clôture d'une bougie M15
        m15_epoch = (m1["epoch"] // 900) * 900
        if m15_epoch == last_m15_epoch:
            continue
        last_m15_epoch = m15_epoch

        # Analyse
        analysis = _analyze_snapshot(store, current_price, symbol, base_amount)
        if analysis is None:
            continue

        direction  = analysis["direction"]
        confidence = analysis["confidence"]
        tp_dist    = analysis["tp_dist"]
        sl_dist    = analysis["sl_dist"]

        entry = current_price
        sign  = 1 if direction == "BUY" else -1
        tp    = entry + sign * tp_dist
        sl    = entry - sign * sl_dist

        # Coût en R
        cost_r = (cost_pct * entry) / sl_dist if sl_dist > 0 else 0.0

        # ── Trade signal ──
        status, exit_idx, exit_price = _simulate_trade(
            direction, entry, tp, sl, m1_candles, i + 1, cost_pct
        )
        r_raw = _compute_r(direction, entry, exit_price, sl)
        r_net = round(r_raw - cost_r, 4)

        result.signal_trades.append(TradeResult(
            kind="signal",
            direction=direction,
            entry_epoch=m1["epoch"],
            entry_price=entry,
            tp=tp, sl=sl,
            exit_epoch=m1_candles[exit_idx]["epoch"] if exit_idx < len(m1_candles) else None,
            exit_price=exit_price,
            status=status,
            r_multiple=r_raw,
            cost_r=cost_r,
            r_net=r_net,
            confidence=confidence,
            strategies_agree=analysis["strategies_agree"],
            strategy_flags=analysis["strategy_flags"],
        ))

        # ── Trade contrôle (direction inverse) ──
        ctrl_dir = "SELL" if direction == "BUY" else "BUY"
        ctrl_tp  = entry - sign * tp_dist
        ctrl_sl  = entry + sign * sl_dist
        c_status, c_exit_idx, c_exit_price = _simulate_trade(
            ctrl_dir, entry, ctrl_tp, ctrl_sl, m1_candles, i + 1, cost_pct
        )
        cr_raw = _compute_r(ctrl_dir, entry, c_exit_price, ctrl_sl)
        cr_net = round(cr_raw - cost_r, 4)

        result.control_trades.append(TradeResult(
            kind="control",
            direction=ctrl_dir,
            entry_epoch=m1["epoch"],
            entry_price=entry,
            tp=ctrl_tp, sl=ctrl_sl,
            exit_epoch=m1_candles[c_exit_idx]["epoch"] if c_exit_idx < len(m1_candles) else None,
            exit_price=c_exit_price,
            status=c_status,
            r_multiple=cr_raw,
            cost_r=cost_r,
            r_net=cr_net,
            confidence=confidence,
            strategies_agree=analysis["strategies_agree"],
            strategy_flags=analysis["strategy_flags"],
        ))

        # Bloquer les prochains signaux jusqu'à la fin de ce trade
        open_signal_until = exit_idx + 1

    return result


# ─────────────────────────────────────────────
# Test nul — marche aléatoire
# ─────────────────────────────────────────────

def run_null_test(
    real_result: BacktestResult,
    candles_by_gran: dict[int, list[dict]],
    symbol: str,
    cost_pct: float = DEFAULT_COST_PCT,
    seed: int = 42,
) -> list[TradeResult]:
    """
    Rejoue les mêmes trades (même instant, même TP/SL en ATR)
    sur une marche aléatoire de même volatilité.
    Si le moteur gagne autant sur du hasard → pas d'edge réel.
    """
    random.seed(seed)
    m1_candles = candles_by_gran.get(60, [])
    if not m1_candles:
        return []

    # Calculer la volatilité réelle (écart-type des rendements M1)
    returns = [
        (m1_candles[i]["close"] - m1_candles[i-1]["close"]) / m1_candles[i-1]["close"]
        for i in range(1, len(m1_candles))
    ]
    vol = (sum(r**2 for r in returns) / len(returns)) ** 0.5 if returns else 0.001

    # Générer une marche aléatoire de même longueur
    start_price = m1_candles[0]["close"]
    null_prices = [start_price]
    for _ in range(len(m1_candles) - 1):
        r = random.gauss(0, vol)
        null_prices.append(null_prices[-1] * (1 + r))

    # Construire des bougies M1 synthétiques
    null_m1 = []
    for i, c in enumerate(m1_candles):
        p = null_prices[i]
        noise = p * vol * 0.5
        null_m1.append({
            "epoch": c["epoch"],
            "open":  p,
            "high":  p + abs(random.gauss(0, noise)),
            "low":   p - abs(random.gauss(0, noise)),
            "close": p,
        })

    # Rejouer les mêmes signaux (même index, même direction, même TP/SL en R)
    null_trades: list[TradeResult] = []
    for sig in real_result.signal_trades:
        # Trouver l'index M1 correspondant à l'epoch du signal
        entry_idx = next(
            (j for j, c in enumerate(null_m1) if c["epoch"] >= sig.entry_epoch),
            None
        )
        if entry_idx is None:
            continue

        entry = null_m1[entry_idx]["close"]
        sl_dist = abs(sig.entry_price - sig.sl) / sig.entry_price * entry
        tp_dist = abs(sig.tp - sig.entry_price) / sig.entry_price * entry
        if sl_dist <= 0:
            continue

        sign = 1 if sig.direction == "BUY" else -1
        tp   = entry + sign * tp_dist
        sl   = entry - sign * sl_dist

        status, exit_idx, exit_price = _simulate_trade(
            sig.direction, entry, tp, sl, null_m1, entry_idx + 1, cost_pct
        )
        r_raw  = _compute_r(sig.direction, entry, exit_price, sl)
        cost_r = (cost_pct * entry) / sl_dist if sl_dist > 0 else 0.0
        r_net  = round(r_raw - cost_r, 4)

        null_trades.append(TradeResult(
            kind="null",
            direction=sig.direction,
            entry_epoch=sig.entry_epoch,
            entry_price=entry,
            tp=tp, sl=sl,
            exit_epoch=null_m1[exit_idx]["epoch"] if exit_idx < len(null_m1) else None,
            exit_price=exit_price,
            status=status,
            r_multiple=r_raw,
            cost_r=cost_r,
            r_net=r_net,
            confidence=sig.confidence,
            strategies_agree=sig.strategies_agree,
            strategy_flags=sig.strategy_flags,
        ))

    return null_trades
