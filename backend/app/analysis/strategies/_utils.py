"""
Outils partagés par les stratégies : séries ATR, swings (fractales),
figures de rejet, reconstruction H4 depuis H1.
Tout est déterministe : mêmes bougies → même résultat (aucune lecture « à l'œil »).
"""

from typing import Optional


def true_ranges(highs: list[float], lows: list[float], closes: list[float]) -> list[float]:
    """True Range de chaque bougie (la première utilise H-L)."""
    out: list[float] = []
    for i in range(len(closes)):
        if i == 0:
            out.append(highs[0] - lows[0])
        else:
            pc = closes[i - 1]
            out.append(max(highs[i] - lows[i], abs(highs[i] - pc), abs(lows[i] - pc)))
    return out


def atr_series(highs: list[float], lows: list[float], closes: list[float], period: int = 14) -> list[Optional[float]]:
    """ATR de Wilder pour chaque bougie (None tant que la période n'est pas remplie)."""
    trs = true_ranges(highs, lows, closes)
    out: list[Optional[float]] = [None] * len(trs)
    if len(trs) < period:
        return out
    val = sum(trs[:period]) / period
    out[period - 1] = val
    for i in range(period, len(trs)):
        val = (val * (period - 1) + trs[i]) / period
        out[i] = val
    return out


def swing_points(highs: list[float], lows: list[float], left: int = 2, right: int = 2
                 ) -> tuple[list[int], list[int]]:
    """
    Fractales : un swing high est une bougie dont le plus haut dépasse les `left`
    bougies avant et les `right` bougies après (idem pour les swing lows).
    Seuls les swings confirmés (avec `right` bougies après) sont renvoyés.
    """
    sh: list[int] = []
    sl: list[int] = []
    n = len(highs)
    for i in range(left, n - right):
        h = highs[i]
        if all(h > highs[j] for j in range(i - left, i)) and all(h >= highs[j] for j in range(i + 1, i + right + 1)):
            sh.append(i)
        lo = lows[i]
        if all(lo < lows[j] for j in range(i - left, i)) and all(lo <= lows[j] for j in range(i + 1, i + right + 1)):
            sl.append(i)
    return sh, sl


def rejection(o: float, h: float, l: float, c: float, direction: str) -> bool:
    """Rejet de mèche strict : mèche dans le sens du rejet > 2× le corps et > 50 % du range."""
    body = abs(c - o)
    rng = h - l
    if rng <= 0:
        return False
    if direction == "BUY":
        wick = min(o, c) - l
    else:
        wick = h - max(o, c)
    return wick > 2 * max(body, rng * 0.05) and wick >= 0.5 * rng


def engulfing(opens: list[float], closes: list[float], direction: str) -> bool:
    if len(closes) < 2:
        return False
    o, c, po, pc = opens[-1], closes[-1], opens[-2], closes[-2]
    if direction == "BUY":
        return c > o and pc < po and c >= po and o <= pc
    return c < o and pc > po and c <= po and o >= pc


def inside_bar_break(opens: list[float], highs: list[float], lows: list[float],
                     closes: list[float], direction: str) -> bool:
    """La bougie -2 est contenue dans la -3, et la -1 clôture au-delà de la -2 dans le sens voulu."""
    if len(closes) < 3:
        return False
    inside = highs[-2] <= highs[-3] and lows[-2] >= lows[-3]
    if not inside:
        return False
    if direction == "BUY":
        return closes[-1] > highs[-2]
    return closes[-1] < lows[-2]


def resample(opens: list[float], highs: list[float], lows: list[float], closes: list[float],
             factor: int) -> tuple[list[float], list[float], list[float], list[float]]:
    """
    Regroupe `factor` bougies consécutives (ex. 4 × H1 → H4), en partant de la fin
    pour que la dernière bougie reconstruite soit la plus récente.
    Approximation : non alignée sur les heures rondes, suffisant pour des niveaux clés.
    """
    n = len(closes) - (len(closes) % factor)
    start = len(closes) - n
    o, h, l, c = [], [], [], []
    for i in range(start, len(closes), factor):
        o.append(opens[i])
        h.append(max(highs[i:i + factor]))
        l.append(min(lows[i:i + factor]))
        c.append(closes[i + factor - 1])
    return o, h, l, c


def inactive(name: str, reason: str, met: Optional[list[str]] = None,
             failed: Optional[list[str]] = None, score: int = 0):
    from app.analysis.strategies.base import StrategySignal, score_label
    return StrategySignal(
        name=name, direction="NEUTRAL", score=score,
        confidence_label=score_label(score) if score else "Insuffisant",
        entry_reason=reason, conditions_met=met or [], conditions_failed=failed or [],
        active=False,
    )
