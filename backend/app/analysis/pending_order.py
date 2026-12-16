"""
Calcul du prix cible d'entrée en attente (Pending Order).

Quand le marché n'est pas assez sûr (confiance < score minimum ou signal faible),
ce module calcule le prix précis où le trader devrait entrer pour obtenir
au moins le score minimum de confiance, basé sur :

  1. Niveaux de support / résistance clés
  2. Retracements de Fibonacci (38.2%, 50%, 61.8%)
  3. Bandes de Bollinger (BB lower pour BUY, BB upper pour SELL)
  4. EMA dynamique (EMA20 ou EMA50 comme zone d'appui)
  5. Score de qualité de chaque niveau candidat

Pour chaque candidat on estime la confiance simulée :
  → Si le prix atteint ce niveau, quels arguments pour / contre seront réunis ?
  → Points nets rapportés à REFERENCE_POINTS (voir plus bas), plafond 95 %.
  → On garde seulement ceux qui atteindraient le score minimum
    (réglé dans les Paramètres, 70 par défaut si non fourni).

Toutes les distances sont mesurées en ATR M15 (mouvement moyen d'une bougie
de 15 min sur l'actif), pas en % du prix : 0,3 % du prix vaut 0,36 ATR sur
Volatility 100 mais 4,7 ATR sur Step Index. En ATR, la même règle a le même
sens sur tous les actifs. Sans ATR disponible, on retombe sur les anciens %.
"""

from dataclasses import dataclass, field
from typing import Optional


CONFIDENCE_THRESHOLD = 70  # % minimum par défaut (sinon min_confidence)

# Un niveau cible est « sur » une EMA20 / un support / une bande de Bollinger
# s'il en est à moins de 0,5 ATR (0,75 ATR pour l'EMA50, plus lente).
LEVEL_TOL_ATR = 0.5
LEVEL_TOL_ATR_EMA50 = 0.75
# Alerte « Niveau proche » : prix à moins de N ATR du niveau (réglable 0,25–3).
DEFAULT_PROXIMITY_ATR = 1.0
# Repli sans ATR (anciennes valeurs, en fraction du prix)
_FALLBACK_TOL_PCT = 0.003
_FALLBACK_TOL_PCT_EMA50 = 0.005
_FALLBACK_PROXIMITY_PCT = 0.003


@dataclass
class PendingOrder:
    direction: str             # "BUY" | "SELL"
    target_price: float        # prix exact à surveiller
    current_price: float
    distance_pct: float        # % de distance entre prix actuel et cible
    distance_abs: float        # distance absolue
    estimated_confidence: int  # confiance estimée si on entre à ce prix
    level_type: str            # "support" | "resistance" | "fibonacci" | "bb" | "ema"
    level_label: str           # ex : "Support 5min" / "Fibo 61.8%"
    rationale: str             # explication en français
    proximity_alert: bool      # True si prix à moins de `proximity_distance` du niveau
    conditions_at_target: list[str]  # arguments POUR à ce niveau
    conditions_against: list[str] = field(default_factory=list)  # arguments CONTRE
    distance_atr: Optional[float] = None   # distance exprimée en ATR M15
    proximity_distance: float = 0.0        # distance (en points) qui déclenche l'alerte
    proximity_atr: Optional[float] = None  # même seuil en ATR (None si repli en %)
    # Plan de sortie SI l'analyse confirme l'entrée à ce niveau (indicatif)
    take_profit: Optional[float] = None
    stop_loss: Optional[float] = None
    risk_reward: Optional[float] = None
    exit_warning: str = ""

    def set_exit_plan(self, take_profit: float, stop_loss: float, risk_reward: float,
                      asset_family: str = "") -> None:
        self.take_profit = take_profit
        self.stop_loss = stop_loss
        self.risk_reward = risk_reward
        if asset_family == "boom" and self.direction == "SELL":
            self.exit_warning = "Boom : la vente va contre les spikes haussiers — prudence."
        elif asset_family == "crash" and self.direction == "BUY":
            self.exit_warning = "Crash : l'achat va contre les spikes baissiers — prudence."

    def to_dict(self) -> dict:
        return {
            "direction": self.direction,
            "target_price": self.target_price,
            "current_price": self.current_price,
            "distance_pct": round(self.distance_pct, 3),
            "distance_abs": round(self.distance_abs, 4),
            "estimated_confidence": self.estimated_confidence,
            "level_type": self.level_type,
            "level_label": self.level_label,
            "rationale": self.rationale,
            "proximity_alert": self.proximity_alert,
            "conditions_at_target": self.conditions_at_target,
            "conditions_against": self.conditions_against,
            "distance_atr": None if self.distance_atr is None else round(self.distance_atr, 2),
            "proximity_distance": round(self.proximity_distance, 4),
            "proximity_atr": self.proximity_atr,
            "take_profit": self.take_profit,
            "stop_loss": self.stop_loss,
            "risk_reward": self.risk_reward,
            "exit_warning": self.exit_warning,
        }


def _fibonacci_levels(
    swing_high: float,
    swing_low: float,
) -> dict[str, float]:
    """Niveaux de Fibonacci entre swing high et swing low."""
    diff = swing_high - swing_low
    return {
        "23.6%": round(swing_high - 0.236 * diff, 4),
        "38.2%": round(swing_high - 0.382 * diff, 4),
        "50.0%": round(swing_high - 0.500 * diff, 4),
        "61.8%": round(swing_high - 0.618 * diff, 4),
        "78.6%": round(swing_high - 0.786 * diff, 4),
    }


# ── Score de confiance estimée ──
# On additionne les arguments POUR (confluence au niveau, RSI, MACD, tendance)
# et on retranche les arguments CONTRE, puis on rapporte le total net à
# REFERENCE_POINTS = un niveau très solide (ex. support + EMA20 + MACD
# + tendance alignée = 6 points). Confiance = net / référence × 100, entre 0 et 95.
# Ce n'est pas une probabilité mesurée : c'est un indice de confluence.
REFERENCE_POINTS = 6
MAX_ESTIMATED_CONFIDENCE = 95
# Variation de RSI14 (M15) pour un déplacement de 1 ATR : ~4 points
RSI_POINTS_PER_ATR = 4.0
FIB_KEY_LEVELS = ("38.2%", "50.0%", "61.8%")


def _estimate_confidence_at_price(
    target: float,
    direction: int,         # +1 BUY, -1 SELL
    current_price: float,
    ema20: Optional[float],
    ema50: Optional[float],
    rsi14: Optional[float],
    macd_line: Optional[float],
    bb_lower: Optional[float],
    bb_upper: Optional[float],
    support: Optional[float],
    resistance: Optional[float],
    atr: Optional[float],
    level_label: str = "",
) -> tuple[int, list[str], list[str]]:
    """
    Simule la confiance si le prix atteint `target`.
    Retourne (confiance_estimée, arguments_pour, arguments_contre).
    """
    points = 0
    pros: list[str] = []
    cons: list[str] = []
    buy = direction == 1

    # Tolérance « le prix est sur ce niveau » : en ATR, sinon en % du prix
    tol = atr * LEVEL_TOL_ATR if atr else current_price * _FALLBACK_TOL_PCT
    tol50 = atr * LEVEL_TOL_ATR_EMA50 if atr else current_price * _FALLBACK_TOL_PCT_EMA50

    # ── 1. Confluence au niveau cible (plusieurs niveaux au même endroit) ──
    if ema20 and abs(target - ema20) < tol:
        points += 2
        pros.append(f"Prix sur EMA20 ({ema20:.2f}) — zone de {'rebond' if buy else 'rejet'}")
    elif ema50 and abs(target - ema50) < tol50:
        points += 2
        pros.append(f"Prix sur EMA50 ({ema50:.2f}) — {'support' if buy else 'résistance'} dynamique")

    key_level = support if buy else resistance
    if key_level and abs(target - key_level) < tol:
        points += 2
        pros.append(f"Prix {'au support' if buy else 'à la résistance'} clé ({key_level:.2f})")

    band = bb_lower if buy else bb_upper
    if band and abs(target - band) < tol:
        points += 1
        pros.append(f"Prix sur BB {'basse' if buy else 'haute'} ({band:.2f}) — "
                    f"{'rebond' if buy else 'rejet'} statistique")

    if any(f"Fibo {k}" == level_label for k in FIB_KEY_LEVELS):
        points += 1
        pros.append(f"{level_label} — zone de retracement clé")

    # Niveau opposé collé à la cible : un BUY sur une résistance (ou l'inverse)
    opposite = resistance if buy else support
    if opposite and abs(target - opposite) < tol:
        points -= 2
        cons.append(f"{'Résistance' if buy else 'Support'} au même niveau ({opposite:.2f}) — "
                    f"le prix peut {'buter' if buy else 'rebondir'} dessus")

    # ── 2. RSI projeté au niveau cible ──
    if rsi14:
        dist = target - current_price  # < 0 pour un BUY (prix doit baisser)
        if atr:
            proj_rsi = rsi14 + dist / atr * RSI_POINTS_PER_ATR
        else:
            proj_rsi = rsi14 + dist / current_price * 200
        proj_rsi = max(15.0, min(85.0, proj_rsi))
        if buy:
            if proj_rsi < 40:
                points += 2; pros.append(f"RSI projeté ~{proj_rsi:.0f} (survendu à ce niveau)")
            elif proj_rsi < 50:
                points += 1; pros.append(f"RSI projeté ~{proj_rsi:.0f} (haussier potentiel)")
            elif proj_rsi > 70:
                points -= 2; cons.append(f"RSI projeté ~{proj_rsi:.0f} — encore suracheté à ce niveau")
            elif proj_rsi > 60:
                points -= 1; cons.append(f"RSI projeté ~{proj_rsi:.0f} — élevé pour un achat")
        else:
            if proj_rsi > 60:
                points += 2; pros.append(f"RSI projeté ~{proj_rsi:.0f} (suracheté à ce niveau)")
            elif proj_rsi > 50:
                points += 1; pros.append(f"RSI projeté ~{proj_rsi:.0f} (baissier potentiel)")
            elif proj_rsi < 30:
                points -= 2; cons.append(f"RSI projeté ~{proj_rsi:.0f} — encore survendu à ce niveau")
            elif proj_rsi < 40:
                points -= 1; cons.append(f"RSI projeté ~{proj_rsi:.0f} — bas pour une vente")

    # ── 3. MACD ──
    if macd_line:
        if (macd_line > 0) == buy:
            points += 1; pros.append(f"MACD {'positif' if buy else 'négatif'} — momentum dans le sens")
        else:
            points -= 1; cons.append(f"MACD {'négatif' if buy else 'positif'} — momentum contraire")

    # ── 4. Tendance de fond M15 (EMA20 vs EMA50) ──
    if ema20 and ema50 and ema20 != ema50:
        if (ema20 > ema50) == buy:
            points += 1; pros.append(f"Tendance M15 {'haussière' if buy else 'baissière'} (EMA20 {'>' if buy else '<'} EMA50)")
        else:
            points -= 1; cons.append(f"Tendance M15 {'baissière' if buy else 'haussière'} — entrée à contre-tendance")

    if points <= 0:
        return 0, pros, cons
    conf = min(round(points / REFERENCE_POINTS * 100), MAX_ESTIMATED_CONFIDENCE)
    return conf, pros, cons


def compute_pending_orders(
    current_price: float,
    direction: int,            # +1 = cherche entrée BUY, -1 = SELL, 0 = les deux
    ema20: Optional[float],
    ema50: Optional[float],
    rsi14: Optional[float],
    macd_line: Optional[float],
    bb_lower: Optional[float],
    bb_upper: Optional[float],
    bb_middle: Optional[float],
    support: Optional[float],
    resistance: Optional[float],
    swing_high: Optional[float],
    swing_low: Optional[float],
    atr: Optional[float],
    current_confidence: int,
    min_confidence: int = CONFIDENCE_THRESHOLD,
    proximity_atr: float = DEFAULT_PROXIMITY_ATR,
) -> list[PendingOrder]:
    """
    Calcule les niveaux candidats pour un ordre en attente avec au moins
    `min_confidence` % de confiance estimée.
    Retourne une liste triée par confiance estimée décroissante.
    """
    candidates: list[PendingOrder] = []
    # Distance (en points) sous laquelle un niveau est signalé « proche »
    if atr:
        proximity_dist = atr * proximity_atr
        proximity_atr_used: Optional[float] = proximity_atr
    else:
        proximity_dist = current_price * _FALLBACK_PROXIMITY_PCT
        proximity_atr_used = None

    # Directions à analyser
    dirs = []
    if direction >= 0:
        dirs.append((1, "BUY"))
    if direction <= 0:
        dirs.append((-1, "SELL"))

    for dir_val, dir_label in dirs:
        levels: list[tuple[float, str, str]] = []  # (price, type, label)

        # ── Niveaux structurels ──
        if support and dir_val == 1:
            levels.append((support, "support", "Support clé (30 bougies)"))
        if resistance and dir_val == -1:
            levels.append((resistance, "resistance", "Résistance clé (30 bougies)"))

        # ── Bollinger Bands ──
        if bb_lower and dir_val == 1:
            levels.append((bb_lower, "bb", f"BB Basse ({bb_lower:.2f})"))
        if bb_upper and dir_val == -1:
            levels.append((bb_upper, "bb", f"BB Haute ({bb_upper:.2f})"))
        if bb_middle:
            levels.append((bb_middle, "bb", f"BB Médiane ({bb_middle:.2f})"))

        # ── EMA dynamiques ──
        if ema20:
            levels.append((ema20, "ema", f"EMA20 ({ema20:.2f})"))
        if ema50:
            levels.append((ema50, "ema", f"EMA50 ({ema50:.2f})"))

        # ── Fibonacci (si swing disponible) ──
        if swing_high and swing_low and swing_high > swing_low:
            fibs = _fibonacci_levels(swing_high, swing_low)
            for fib_label, fib_price in fibs.items():
                # Pour BUY : niveaux de retracement sous le prix actuel
                # Pour SELL : niveaux au-dessus du prix actuel
                if dir_val == 1 and fib_price < current_price:
                    levels.append((fib_price, "fibonacci", f"Fibo {fib_label}"))
                elif dir_val == -1 and fib_price > current_price:
                    levels.append((fib_price, "fibonacci", f"Fibo {fib_label}"))

        # ── Évaluer chaque candidat ──
        for target_price, level_type, level_label in levels:
            if target_price <= 0:
                continue

            # Filtrage directionnel :
            # BUY → on attend que le prix descende vers le niveau
            # SELL → on attend que le prix monte vers le niveau
            if dir_val == 1 and target_price >= current_price * 1.001:
                continue  # niveau trop haut pour un BUY en attente
            if dir_val == -1 and target_price <= current_price * 0.999:
                continue  # niveau trop bas pour un SELL en attente

            est_conf, conditions, against = _estimate_confidence_at_price(
                target=target_price,
                direction=dir_val,
                current_price=current_price,
                ema20=ema20,
                ema50=ema50,
                rsi14=rsi14,
                macd_line=macd_line,
                bb_lower=bb_lower,
                bb_upper=bb_upper,
                support=support,
                resistance=resistance,
                atr=atr,
                level_label=level_label,
            )

            # On ne garde que les niveaux ≥ seuil ET meilleurs que le signal actuel
            if est_conf < min_confidence:
                continue

            dist_abs = abs(current_price - target_price)
            dist_pct = (dist_abs / current_price) * 100
            dist_atr = dist_abs / atr if atr else None
            proximity = dist_abs < proximity_dist
            dist_txt = f"{dist_pct:.2f}%" + (f", ≈ {dist_atr:.1f} ATR" if dist_atr is not None else "")

            # Construction du message
            if dir_val == 1:
                rationale = (
                    f"Attendre que le prix recule vers {target_price:.2f} "
                    f"({dist_txt} plus bas). "
                    f"Ce niveau est un {level_label} — zone de rebond probable. "
                    f"Confiance estimée à ce niveau : {est_conf}%."
                )
            else:
                rationale = (
                    f"Attendre que le prix remonte vers {target_price:.2f} "
                    f"({dist_txt} plus haut). "
                    f"Ce niveau est un {level_label} — zone de rejet probable. "
                    f"Confiance estimée à ce niveau : {est_conf}%."
                )

            candidates.append(PendingOrder(
                direction=dir_label,
                target_price=target_price,
                current_price=current_price,
                distance_pct=dist_pct,
                distance_abs=dist_abs,
                estimated_confidence=est_conf,
                level_type=level_type,
                level_label=level_label,
                rationale=rationale,
                proximity_alert=proximity,
                conditions_at_target=conditions,
                conditions_against=against,
                distance_atr=dist_atr,
                proximity_distance=proximity_dist,
                proximity_atr=proximity_atr_used,
            ))

    # Trier : d'abord les alertes de proximité, puis par confiance décroissante
    candidates.sort(key=lambda x: (-int(x.proximity_alert), -x.estimated_confidence, x.distance_pct))

    # Dédoublonnage : garder 1 niveau par type maximum
    seen_types: set[str] = set()
    unique: list[PendingOrder] = []
    for c in candidates:
        key = f"{c.direction}_{c.level_type}"
        if key not in seen_types:
            seen_types.add(key)
            unique.append(c)

    return unique[:4]  # max 4 suggestions
