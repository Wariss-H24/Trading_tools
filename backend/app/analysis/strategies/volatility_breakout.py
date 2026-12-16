"""
Stratégie : Cassure de volatilité (Donchian + ATR) — M15
═════════════════════════════════════════════════════════
Le prix clôture au-delà du plus haut (ou plus bas) des 20 bougies précédentes,
avec une expansion de l'ATR. Zéro subjectivité : la borne est mathématique.

Pour ne pas rater l'accord avec les stratégies de repli, la cassure peut dater
des 3 dernières bougies M15, tant que le prix reste au-delà du canal.

Score max : 100 pts
  Cassure du canal Donchian 20      : 40 pts
  Expansion ATR (vs moyenne 20)     : 25 pts (≥ 1,2× : 25 · ≥ 1,0× : 15)
  Cassure tenue (pas de réintégration) : 20 pts
  Compression avant cassure (squeeze) : 15 pts
Invalidation : prix revenu dans le canal, ou trop loin du niveau (> 1,5 ATR, entrée tardive)
Seuil d'entrée : ≥ 80 pts (expansion ATR ≥ 1,2× ou compression préalable obligatoire)
"""

from typing import Optional

from app.analysis.strategies.base import StrategySignal, score_label
from app.analysis.strategies._utils import atr_series, inactive

NAME = "Cassure de volatilité"
DONCHIAN = 20
LOOKBACK_BREAK = 3
MIN_SCORE = 80


def _bandwidth(closes: list[float], end: int, period: int = 20) -> Optional[float]:
    """Largeur des bandes de Bollinger (4 écarts-types / moyenne) sur closes[end-period:end]."""
    if end < period:
        return None
    w = closes[end - period:end]
    m = sum(w) / period
    if m == 0:
        return None
    var = sum((x - m) ** 2 for x in w) / period
    return 4 * var ** 0.5 / abs(m)


def run(
    opens: list[float], highs: list[float], lows: list[float], closes: list[float],
) -> StrategySignal:
    n = len(closes)
    if n < DONCHIAN + 40:
        return inactive(NAME, "Données M15 insuffisantes")

    atrs = atr_series(highs, lows, closes, 14)
    atr_now = atrs[-1]
    if not atr_now:
        return inactive(NAME, "ATR indisponible")

    met: list[str] = []
    failed: list[str] = []

    # 1. Cassure la plus récente sur les 3 dernières bougies
    direction = "NEUTRAL"
    k = None
    level = 0.0
    for idx in range(n - 1, n - 1 - LOOKBACK_BREAK, -1):
        upper = max(highs[idx - DONCHIAN:idx])
        lower = min(lows[idx - DONCHIAN:idx])
        if closes[idx] > upper:
            direction, k, level = "BUY", idx, upper
            break
        if closes[idx] < lower:
            direction, k, level = "SELL", idx, lower
            break

    if k is None:
        return inactive(NAME, "Pas de cassure du canal Donchian 20 sur les 3 dernières bougies M15",
                        failed=["Prix à l'intérieur du canal Donchian 20 [0]"])

    ago = n - 1 - k
    met.append(f"Clôture {'au-dessus' if direction == 'BUY' else 'en dessous'} du canal Donchian 20 "
               f"({level:.4f}){' il y a ' + str(ago) + ' bougie(s)' if ago else ''} [+40]")
    score = 40

    # Invalidation : réintégration du canal ou entrée trop tardive
    price = closes[-1]
    held = price > level if direction == "BUY" else price < level
    if not held:
        return inactive(NAME, "Fausse cassure : le prix est revenu dans le canal", met,
                        ["Prix revenu dans le canal — cassure invalidée [0]"])
    distance = abs(price - level)
    if distance > 1.5 * atr_now:
        return inactive(NAME, "Entrée trop tardive : prix à plus de 1,5 ATR du niveau cassé", met,
                        [f"Prix à {distance / atr_now:.1f} ATR du niveau — ne pas courir après [0]"])
    score += 20
    met.append("Cassure tenue — aucune réintégration du canal [+20]")

    # 2. Expansion de l'ATR à la bougie de cassure
    prev_atrs = [a for a in atrs[k - 20:k] if a]
    atr_k = atrs[k]
    if prev_atrs and atr_k:
        ratio = atr_k / (sum(prev_atrs) / len(prev_atrs))
        if ratio >= 1.2:
            score += 25
            met.append(f"Expansion ATR {ratio:.2f}× sa moyenne [+25]")
        elif ratio >= 1.0:
            score += 15
            met.append(f"ATR au-dessus de sa moyenne ({ratio:.2f}×) [+15]")
        else:
            failed.append(f"ATR sous sa moyenne ({ratio:.2f}×) — cassure sans énergie [0]")
    else:
        failed.append("Historique ATR insuffisant [0]")

    # 3. Compression avant la cassure (squeeze Bollinger)
    bw_before = _bandwidth(closes, k)
    history = [b for b in (_bandwidth(closes, e) for e in range(k - 40, k)) if b is not None]
    if bw_before is not None and len(history) >= 20:
        rank = sum(1 for b in history if b < bw_before) / len(history)
        if rank <= 0.4:
            score += 15
            met.append(f"Compression avant cassure (largeur Bollinger dans les {rank * 100:.0f} % les plus bas) [+15]")
        else:
            failed.append("Pas de compression préalable des bandes de Bollinger [0]")

    active = score >= MIN_SCORE
    reason = (
        f"Cassure {direction} du canal Donchian 20 à {level:.4f} confirmée par la volatilité. Score {score}/100."
        if active else f"Score {score}/100 < {MIN_SCORE} — cassure peu convaincante."
    )
    return StrategySignal(
        name=NAME, direction=direction if active else "NEUTRAL", score=score,
        confidence_label=score_label(score), entry_reason=reason,
        conditions_met=met, conditions_failed=failed, active=active,
    )
