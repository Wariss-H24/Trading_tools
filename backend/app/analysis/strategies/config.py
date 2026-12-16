"""
Réglages du consensus des stratégies — modifiables depuis la page Paramètres
(POST /settings/strategies) ou en ligne de commande pour le backtest.

Planchers volontairement élevés : on ne peut PAS descendre sous 3 stratégies
d'accord ni sous un score de 75. Le but est d'avoir peu de signaux, mais fiables.
"""

from dataclasses import dataclass, field, asdict

STRATEGY_KEYS = (
    "trend_pullback", "breakout_retest", "multi_timeframe",
    "volatility_breakout", "smc", "p2dro",
)

# Bornes appliquées côté serveur (le frontend applique les mêmes)
MIN_CONSENSUS_FLOOR = 3
MIN_CONSENSUS_MAX = len(STRATEGY_KEYS)
MIN_SCORE_FLOOR = 75
MIN_SCORE_MAX = 95
WEIGHT_MIN = 0.5
WEIGHT_MAX = 3.0
# Alerte « Niveau proche » des prix cibles d'attente, en ATR M15
PROXIMITY_ATR_MIN = 0.25
PROXIMITY_ATR_MAX = 3.0
# Ratio gain / risque minimum du Take Profit (TP ≥ ratio × distance du SL)
MIN_RR_MIN = 1.0
MIN_RR_MAX = 5.0


@dataclass
class StrategyConfig:
    # Stratégie prise en compte ou ignorée
    # P2dro désactivée par défaut : remplacée par SMC / Cassure de volatilité,
    # réactivable pour comparaison.
    enabled: dict[str, bool] = field(
        default_factory=lambda: {k: k != "p2dro" for k in STRATEGY_KEYS}
    )
    # Poids dans la moyenne du score et dans le vote de direction.
    weights: dict[str, float] = field(
        default_factory=lambda: {k: 1.0 for k in STRATEGY_KEYS}
    )
    # Nombre minimum de stratégies actives et d'accord (vrai décompte, sans bonus)
    min_consensus: int = 3
    # Score minimum (après bonus/malus) pour autoriser une entrée
    min_score: int = 80
    # Mode strict : aucun signal BUY/SELL si les stratégies ne valident pas
    # (consensus + score). Sinon le vote brut des timeframes peut suffire.
    strict: bool = True
    # Prix cible d'attente signalé « proche » quand le prix en est à moins
    # de N ATR M15 (même sens sur tous les actifs, contrairement à un %).
    proximity_atr: float = 1.0
    # Ratio gain / risque minimum : le TP est placé au moins à min_rr × la
    # distance du SL (1:2 par défaut → 33 % de trades gagnants suffisent).
    min_rr: float = 2.0

    def to_dict(self) -> dict:
        return asdict(self)

    def required_consensus(self) -> int:
        """Consensus exigé, plafonné au nombre de stratégies activées."""
        n_enabled = sum(1 for k in STRATEGY_KEYS if self.enabled.get(k, True))
        return min(self.min_consensus, n_enabled)


def _clamp(v, lo, hi):
    return max(lo, min(hi, v))


def from_dict(data: dict) -> StrategyConfig:
    """Construit une config validée à partir d'un dict (valeurs bornées)."""
    base = StrategyConfig()
    enabled = dict(base.enabled)
    for k, v in (data.get("enabled") or {}).items():
        if k in STRATEGY_KEYS:
            enabled[k] = bool(v)
    # Au moins 3 stratégies doivent rester activées (sinon le plancher de 3 est impossible)
    if sum(enabled.values()) < MIN_CONSENSUS_FLOOR:
        raise ValueError(
            f"Au moins {MIN_CONSENSUS_FLOOR} stratégies doivent rester activées"
        )

    weights = dict(base.weights)
    for k, v in (data.get("weights") or {}).items():
        if k in STRATEGY_KEYS:
            weights[k] = round(_clamp(float(v), WEIGHT_MIN, WEIGHT_MAX), 2)

    return StrategyConfig(
        enabled=enabled,
        weights=weights,
        min_consensus=int(_clamp(int(data.get("min_consensus", base.min_consensus)),
                                 MIN_CONSENSUS_FLOOR, MIN_CONSENSUS_MAX)),
        min_score=int(_clamp(int(data.get("min_score", base.min_score)),
                             MIN_SCORE_FLOOR, MIN_SCORE_MAX)),
        strict=bool(data.get("strict", base.strict)),
        proximity_atr=round(_clamp(float(data.get("proximity_atr", base.proximity_atr)),
                                   PROXIMITY_ATR_MIN, PROXIMITY_ATR_MAX), 2),
        min_rr=round(_clamp(float(data.get("min_rr", base.min_rr)),
                            MIN_RR_MIN, MIN_RR_MAX), 2),
    )


# Config courante (un seul utilisateur → globale, comme base_amount)
_current = StrategyConfig()


def get_config() -> StrategyConfig:
    return _current


def set_config(cfg: StrategyConfig) -> None:
    global _current
    _current = cfg
