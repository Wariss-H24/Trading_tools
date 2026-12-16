"""
Stratégie 1 : Trend + Pullback (v2) — M15
══════════════════════════════════════════
Fusion de trois approches « repli dans la tendance » :
  · Trend + Pullback d'origine (EMA50/200 + bougie de retournement)
  · Retracement dynamique EMA + filtre ADX
  · Zone de valeur EMA20/EMA50 + Pin Bar / Inside Bar
Le RSI est retiré : remplacé par des filtres quantitatifs (ADX, zone EMA).

Règles (BUY ; SELL en miroir) :
  1. Tendance : EMA50 > EMA200 (à défaut EMA20 > EMA50, moins fiable)
  2. Force    : ADX(14) > 25 — sous 20 la stratégie est bloquée (range)
  3. Zone     : la bougie touche l'EMA20 (± 0,25 ATR) en clôturant au-dessus de l'EMA50
  4. Rejet    : mèche basse > 2× le corps, engulfing, ou cassure d'inside bar

Score max : 100 pts
  Tendance EMA      : 30 pts (fallback EMA20/50 : 20)
  ADX               : 15 pts (> 25) · 5 pts (20-25)
  Zone de valeur    : 30 pts
  Rejet / déclencheur : 25 pts
Seuil d'entrée : ≥ 80 pts
"""

from typing import Optional

from app.analysis.strategies.base import StrategySignal, score_label
from app.analysis.strategies._utils import rejection, engulfing, inside_bar_break, inactive

NAME = "Trend + Pullback"
MIN_SCORE = 80


def run(
    closes: list[float],
    opens: list[float],
    highs: list[float],
    lows: list[float],
    ema20: Optional[float],
    ema50: Optional[float],
    ema200: Optional[float],
    rsi14: Optional[float] = None,     # conservé pour compatibilité, non utilisé
    atr: Optional[float] = None,
    adx: Optional[float] = None,
) -> StrategySignal:
    met: list[str] = []
    failed: list[str] = []
    if len(closes) < 3 or not ema20 or not ema50 or not atr:
        return inactive(NAME, "Données insuffisantes (EMA / ATR)")

    # 1. Tendance
    if ema200:
        trend_dir = "BUY" if ema50 > ema200 else "SELL" if ema50 < ema200 else "NEUTRAL"
        trend_score = 30
        trend_txt = f"EMA50 ({ema50:.2f}) {'>' if trend_dir == 'BUY' else '<'} EMA200 ({ema200:.2f})"
    else:
        trend_dir = "BUY" if ema20 > ema50 else "SELL" if ema20 < ema50 else "NEUTRAL"
        trend_score = 20
        trend_txt = f"EMA20 {'>' if trend_dir == 'BUY' else '<'} EMA50 (fallback, EMA200 indisponible)"
    if trend_dir == "NEUTRAL":
        return inactive(NAME, "Pas de tendance claire — attendre", failed=["EMA à plat [0]"])
    # La structure courte doit aller dans le même sens
    if (trend_dir == "BUY" and ema20 < ema50) or (trend_dir == "SELL" and ema20 > ema50):
        return inactive(NAME, "EMA20 et EMA50 contredisent la tendance de fond",
                        failed=[f"Tendance {trend_dir} mais EMA20/EMA50 inversées [0]"])
    met.append(f"Tendance {'haussière' if trend_dir == 'BUY' else 'baissière'} : {trend_txt} [+{trend_score}]")
    score = trend_score

    # 2. Force de la tendance (ADX)
    if adx is not None:
        if adx < 20:
            return inactive(NAME, f"ADX {adx:.1f} < 20 — marché en range, repli non fiable", met,
                            [f"ADX {adx:.1f} < 20 [bloquant]"])
        if adx > 25:
            score += 15
            met.append(f"ADX {adx:.1f} > 25 — tendance établie [+15]")
        else:
            score += 5
            met.append(f"ADX {adx:.1f} — tendance faible (20-25) [+5]")
    else:
        failed.append("ADX indisponible [0]")

    # 3. Zone de valeur : touche l'EMA20, clôture du bon côté de l'EMA50
    o, h, l, c = opens[-1], highs[-1], lows[-1], closes[-1]
    tol = 0.25 * atr
    if trend_dir == "BUY":
        in_zone = l <= ema20 + tol and c > ema50
    else:
        in_zone = h >= ema20 - tol and c < ema50
    if in_zone:
        score += 30
        met.append(f"Repli dans la zone de valeur EMA20 ({ema20:.2f}) / EMA50 ({ema50:.2f}) [+30]")
    else:
        failed.append(
            f"Pas de repli sur l'EMA20 ({ema20:.2f}) ou clôture au-delà de l'EMA50 ({ema50:.2f}) [0]"
        )

    # 4. Déclencheur de rejet
    trigger = None
    if rejection(o, h, l, c, trend_dir):
        trigger = "Pin Bar (mèche > 2× le corps)"
    elif engulfing(opens, closes, trend_dir):
        trigger = "Engulfing"
    elif inside_bar_break(opens, highs, lows, closes, trend_dir):
        trigger = "Cassure d'Inside Bar"
    if trigger:
        score += 25
        met.append(f"Rejet confirmé : {trigger} [+25]")
    else:
        failed.append("Aucun rejet strict (pin bar, engulfing ou inside bar) [0]")

    active = score >= MIN_SCORE
    reason = (
        f"Tendance {trend_dir} — repli dans la zone EMA20/EMA50 avec {trigger}. Score {score}/100."
        if active else f"Score {score}/100 < {MIN_SCORE}. Attendre un repli sur l'EMA20 avec rejet."
    )
    return StrategySignal(
        name=NAME, direction=trend_dir if active else "NEUTRAL", score=score,
        confidence_label=score_label(score), entry_reason=reason,
        conditions_met=met, conditions_failed=failed, active=active,
    )
