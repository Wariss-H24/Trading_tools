"""
Orchestrateur des 4 stratégies + filtres anti-faux signaux.

Le consensus (stratégies activées, poids, nombre minimum d'accords, score
minimum) est réglable : voir strategies/config.py.

Stratégies (familles distinctes, sans doublon) :
  1. Trend + Pullback v2   — repli EMA20/50 + ADX + rejet (seuil ≥ 80)
  2. Breakout + Retest v2  — niveaux H1/H4 + retest (seuil ≥ 85)
  3. Multi-TF H1/M15/M5    — + momentum RSI 50 / MACD (seuil ≥ 70)
  4. Cassure de volatilité — Donchian 20 + ATR (seuil ≥ 75)
  5. Smart Money (SMC)     — liquidité → BOS/CHoCH → FVG/OB (seuil ≥ 75)
  6. P2dro — Pin Bar + ligne de tendance + divergence RSI (seuil ≥ 75),
     désactivée par défaut en attendant la comparaison au backtest
"""

from dataclasses import dataclass, field
from typing import Optional

from app.analysis.strategies import (
    trend_pullback, breakout_retest, multi_tf, p2dro, volatility_breakout, smc,
)
from app.analysis.strategies.base import StrategySignal, score_label
from app.analysis.strategies.config import StrategyConfig, get_config


@dataclass
class ScorerResult:
    trend_pullback: StrategySignal
    breakout_retest: StrategySignal
    multi_timeframe: StrategySignal
    p2dro: StrategySignal
    volatility_breakout: StrategySignal
    smc: StrategySignal

    final_direction: str
    final_score: int
    final_label: str
    strategies_agree: int

    filters_passed: list[str]
    filters_failed: list[str]
    filtered_out: bool

    verdict: str
    enter_now: bool
    config: Optional[dict] = None

    def to_dict(self) -> dict:
        return {
            "strategies": {
                "trend_pullback":  self.trend_pullback.to_dict(),
                "breakout_retest": self.breakout_retest.to_dict(),
                "multi_timeframe": self.multi_timeframe.to_dict(),
                "volatility_breakout": self.volatility_breakout.to_dict(),
                "smc":             self.smc.to_dict(),
                "p2dro":           self.p2dro.to_dict(),
            },
            "consensus": {
                "direction":        self.final_direction,
                "score":            self.final_score,
                "label":            self.final_label,
                "strategies_agree": self.strategies_agree,
            },
            "filters": {
                "passed":  self.filters_passed,
                "failed":  self.filters_failed,
                "blocked": self.filtered_out,
            },
            "verdict":    self.verdict,
            "enter_now":  self.enter_now,
            "config":     self.config,
        }


def run_all(
    closes_h1: list[float], opens_h1: list[float],
    highs_h1: list[float], lows_h1: list[float],
    ema50_h1: Optional[float], ema200_h1: Optional[float],

    closes_m15: list[float], opens_m15: list[float],
    highs_m15: list[float], lows_m15: list[float],
    ema20_m15: Optional[float], ema50_m15: Optional[float],
    ema200_m15: Optional[float],
    rsi_m15: Optional[float],
    support_m15: Optional[float], resistance_m15: Optional[float],
    atr_m15: Optional[float], atr_mean_m15: Optional[float],
    adx_m15: Optional[float] = None,       # NOUVEAU — ADX M15 pour filtre de range
    adx_regime_m15: Optional[str] = None,  # NOUVEAU — "ranging"|"weak"|"trending"|"strong"

    closes_m5: list[float] = None, opens_m5: list[float] = None,
    highs_m5: list[float] = None, lows_m5: list[float] = None,
    ema20_m5: Optional[float] = None, ema50_m5: Optional[float] = None,
    ema200_m5: Optional[float] = None,
    rsi_m5: Optional[float] = None,
    macd_line_m5: Optional[float] = None, macd_signal_m5: Optional[float] = None,
    macd_prev_m5: Optional[float] = None, macd_signal_prev_m5: Optional[float] = None,
    atr_m5: Optional[float] = None,

    # Données M30 pour P2dro
    closes_m30: Optional[list[float]] = None,
    opens_m30:  Optional[list[float]] = None,
    highs_m30:  Optional[list[float]] = None,
    lows_m30:   Optional[list[float]] = None,

    current_price: float = 0.0,
    config: Optional[StrategyConfig] = None,
) -> ScorerResult:

    filters_passed: list[str] = []
    filters_failed: list[str] = []

    # ── Filtre ADX — bloquer EMA/MACD si marché en range (ADX < 20) ──
    # Ce filtre est le plus important : élimine les faux signaux en marché latéral.
    adx_filter_active = adx_m15 is not None
    is_ranging_market = adx_regime_m15 == "ranging"  # ADX < 20

    if adx_filter_active:
        if is_ranging_market:
            filters_failed.append(
                f"⚠ ADX M15 {adx_m15:.1f} < 20 — marché en range, "
                "signaux EMA/MACD peu fiables"
            )
        elif adx_regime_m15 == "weak":
            filters_passed.append(f"ADX M15 {adx_m15:.1f} — tendance faible (20-25)")
        elif adx_regime_m15 in ("trending", "strong"):
            filters_passed.append(f"ADX M15 {adx_m15:.1f} — tendance {adx_regime_m15} ✓")

    # ── Stratégie 1 : Trend + Pullback ──
    sig1 = trend_pullback.run(
        closes=closes_m15, opens=opens_m15,
        highs=highs_m15, lows=lows_m15,
        ema20=ema20_m15, ema50=ema50_m15, ema200=ema200_m15,
        rsi14=rsi_m15, atr=atr_m15, adx=adx_m15,
    )

    # ── Stratégie 2 : Breakout + Retest ──
    sig2 = breakout_retest.run(
        closes=closes_m15, opens=opens_m15,
        highs=highs_m15, lows=lows_m15,
        atr=atr_m15, atr_mean=atr_mean_m15,
        opens_h1=opens_h1, highs_h1=highs_h1, lows_h1=lows_h1, closes_h1=closes_h1,
    )

    # ── Stratégie : Cassure de volatilité (Donchian + ATR) ──
    sig5 = volatility_breakout.run(
        opens=opens_m15, highs=highs_m15, lows=lows_m15, closes=closes_m15,
    )

    # ── Stratégie : Smart Money Concepts ──
    sig6 = smc.run(
        opens=opens_m15, highs=highs_m15, lows=lows_m15, closes=closes_m15,
    )

    # ── Stratégie 3 : Multi-TF ──
    sig3 = multi_tf.run(
        ema50_h1=ema50_h1, ema200_h1=ema200_h1,
        price_m15=closes_m15[-1] if closes_m15 else None,
        ema20_m15=ema20_m15,
        support_m15=support_m15, resistance_m15=resistance_m15,
        rsi_m15=rsi_m15, atr_m15=atr_m15,
        closes_m5=closes_m5, opens_m5=opens_m5,
        highs_m5=highs_m5, lows_m5=lows_m5,
        macd_line_m5=macd_line_m5, macd_signal_m5=macd_signal_m5,
        macd_prev_m5=macd_prev_m5, macd_signal_prev_m5=macd_signal_prev_m5,
    )

    # ── Stratégie 4 : P2dro (Pin Bar + Divergence RSI + Ligne de tendance) ──
    _m30_opens  = opens_m30  or opens_h1[-10:]  if opens_h1  else []
    _m30_closes = closes_m30 or closes_h1[-10:] if closes_h1 else []
    _m30_highs  = highs_m30  or highs_h1[-10:]  if highs_h1  else []
    _m30_lows   = lows_m30   or lows_h1[-10:]   if lows_h1   else []

    sig4 = p2dro.run(
        opens_h1=opens_h1,   closes_h1=closes_h1,
        highs_h1=highs_h1,   lows_h1=lows_h1,
        opens_m30=_m30_opens,  closes_m30=_m30_closes,
        highs_m30=_m30_highs,  lows_m30=_m30_lows,
        closes_m15=closes_m15,
        support=support_m15, resistance=resistance_m15,
        atr=atr_m15,
        current_price=current_price,
    )

    # ── Consensus pondéré (réglable dans Paramètres → Stratégies) ──
    cfg = config or get_config()
    named = {
        "trend_pullback": sig1, "breakout_retest": sig2,
        "multi_timeframe": sig3, "volatility_breakout": sig5,
        "smc": sig6, "p2dro": sig4,
    }
    considered = [(k, s) for k, s in named.items() if cfg.enabled.get(k, True)]
    n_enabled  = len(considered)
    need       = cfg.required_consensus()
    active     = [(k, s) for k, s in considered if s.active]
    buy_sigs   = [(k, s) for k, s in active if s.direction == "BUY"]
    sell_sigs  = [(k, s) for k, s in active if s.direction == "SELL"]

    def _w(k: str) -> float:
        return cfg.weights.get(k, 1.0)

    def _weighted_score(sigs) -> int:
        total_w = sum(_w(k) for k, _ in sigs)
        return int(sum(s.score * _w(k) for k, s in sigs) / total_w) if total_w else 0

    buy_w  = sum(_w(k) for k, _ in buy_sigs)
    sell_w = sum(_w(k) for k, _ in sell_sigs)

    # Direction : au moins `need` stratégies d'accord ET majorité pondérée
    if len(buy_sigs) >= need and buy_w > sell_w:
        final_dir = "BUY"
        agree     = len(buy_sigs)
        avg_score = _weighted_score(buy_sigs)
    elif len(sell_sigs) >= need and sell_w > buy_w:
        final_dir = "SELL"
        agree     = len(sell_sigs)
        avg_score = _weighted_score(sell_sigs)
    else:
        final_dir = "NEUTRAL"
        agree     = max(len(buy_sigs), len(sell_sigs))
        avg_score = 0

    # Bonus de concordance
    if final_dir != "NEUTRAL":
        if agree >= 4:
            avg_score = min(avg_score + 8, 100)
            filters_passed.append(f"{agree} stratégies concordent (+8 bonus)")
        elif agree == 3:
            avg_score = min(avg_score + 5, 100)
            filters_passed.append("3 stratégies concordent (+5 bonus)")

    # P2dro (si activée) : bonus si alignée, malus si elle contredit
    p2dro_on = cfg.enabled.get("p2dro", True)
    if p2dro_on and sig4.active and sig4.direction == final_dir and final_dir != "NEUTRAL":
        avg_score = min(avg_score + 10, 100)
        filters_passed.append(f"P2dro confirme {final_dir} — méthode prioritaire (+10)")
    elif p2dro_on and sig4.active and sig4.direction != final_dir and final_dir != "NEUTRAL":
        filters_failed.append(
            f"⚠ P2dro dit {sig4.direction} mais consensus dit {final_dir} — prudence"
        )
        avg_score = max(0, avg_score - 5)

    # ── Filtres anti-faux signaux ──
    filtered_out = False

    # Filtre ADX — bloquer les signaux EMA/MACD en marché sans tendance
    # On passe l'ADX M15 depuis le moteur via atr_mean (pas idéal, voir refacto future)
    # Pour l'instant on utilise un proxy : range trop étroit = marché latéral
    if support_m15 and resistance_m15 and atr_m15:
        range_size = resistance_m15 - support_m15
        # Ratio range/ATR — un range serré signale un marché sans direction
        range_atr_ratio = range_size / atr_m15
        if range_atr_ratio < 1.5:
            filters_failed.append(f"⚠ Range trop étroit ({range_size:.4f} < 1.5×ATR) — marché en range")
            filtered_out = True
        elif range_atr_ratio < 3.0:
            filters_passed.append(f"Range modéré ({range_size:.4f} = {range_atr_ratio:.1f}×ATR)")
        else:
            filters_passed.append(f"Range suffisant ({range_size:.4f} ≥ 1.5×ATR) ✓")

    # Filtre taille de bougie — mouvement potentiellement épuisé
    if atr_mean_m15 and len(closes_m15) >= 2 and len(opens_m15) >= 2:
        last_body = abs(closes_m15[-1] - opens_m15[-1])
        if last_body > 2 * atr_mean_m15:
            filters_failed.append(
                f"⚠ Bougie M15 trop grande ({last_body:.4f} > 2×ATR) — mouvement épuisé"
            )
            filtered_out = True
        else:
            filters_passed.append("Taille bougie M15 normale (< 2×ATR)")
        both_on = cfg.enabled.get("trend_pullback", True) and cfg.enabled.get("multi_timeframe", True)
        if both_on and sig1.direction != sig3.direction:
            filters_failed.append(
                f"⚠ Contradiction : Trend+Pullback dit {sig1.direction} "
                f"mais MTF dit {sig3.direction}"
            )
            avg_score = max(0, avg_score - 10)
        elif both_on:
            filters_passed.append(f"Stratégies 1 et 3 concordent ({sig1.direction})")

    if final_dir != "NEUTRAL":
        filters_passed.append(f"{agree}/{n_enabled} stratégies actives et concordantes ✓ (minimum {need})")

    # ── Verdict final ──
    final_label = score_label(avg_score)
    score_ok    = avg_score >= cfg.min_score
    enter_now   = not filtered_out and final_dir != "NEUTRAL" and score_ok
    if final_dir != "NEUTRAL" and not score_ok:
        filters_failed.append(f"⚠ Score {avg_score}/100 sous le minimum requis ({cfg.min_score})")

    p2dro_note = ""
    if p2dro_on and sig4.active and sig4.direction == final_dir:
        p2dro_note = " · ⭐ P2dro confirme"
    elif p2dro_on and sig4.active and sig4.direction != final_dir and final_dir != "NEUTRAL":
        p2dro_note = " · ⚠ P2dro diverge"

    if filtered_out:
        verdict = (
            f"🚫 Signal {final_dir} BLOQUÉ — "
            f"{' | '.join(filters_failed[:1]) or 'filtre anti-faux signal'}"
        )
    elif enter_now:
        verdict = (
            f"✅ Signal {final_dir} — {final_label} ({avg_score}/100). "
            f"{agree}/{n_enabled} stratégies confirment{p2dro_note}."
        )
    elif final_dir != "NEUTRAL":
        verdict = (
            f"⏳ {final_dir} probable mais score {avg_score}/100 "
            f"sous le minimum ({cfg.min_score})."
        )
    else:
        verdict = (
            f"⏳ Pas de consensus — {agree}/{n_enabled} stratégies d'accord "
            f"(minimum {need})."
        )

    return ScorerResult(
        trend_pullback=sig1,
        breakout_retest=sig2,
        multi_timeframe=sig3,
        p2dro=sig4,
        volatility_breakout=sig5,
        smc=sig6,
        final_direction=final_dir,
        final_score=avg_score,
        final_label=final_label,
        strategies_agree=agree,
        filters_passed=filters_passed,
        filters_failed=filters_failed,
        filtered_out=filtered_out,
        verdict=verdict,
        enter_now=enter_now,
        config=cfg.to_dict(),
    )
