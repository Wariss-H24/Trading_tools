"""
Calcul des indicateurs techniques (sans dépendances externes).
Opère sur des listes de prix (floats) ou OHLC.
"""

from typing import Optional


# ─────────────────────────────────────────────
# MOYENNES MOBILES
# ─────────────────────────────────────────────

def ema(prices: list[float], period: int) -> Optional[float]:
    """EMA — Exponential Moving Average."""
    if len(prices) < period:
        return None
    k = 2 / (period + 1)
    val = sum(prices[:period]) / period
    for p in prices[period:]:
        val = p * k + val * (1 - k)
    return round(val, 4)


def ema_series(prices: list[float], period: int) -> list[float]:
    """Série EMA complète (pour MACD)."""
    if len(prices) < period:
        return []
    k = 2 / (period + 1)
    series = [sum(prices[:period]) / period]
    for p in prices[period:]:
        series.append(p * k + series[-1] * (1 - k))
    return series



# ─────────────────────────────────────────────
# MOMENTUM
# ─────────────────────────────────────────────

def rsi(prices: list[float], period: int = 14) -> Optional[float]:
    """RSI — Relative Strength Index (Wilder's smoothing)."""
    return rsi_tail(prices, 1, period)[-1]


def rsi_tail(prices: list[float], count: int, period: int = 14) -> list[Optional[float]]:
    """
    Les `count` dernières valeurs du RSI, en une seule passe
    (identique à rsi(prices[:i + 1]) pour chacune des `count` dernières bougies).
    """
    n = len(prices)
    out: list[Optional[float]] = []
    ag = al = 0.0
    first = n - count   # premier index à renvoyer
    for i in range(1, n):
        d = prices[i] - prices[i - 1]
        gain, loss = (d, 0) if d > 0 else (0, -d)
        if i <= period:
            ag += gain
            al += loss
            if i == period:
                ag /= period
                al /= period
        else:
            ag = (ag * (period - 1) + gain) / period
            al = (al * (period - 1) + loss) / period
        if i >= first and i >= period:
            out.append(100.0 if al == 0 else round(100 - (100 / (1 + ag / al)), 2))
    return [None] * (count - len(out)) + out


def macd(
    prices: list[float],
    fast: int = 12,
    slow: int = 26,
    signal_period: int = 9,
) -> dict[str, Optional[float]]:
    """MACD — Moving Average Convergence Divergence."""
    empty = {"macd_line": None, "signal_line": None, "histogram": None}
    if len(prices) < slow:
        return empty

    fast_s = ema_series(prices, fast)
    slow_s = ema_series(prices, slow)

    offset = slow - fast
    if offset >= len(fast_s):
        return empty

    macd_s = [fast_s[i + offset] - slow_s[i] for i in range(len(slow_s))]
    if not macd_s:
        return empty

    macd_val = round(macd_s[-1], 4)
    signal_val = None
    hist_val = None

    if len(macd_s) >= signal_period:
        k = 2 / (signal_period + 1)
        sig = sum(macd_s[:signal_period]) / signal_period
        for m in macd_s[signal_period:]:
            sig = m * k + sig * (1 - k)
        signal_val = round(sig, 4)
        hist_val = round(macd_val - signal_val, 4)

    return {"macd_line": macd_val, "signal_line": signal_val, "histogram": hist_val}


# ─────────────────────────────────────────────
# VOLATILITÉ
# ─────────────────────────────────────────────

def atr(
    highs: list[float],
    lows: list[float],
    closes: list[float],
    period: int = 14,
) -> Optional[float]:
    """
    ATR — Average True Range (Wilder).
    True Range = max(H-L, |H-Cprev|, |L-Cprev|)
    """
    if len(closes) < period + 1:
        return None
    trs = []
    for i in range(1, len(closes)):
        # = max(H-L, |H-Cprev|, |L-Cprev|), sans appels de fonction (boucle très sollicitée)
        h, l, cp = highs[i], lows[i], closes[i - 1]
        tr, up, down = h - l, h - cp, cp - l
        if up > tr:
            tr = up
        trs.append(down if down > tr else tr)
    val = sum(trs[:period]) / period
    for tr in trs[period:]:
        val = (val * (period - 1) + tr) / period
    return round(val, 5)


def bollinger_bands(
    prices: list[float], period: int = 20, std_dev: float = 2.0
) -> dict[str, Optional[float]]:
    """Bandes de Bollinger."""
    if len(prices) < period:
        return {"upper": None, "middle": None, "lower": None}
    window = prices[-period:]
    mid = sum(window) / period
    std = (sum((p - mid) ** 2 for p in window) / period) ** 0.5
    return {
        "upper": round(mid + std_dev * std, 4),
        "middle": round(mid, 4),
        "lower": round(mid - std_dev * std, 4),
    }


def volatility_regime(
    highs: list[float],
    lows: list[float],
    closes: list[float],
    period: int = 14,
) -> dict:
    """
    Classe le marché :
      calm     → ATR% < 0.05%
      normal   → ATR% < 0.20%
      unstable → ATR% >= 0.20%
    """
    atr_val = atr(highs, lows, closes, period)
    if atr_val is None or not closes:
        return {"regime": "unknown", "label": "Données insuffisantes", "atr_pct": None}
    atr_pct = (atr_val / closes[-1]) * 100
    if atr_pct < 0.05:
        return {"regime": "calm",     "label": "Calme",       "atr_pct": round(atr_pct, 4)}
    elif atr_pct < 0.20:
        return {"regime": "normal",   "label": "Normal",      "atr_pct": round(atr_pct, 4)}
    else:
        return {"regime": "unstable", "label": "Instable ⚠",  "atr_pct": round(atr_pct, 4)}


# ─────────────────────────────────────────────
# NIVEAUX
# ─────────────────────────────────────────────

def support_resistance(
    highs: list[float],
    lows: list[float],
    window: int = 30,
) -> dict[str, Optional[float]]:
    """Support / Résistance sur la fenêtre récente."""
    if not highs or not lows:
        return {"support": None, "resistance": None}
    w = min(window, len(highs))
    return {
        "support":    round(min(lows[-w:]), 4),
        "resistance": round(max(highs[-w:]), 4),
    }


# ─────────────────────────────────────────────
# ADX — Average Directional Index
# ─────────────────────────────────────────────

def adx(
    highs: list[float],
    lows: list[float],
    closes: list[float],
    period: int = 14,
) -> dict[str, Optional[float]]:
    """
    ADX — Average Directional Index (Wilder).

    Mesure la FORCE de la tendance indépendamment de sa direction.
      ADX < 20  → marché en range (pas de tendance) — éviter EMA/MACD
      ADX 20-25 → tendance faible en formation
      ADX 25-40 → tendance modérée à forte ✓
      ADX > 40  → tendance très forte (potentiel épuisement)

    Retourne :
      adx_val  : valeur ADX (0-100)
      plus_di  : +DI (force haussière)
      minus_di : -DI (force baissière)
      trend_regime : "ranging" | "weak" | "trending" | "strong"
    """
    empty: dict[str, Optional[float]] = {
        "adx": None, "plus_di": None, "minus_di": None, "trend_regime": None
    }
    n = len(closes)
    if n < period + 1:
        return empty

    plus_dm_list:  list[float] = []
    minus_dm_list: list[float] = []
    tr_list:       list[float] = []

    for i in range(1, n):
        h_diff = highs[i]  - highs[i - 1]
        l_diff = lows[i - 1] - lows[i]
        plus_dm_list.append(h_diff if (h_diff > l_diff and h_diff > 0) else 0.0)
        minus_dm_list.append(l_diff if (l_diff > h_diff and l_diff > 0) else 0.0)
        tr_list.append(max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i]  - closes[i - 1]),
        ))

    # Wilder smoothing (première valeur = somme simple des `period` premiers)
    def _wilder_smooth(data: list[float], p: int) -> list[float]:
        if len(data) < p:
            return []
        smoothed = [sum(data[:p])]
        for v in data[p:]:
            smoothed.append(smoothed[-1] - smoothed[-1] / p + v)
        return smoothed

    atr_s    = _wilder_smooth(tr_list, period)
    plus_s   = _wilder_smooth(plus_dm_list, period)
    minus_s  = _wilder_smooth(minus_dm_list, period)

    if not atr_s:
        return empty

    dx_list: list[float] = []
    for i in range(len(atr_s)):
        if atr_s[i] == 0:
            continue
        pdi  = 100 * plus_s[i]  / atr_s[i]
        mdi  = 100 * minus_s[i] / atr_s[i]
        diff = abs(pdi - mdi)
        summ = pdi + mdi
        dx_list.append(100 * diff / summ if summ > 0 else 0.0)

    if len(dx_list) < period:
        return empty

    # ADX = moyenne lissée des DX
    adx_val = sum(dx_list[:period]) / period
    for dx in dx_list[period:]:
        adx_val = (adx_val * (period - 1) + dx) / period

    # +DI et -DI sur la dernière valeur disponible
    last = len(atr_s) - 1
    plus_di  = round(100 * plus_s[last]  / atr_s[last], 2) if atr_s[last] else None
    minus_di = round(100 * minus_s[last] / atr_s[last], 2) if atr_s[last] else None

    adx_val = round(adx_val, 2)
    if adx_val < 20:
        regime = "ranging"
    elif adx_val < 25:
        regime = "weak"
    elif adx_val < 40:
        regime = "trending"
    else:
        regime = "strong"

    return {
        "adx":          adx_val,
        "plus_di":      plus_di,
        "minus_di":     minus_di,
        "trend_regime": regime,
    }


# ─────────────────────────────────────────────
# PRICE ACTION — Détecteurs de bougies
# ─────────────────────────────────────────────

from dataclasses import dataclass as _dataclass


@_dataclass
class CandlePattern:
    """Résultat de détection d'un pattern de bougie."""
    pattern: str          # "engulfing" | "pinbar" | "marubozu" | "doji" | "order_block" | "none"
    direction: str        # "bullish" | "bearish" | "neutral"
    strength: str         # "strong" | "medium" | "weak"
    label: str            # texte lisible
    candle_index: int     # index dans la liste (dernière bougie = -1)
    body_ratio: float     # ratio corps/range total (0-1)
    wick_ratio: float     # ratio mèche dominante/range total (0-1)

    def to_dict(self) -> dict:
        return {
            "pattern":      self.pattern,
            "direction":    self.direction,
            "strength":     self.strength,
            "label":        self.label,
            "body_ratio":   round(self.body_ratio, 3),
            "wick_ratio":   round(self.wick_ratio, 3),
        }


def detect_candle_pattern(
    opens: list[float],
    highs: list[float],
    lows: list[float],
    closes: list[float],
    atr_val: Optional[float] = None,
    index: int = -1,  # -1 = dernière bougie fermée (avant la bougie en cours)
) -> CandlePattern:
    """
    Détecte le pattern de la bougie à l'index donné.

    Sur Synthetic Indices on regarde la DERNIÈRE BOUGIE FERMÉE (index=-2
    si la dernière est en cours, ou index=-1 si toutes sont fermées).

    Patterns détectés :
      1. Engulfing haussier/baissier — retournement fort
      2. Pinbar / Marteau — rejet de niveau
      3. Marubozu / Impulsion — continuation
      4. Doji — indécision
      5. Order Block — dernière grande bougie opposée avant un mouvement
    """
    n = len(closes)
    if n < 2:
        return CandlePattern("none", "neutral", "weak", "Données insuffisantes", -1, 0.0, 0.0)

    # Normalisation de l'index
    idx = index if index >= 0 else n + index
    if idx < 1 or idx >= n:
        idx = n - 1

    o = opens[idx]
    h = highs[idx]
    l = lows[idx]
    c = closes[idx]

    candle_range = h - l
    if candle_range == 0:
        return CandlePattern("none", "neutral", "weak", "Bougie vide", idx, 0.0, 0.0)

    body        = abs(c - o)
    body_ratio  = body / candle_range
    upper_wick  = h - max(o, c)
    lower_wick  = min(o, c) - l
    is_bullish  = c > o
    is_bearish  = c < o

    # Seuil ATR pour "grande" bougie
    atr_ref = atr_val if (atr_val and atr_val > 0) else candle_range

    # ── 1. Engulfing ──
    # Corps actuel englobe COMPLÈTEMENT le corps précédent
    o_prev = opens[idx - 1]
    c_prev = closes[idx - 1]
    body_prev_top = max(o_prev, c_prev)
    body_prev_bot = min(o_prev, c_prev)
    body_top = max(o, c)
    body_bot = min(o, c)

    if (body_top > body_prev_top and body_bot < body_prev_bot
            and body > body * 0.6):  # corps suffisamment grand
        if is_bullish and c_prev < o_prev:  # précédente était baissière
            strength = "strong" if body > atr_ref * 0.8 else "medium"
            return CandlePattern(
                "engulfing", "bullish", strength,
                f"Englobante haussière {'forte' if strength == 'strong' else 'modérée'}",
                idx, body_ratio, lower_wick / candle_range,
            )
        if is_bearish and c_prev > o_prev:  # précédente était haussière
            strength = "strong" if body > atr_ref * 0.8 else "medium"
            return CandlePattern(
                "engulfing", "bearish", strength,
                f"Englobante baissière {'forte' if strength == 'strong' else 'modérée'}",
                idx, body_ratio, upper_wick / candle_range,
            )

    # ── 2. Pinbar / Marteau (mèche ≥ 2× le corps) ──
    if body > 0:
        lower_to_body = lower_wick / body
        upper_to_body = upper_wick / body

        if lower_to_body >= 2.0 and upper_wick < body * 0.5:
            # Longue mèche basse → rejet support → BUY
            strength = "strong" if lower_wick > atr_ref * 0.6 else "medium"
            return CandlePattern(
                "pinbar", "bullish", strength,
                f"Pinbar haussier — rejet {'fort' if strength == 'strong' else 'modéré'} du support",
                idx, body_ratio, lower_wick / candle_range,
            )

        if upper_to_body >= 2.0 and lower_wick < body * 0.5:
            # Longue mèche haute → rejet résistance → SELL
            strength = "strong" if upper_wick > atr_ref * 0.6 else "medium"
            return CandlePattern(
                "pinbar", "bearish", strength,
                f"Pinbar baissier — rejet {'fort' if strength == 'strong' else 'modéré'} de la résistance",
                idx, body_ratio, upper_wick / candle_range,
            )

    # ── 3. Marubozu / Bougie d'impulsion (corps > 80% du range) ──
    if body_ratio >= 0.80 and body > atr_ref * 0.5:
        direction = "bullish" if is_bullish else "bearish"
        strength  = "strong" if body > atr_ref * 1.0 else "medium"
        label_dir = "haussière" if is_bullish else "baissière"
        return CandlePattern(
            "marubozu", direction, strength,
            f"Bougie d'impulsion {label_dir} — forte pression directionnelle",
            idx, body_ratio, 0.0,
        )

    # ── 4. Doji (corps < 10% du range) ──
    if body_ratio < 0.10:
        return CandlePattern(
            "doji", "neutral", "weak",
            "Doji — indécision, attendre la bougie suivante",
            idx, body_ratio, max(upper_wick, lower_wick) / candle_range,
        )

    # ── Aucun pattern fort détecté ──
    return CandlePattern("none", "neutral", "weak", "Pas de pattern notable", idx, body_ratio, 0.0)


def detect_order_block(
    opens: list[float],
    highs: list[float],
    lows: list[float],
    closes: list[float],
    direction: str,  # "bullish" | "bearish"
    lookback: int = 10,
) -> Optional[tuple[float, float, int]]:
    """
    Détecte le dernier Order Block dans la direction donnée.

    Order Block haussier : dernière grande bougie BAISSIÈRE avant un mouvement haussier.
    Order Block baissier : dernière grande bougie HAUSSIÈRE avant un mouvement baissier.

    Retourne (top, bottom, index) ou None si pas trouvé.
    """
    n = len(closes)
    if n < lookback + 1:
        return None

    start = max(0, n - lookback - 1)

    for i in range(n - 2, start, -1):
        body = abs(closes[i] - opens[i])
        candle_range = highs[i] - lows[i]
        if candle_range == 0:
            continue
        body_pct = body / candle_range

        if direction == "bullish":
            # Cherche la dernière grande bougie baissière (close < open)
            # suivie d'un mouvement haussier
            if closes[i] < opens[i] and body_pct > 0.5:
                # Vérifier qu'il y a un mouvement haussier après
                if i + 1 < n and closes[i + 1] > closes[i]:
                    return (round(opens[i], 4), round(closes[i], 4), i)

        else:  # bearish
            # Cherche la dernière grande bougie haussière (close > open)
            # suivie d'un mouvement baissier
            if closes[i] > opens[i] and body_pct > 0.5:
                if i + 1 < n and closes[i + 1] < closes[i]:
                    return (round(closes[i], 4), round(opens[i], 4), i)

    return None


# ─────────────────────────────────────────────
# TENDANCE
# ─────────────────────────────────────────────

def trend_strength(ema20: Optional[float], ema50: Optional[float]) -> dict:
    """Tendance basée sur le croisement EMA20/EMA50."""
    if ema20 is None or ema50 is None:
        return {"trend": "neutral", "label": "Neutre", "strength": 0}
    diff_pct = ((ema20 - ema50) / ema50) * 100
    if diff_pct > 0.05:
        return {"trend": "up",      "label": "Haussière", "strength": min(int(abs(diff_pct) * 40), 100)}
    elif diff_pct < -0.05:
        return {"trend": "down",    "label": "Baissière", "strength": min(int(abs(diff_pct) * 40), 100)}
    else:
        return {"trend": "neutral", "label": "Neutre",    "strength": 0}


# ─────────────────────────────────────────────
# FAIR VALUE GAP (FVG) — Smart Money Concept
# ─────────────────────────────────────────────

from dataclasses import dataclass


@dataclass
class FVG:
    """
    Fair Value Gap — zone d'imbalance entre 3 bougies.
    Le marché tend à revenir combler cette zone avant de reprendre.
    """
    direction: str     # "bullish" | "bearish"
    top: float         # borne haute de la zone
    bottom: float      # borne basse de la zone
    midpoint: float    # centre de la zone (niveau d'entrée optimal)
    candle_index: int  # index de la bougie centrale (dans la liste)
    size: float        # taille de la zone en prix
    filled: bool       # True si le prix est déjà passé dans la zone
    strength: str      # "strong" | "medium" | "weak" (selon taille vs ATR)

    def to_dict(self) -> dict:
        return {
            "direction": self.direction,
            "top": round(self.top, 4),
            "bottom": round(self.bottom, 4),
            "midpoint": round(self.midpoint, 4),
            "size": round(self.size, 4),
            "filled": self.filled,
            "strength": self.strength,
        }


def detect_fvg(
    highs: list[float],
    lows: list[float],
    closes: list[float],
    current_price: float,
    atr_val: Optional[float] = None,
    max_fvg: int = 5,
    lookback: int = 50,
) -> list[FVG]:
    """
    Détecte les Fair Value Gaps réels et non comblés.

    Règles strictes :
      FVG haussier : low[i] > high[i-2]  ET  la bougie centrale [i-1] ne comble pas le gap
      FVG baissier : high[i] < low[i-2]  ET  la bougie centrale [i-1] ne comble pas le gap

    Un FVG est considéré comblé si une bougie post-formation (j > i)
    a son range [low[j], high[j]] qui chevauche la zone [bottom, top].

    Seuls les FVG de force "strong" ou "medium" sont retournés (taille >= 0.2×ATR).
    """
    n = len(closes)
    if n < 3:
        return []

    # Taille minimale : 0.2×ATR ou 0.01% du prix si ATR absent
    min_size = (atr_val * 0.2) if (atr_val and atr_val > 0) else (current_price * 0.0001)

    fvgs: list[FVG] = []
    start = max(2, n - lookback)

    for i in range(start, n):
        h_prev2 = highs[i - 2]
        l_prev2 = lows[i - 2]
        h_mid   = highs[i - 1]   # bougie centrale
        l_mid   = lows[i - 1]
        h_curr  = highs[i]
        l_curr  = lows[i]

        # ── FVG Haussier : low[i] > high[i-2] ──
        if l_curr > h_prev2:
            top    = l_curr
            bottom = h_prev2
            size   = top - bottom
            if size < min_size:
                continue
            # La bougie centrale ne doit pas avoir comblé le gap
            if l_mid <= bottom or h_mid >= top:
                continue
            # Vérifier que les bougies suivantes n'ont pas comblé la zone
            filled = False
            for j in range(i + 1, n):
                if lows[j] <= top and highs[j] >= bottom:
                    filled = True
                    break
            # Vérifier aussi avec le prix actuel
            if not filled and (bottom <= current_price <= top):
                filled = True
            if filled:
                continue
            mid = (top + bottom) / 2
            ratio = size / atr_val if (atr_val and atr_val > 0) else 0.3
            strength = "strong" if ratio > 0.5 else "medium"
            fvgs.append(FVG(
                direction="bullish",
                top=top, bottom=bottom, midpoint=mid,
                candle_index=i, size=size,
                filled=False, strength=strength,
            ))

        # ── FVG Baissier : high[i] < low[i-2] ──
        elif h_curr < l_prev2:
            top    = l_prev2
            bottom = h_curr
            size   = top - bottom
            if size < min_size:
                continue
            # La bougie centrale ne doit pas avoir comblé le gap
            if h_mid >= top or l_mid <= bottom:
                continue
            # Vérifier que les bougies suivantes n'ont pas comblé la zone
            filled = False
            for j in range(i + 1, n):
                if lows[j] <= top and highs[j] >= bottom:
                    filled = True
                    break
            if not filled and (bottom <= current_price <= top):
                filled = True
            if filled:
                continue
            mid = (top + bottom) / 2
            ratio = size / atr_val if (atr_val and atr_val > 0) else 0.3
            strength = "strong" if ratio > 0.5 else "medium"
            fvgs.append(FVG(
                direction="bearish",
                top=top, bottom=bottom, midpoint=mid,
                candle_index=i, size=size,
                filled=False, strength=strength,
            ))

    # Trier par proximité du prix actuel, garder les N plus proches
    fvgs.sort(key=lambda f: abs(f.midpoint - current_price))
    return fvgs[:max_fvg]


def nearest_fvg(
    fvgs: list[FVG],
    current_price: float,
    direction: str,  # "bullish" cherche FVG sous le prix, "bearish" au-dessus
) -> Optional[FVG]:
    """
    Retourne le FVG le plus proche dans la direction attendue.
    - Pour un signal BUY : cherche un FVG bullish sous le prix (zone de rebond)
    - Pour un signal SELL : cherche un FVG bearish au-dessus du prix
    """
    candidates = []
    for f in fvgs:
        if direction == "bullish" and f.direction == "bullish" and f.top < current_price:
            candidates.append(f)
        elif direction == "bearish" and f.direction == "bearish" and f.bottom > current_price:
            candidates.append(f)
    if not candidates:
        return None
    return min(candidates, key=lambda f: abs(f.midpoint - current_price))


# ─────────────────────────────────────────────
# GESTION DU RISQUE
# ─────────────────────────────────────────────

def recommended_stake(
    base_amount: float,
    signal_type: str,
    confidence: int,
    regime: str,
    mtf_alignment: int,  # 0-5 : nombre de TF alignés (1min, 5min, 15min, 30min, 1h)
) -> dict:
    """
    Calcule la mise recommandée.

    Règles :
    - Marché instable → 0$ (ne pas trader)
    - Signal NEUTRAL/WAIT → 0$
    - BUY/SELL :
        4 ou 5 TF alignés : jusqu'à 3% du capital
        3 TF alignés      : jusqu'à 2%
        2 TF alignés      : jusqu'à 1%
        Alignment < 2 : 0$
      × modulé par confiance (60→100% → 50→100% du plafond)
    """
    if regime == "unstable":
        return {
            "amount": 0.0,
            "pct_of_capital": 0.0,
            "reason": "🚫 Marché instable — attendre la stabilisation",
            "enter_now": False,
        }
    if signal_type in ("NEUTRAL", "WAIT"):
        return {
            "amount": 0.0,
            "pct_of_capital": 0.0,
            "reason": "🚫🚫 Signal insuffisant — pas d'entrée recommandée",
            "enter_now": False,
        }
    if mtf_alignment < 2:
        return {
            "amount": 0.0,
            "pct_of_capital": 0.0,
            "reason": "⚠ Timeframes non alignés — risque élevé",
            "enter_now": False,
        }

    # ≥ 4 : avec 5 TF, l'alignement complet (5/5) donnait auparavant un plafond de 0 %
    cap = 3.0 if mtf_alignment >= 4 else {3: 2.0, 2: 1.0}.get(mtf_alignment, 0.0)
    conf_ratio = max(0.0, min(1.0, (confidence - 60) / 40))
    pct = round(cap * (0.5 + 0.5 * conf_ratio), 2)
    amount = round(max(0.35, base_amount * pct / 100), 2)

    align_label = f"{mtf_alignment} timeframes alignés"
    return {
        "amount": amount,
        "pct_of_capital": pct,
        "reason": f"✅ {align_label} · Confiance {confidence}% · Mise suggérée : {amount:.2f}$",
        "enter_now": True,
    }
