"""
Stratégie : Smart Money Concepts (SMC / ICT) — M15
═══════════════════════════════════════════════════
Séquence recherchée (BUY ; SELL en miroir) :
  1. Prise de liquidité : une mèche passe sous le dernier swing low puis la
     bougie clôture au-dessus (les stops sous le creux ont été « ramassés »).
  2. Cassure de structure : une clôture au-dessus du dernier swing high
     (CHoCH si la structure était baissière, BOS sinon).
  3. Entrée sur le retracement : le prix revient dans le Fair Value Gap laissé
     par l'impulsion, ou à défaut dans l'Order Block (dernière bougie baissière
     avant l'impulsion).

Règles fixes (aucune lecture à l'œil) :
  · Swings = fractales 2 bougies de chaque côté
  · FVG haussier = low[i] > high[i-2] (taille ≥ 0,1 ATR)
  · Invalidation = clôture sous l'extrême de la prise de liquidité

Score max : 100 pts
  Prise de liquidité        : 25 pts
  Cassure de structure      : 30 pts
  Retracement dans le FVG   : 45 pts  (ou Order Block : 30 pts)
Seuil d'entrée : ≥ 80 pts (la prise de liquidité est donc obligatoire)
Cassure de structure de moins de 5 h ; seul le premier retour dans la zone compte.
"""

from typing import Optional

from app.analysis.strategies.base import StrategySignal, score_label
from app.analysis.strategies._utils import atr_series, swing_points, inactive

NAME = "Smart Money (SMC)"
WINDOW = 40          # bougies M15 examinées (~10 h)
BREAK_MAX_AGE = 20   # la cassure de structure doit dater de moins de 5 h
MIN_SCORE = 80       # impose la prise de liquidité (sans elle : 75 max)


def _last_before(idx_list: list[int], limit: int) -> Optional[int]:
    best = None
    for i in idx_list:
        if i < limit:
            best = i
        else:
            break
    return best


def _evaluate(direction: str, opens, highs, lows, closes, atr_now: float):
    """Renvoie (score, met, failed) pour une direction donnée, ou None si la séquence n'existe pas."""
    n = len(closes)
    sh, sl = swing_points(highs, lows)
    start = n - WINDOW
    bull = direction == "BUY"
    met: list[str] = []
    failed: list[str] = []

    # ── 2. Cassure de structure la plus récente dans la fenêtre ──
    break_idx = None
    broken_level = None
    for i in range(n - 1, max(start, n - 1 - BREAK_MAX_AGE), -1):
        ref = _last_before(sh if bull else sl, i - 2)   # swing confirmé avant la bougie
        if ref is None:
            continue
        lvl = highs[ref] if bull else lows[ref]
        if (closes[i] > lvl and closes[i - 1] <= lvl) if bull else (closes[i] < lvl and closes[i - 1] >= lvl):
            break_idx, broken_level = i, lvl
            break
    if break_idx is None:
        return None

    # CHoCH : la structure précédente allait en sens inverse (sommets descendants pour un BUY)
    prev_swings = [i for i in (sh if bull else sl) if i < break_idx][-2:]
    if len(prev_swings) == 2:
        a, b = prev_swings
        reversal = (highs[b] < highs[a]) if bull else (lows[b] > lows[a])
    else:
        reversal = False
    kind = "CHoCH (changement de caractère)" if reversal else "BOS (cassure de structure)"
    score = 30
    met.append(f"{kind} : clôture {'au-dessus' if bull else 'en dessous'} de {broken_level:.4f} [+30]")

    # ── 1. Prise de liquidité avant la cassure ──
    sweep_idx = None
    sweep_extreme = None
    for i in range(break_idx - 1, max(start, 2), -1):
        ref = _last_before(sl if bull else sh, i - 2)
        if ref is None:
            continue
        lvl = lows[ref] if bull else highs[ref]
        if bull and lows[i] < lvl and closes[i] > lvl:
            sweep_idx, sweep_extreme = i, lows[i]
            break
        if not bull and highs[i] > lvl and closes[i] < lvl:
            sweep_idx, sweep_extreme = i, highs[i]
            break
    if sweep_idx is not None:
        score += 25
        met.append(f"Prise de liquidité {'sous' if bull else 'au-dessus de'} {lvl:.4f} puis rejet [+25]")
        leg_start = sweep_idx
        invalidation = sweep_extreme
    else:
        failed.append("Aucune prise de liquidité avant la cassure [0]")
        leg_start = max(start, break_idx - 10)
        seg = lows[leg_start:break_idx + 1] if bull else highs[leg_start:break_idx + 1]
        invalidation = min(seg) if bull else max(seg)

    price = closes[-1]
    if (bull and price < invalidation) or (not bull and price > invalidation):
        return None   # structure invalidée

    # ── 3. Zone d'entrée : FVG de l'impulsion, sinon Order Block ──
    min_gap = 0.1 * atr_now
    fvg = None
    for i in range(break_idx + 1, leg_start + 1, -1):
        if i >= n or i - 2 < 0:
            continue
        if bull and lows[i] > highs[i - 2] and lows[i] - highs[i - 2] >= min_gap:
            fvg = (highs[i - 2], lows[i])
            break
        if not bull and highs[i] < lows[i - 2] and lows[i - 2] - highs[i] >= min_gap:
            fvg = (highs[i], lows[i - 2])
            break

    ob = None
    for i in range(break_idx, leg_start - 1, -1):
        if (bull and closes[i] < opens[i]) or (not bull and closes[i] > opens[i]):
            ob = (lows[i], highs[i])
            break

    tol = 0.1 * atr_now
    in_zone = lambda z: z is not None and z[0] - tol <= price <= z[1] + tol

    def first_touch(z) -> bool:
        # Seul le PREMIER retour dans la zone compte (une zone déjà testée est consommée)
        if z is None:
            return False
        for j in range(break_idx + 1, n - 1):
            if lows[j] <= z[1] + tol and highs[j] >= z[0] - tol:
                return False
        return True

    # Le retracement doit venir APRÈS la cassure (la bougie de cassure ne compte pas)
    retraced = break_idx < n - 1
    if retraced and in_zone(fvg) and first_touch(fvg):
        score += 45
        met.append(f"Retour dans le FVG {fvg[0]:.4f} – {fvg[1]:.4f} [+45]")
    elif retraced and in_zone(ob) and first_touch(ob):
        score += 30
        met.append(f"Retour dans l'Order Block {ob[0]:.4f} – {ob[1]:.4f} [+30]")
    else:
        zone = fvg or ob
        failed.append(
            f"Prix hors zone d'entrée — attendre le retour vers {zone[0]:.4f} – {zone[1]:.4f} [0]"
            if zone else "Ni FVG ni Order Block exploitable [0]"
        )
    return score, met, failed


def run(
    opens: list[float], highs: list[float], lows: list[float], closes: list[float],
) -> StrategySignal:
    if len(closes) < WINDOW + 10:
        return inactive(NAME, "Données M15 insuffisantes")
    atrs = atr_series(highs, lows, closes, 14)
    atr_now = atrs[-1]
    if not atr_now:
        return inactive(NAME, "ATR indisponible")

    best = None
    for d in ("BUY", "SELL"):
        res = _evaluate(d, opens, highs, lows, closes, atr_now)
        if res and (best is None or res[0] > best[1][0]):
            best = (d, res)

    if best is None:
        return inactive(NAME, "Aucune cassure de structure valide sur les 10 dernières heures",
                        failed=["Pas de BOS / CHoCH récent [0]"])

    direction, (score, met, failed) = best
    active = score >= MIN_SCORE
    reason = (
        f"Séquence SMC {direction} complète — entrée sur retracement. Score {score}/100."
        if active else f"Séquence {direction} incomplète ({score}/100 < {MIN_SCORE})."
    )
    return StrategySignal(
        name=NAME, direction=direction if active else "NEUTRAL", score=score,
        confidence_label=score_label(score), entry_reason=reason,
        conditions_met=met, conditions_failed=failed, active=active,
    )
