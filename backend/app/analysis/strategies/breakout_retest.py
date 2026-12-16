"""
Stratégie 2 : Breakout + Retest (v2) — niveaux H1/H4, entrée M15
═════════════════════════════════════════════════════════════════
Fusion de Breakout + Retest d'origine et de « Break & Retest sur niveau clé » :
  1. Niveaux clés = swings H4 (reconstruits depuis le H1) et H1
  2. Cassure franche : une bougie M15 clôture au-delà du niveau (≥ 0,2 ATR)
     dans les 12 dernières bougies M15 (3 h)
  3. Retest : la bougie actuelle revient toucher le niveau (± 0,3 ATR)
     et clôture du bon côté
  4. Déclencheur : Pin Bar ou Engulfing sur le retest

Score max : 100 pts
  Cassure d'un niveau H1 : 35 pts (niveau H4 : 40 pts)
  Retest du niveau       : 30 pts
  Déclencheur            : 20 pts
  Mouvement non épuisé   : 10 pts (bougie de cassure ≤ 2 ATR)
Seuil d'entrée : ≥ 85 pts
"""

from typing import Optional

from app.analysis.strategies.base import StrategySignal, score_label
from app.analysis.strategies._utils import (
    swing_points, rejection, engulfing, resample, inactive,
)

NAME = "Breakout + Retest"
MIN_SCORE = 85
BREAK_LOOKBACK = 12      # bougies M15


def _key_levels(opens_h1, highs_h1, lows_h1, closes_h1) -> list[tuple[float, str]]:
    """Swings H4 et H1 récents → [(niveau, 'H4'|'H1')]. H4 en premier (prioritaire)."""
    levels: list[tuple[float, str]] = []
    if len(closes_h1) >= 40:
        o4, h4, l4, c4 = resample(opens_h1, highs_h1, lows_h1, closes_h1, 4)
        sh, sl = swing_points(h4, l4, 2, 2)
        levels += [(h4[i], "H4") for i in sh[-6:]] + [(l4[i], "H4") for i in sl[-6:]]
    if len(closes_h1) >= 10:
        sh, sl = swing_points(highs_h1[-120:], lows_h1[-120:], 2, 2)
        hh, ll = highs_h1[-120:], lows_h1[-120:]
        levels += [(hh[i], "H1") for i in sh[-8:]] + [(ll[i], "H1") for i in sl[-8:]]
    return levels


def run(
    closes: list[float],
    opens: list[float],
    highs: list[float],
    lows: list[float],
    atr: Optional[float],
    atr_mean: Optional[float] = None,
    opens_h1: Optional[list[float]] = None,
    highs_h1: Optional[list[float]] = None,
    lows_h1: Optional[list[float]] = None,
    closes_h1: Optional[list[float]] = None,
) -> StrategySignal:
    if len(closes) < BREAK_LOOKBACK + 3 or not atr:
        return inactive(NAME, "Données M15 insuffisantes")
    if not closes_h1 or len(closes_h1) < 10:
        return inactive(NAME, "Données H1 insuffisantes pour les niveaux clés")

    levels = _key_levels(opens_h1, highs_h1, lows_h1, closes_h1)
    if not levels:
        return inactive(NAME, "Aucun niveau clé H1/H4 détecté")

    n = len(closes)
    min_break = 0.2 * atr
    best = None   # (score_cassure, direction, niveau, tf, index cassure)

    # Cassure la plus récente d'un niveau clé, hors bougie actuelle (qui doit être le retest)
    for i in range(n - 2, n - 2 - BREAK_LOOKBACK, -1):
        for lvl, tf in levels:
            up = closes[i] > lvl + min_break and closes[i - 1] <= lvl
            down = closes[i] < lvl - min_break and closes[i - 1] >= lvl
            if up or down:
                pts = 40 if tf == "H4" else 35
                if best is None or pts > best[0]:
                    best = (pts, "BUY" if up else "SELL", lvl, tf, i)
        if best:
            break

    if best is None:
        return inactive(NAME, "Aucune cassure franche d'un niveau H1/H4 sur les 3 dernières heures",
                        failed=["Pas de cassure de niveau clé [0]"])

    pts, direction, level, tf, bi = best
    met = [f"Cassure {'haussière' if direction == 'BUY' else 'baissière'} du niveau {tf} {level:.4f} [+{pts}]"]
    failed: list[str] = []
    score = pts

    # Invalidation : une clôture est revenue franchement de l'autre côté depuis la cassure
    after = closes[bi + 1:]
    if direction == "BUY" and any(c < level - min_break for c in after):
        return inactive(NAME, "Cassure échouée — le prix est repassé sous le niveau", met)
    if direction == "SELL" and any(c > level + min_break for c in after):
        return inactive(NAME, "Cassure échouée — le prix est repassé au-dessus du niveau", met)

    # Retest sur la bougie actuelle
    o, h, l, c = opens[-1], highs[-1], lows[-1], closes[-1]
    tol = 0.3 * atr
    if direction == "BUY":
        retest = l <= level + tol and c > level
    else:
        retest = h >= level - tol and c < level
    if retest:
        score += 30
        met.append(f"Retest du niveau {level:.4f} et clôture du bon côté [+30]")
    else:
        failed.append(f"Retest pas encore fait (niveau {level:.4f}) [0]")

    # Déclencheur sur le retest
    if retest and (rejection(o, h, l, c, direction) or engulfing(opens, closes, direction)):
        score += 20
        met.append("Pin Bar / Engulfing sur le retest [+20]")
    elif retest:
        failed.append("Pas de figure de rejet sur le retest [0]")

    # Mouvement non épuisé
    ref = atr_mean or atr
    if abs(closes[bi] - opens[bi]) <= 2 * ref:
        score += 10
        met.append("Bougie de cassure normale (≤ 2 ATR) [+10]")
    else:
        failed.append("Bougie de cassure > 2 ATR — mouvement peut-être épuisé [0]")

    active = score >= MIN_SCORE
    reason = (
        f"Cassure {direction} du niveau {tf} {level:.4f} puis retest validé. Score {score}/100."
        if active else f"Score {score}/100 < {MIN_SCORE}. Surveiller le retest du niveau {level:.4f}."
    )
    return StrategySignal(
        name=NAME, direction=direction if active else "NEUTRAL", score=score,
        confidence_label=score_label(score), entry_reason=reason,
        conditions_met=met, conditions_failed=failed, active=active,
    )
