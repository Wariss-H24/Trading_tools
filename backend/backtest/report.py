"""
Rapport de backtest.

Calcule et affiche :
- Espérance en R ± intervalle de confiance (bootstrap)
- Signal vs contrôle inverse vs test nul
- Win rate, drawdown max, nombre de trades
- Contribution individuelle de chaque stratégie
- Sauvegarde JSON dans backend/data/
"""

import json
import math
import random
from pathlib import Path
from typing import Optional

from backtest.engine import TradeResult, BacktestResult

REPORT_DIR = Path(__file__).resolve().parent.parent / "data"
REPORT_DIR.mkdir(parents=True, exist_ok=True)


# ─────────────────────────────────────────────
# Statistiques de base
# ─────────────────────────────────────────────

def _stats(trades: list[TradeResult]) -> dict:
    if not trades:
        return {
            "n": 0, "win_rate": 0.0, "expectancy_r": 0.0,
            "ci_low": 0.0, "ci_high": 0.0,
            "max_drawdown_r": 0.0, "total_r": 0.0,
            "tp_count": 0, "sl_count": 0, "expired_count": 0,
        }

    r_values = [t.r_net for t in trades]
    n = len(r_values)
    mean_r = sum(r_values) / n

    # Intervalle de confiance bootstrap (1000 rééchantillonnages)
    boot_means = []
    for _ in range(1000):
        sample = [random.choice(r_values) for _ in range(n)]
        boot_means.append(sum(sample) / n)
    boot_means.sort()
    ci_low  = boot_means[int(0.025 * 1000)]
    ci_high = boot_means[int(0.975 * 1000)]

    # Win rate
    wins = sum(1 for r in r_values if r > 0)
    win_rate = wins / n * 100

    # Drawdown max (en R cumulé)
    cumulative = 0.0
    peak = 0.0
    max_dd = 0.0
    for r in r_values:
        cumulative += r
        if cumulative > peak:
            peak = cumulative
        dd = peak - cumulative
        if dd > max_dd:
            max_dd = dd

    tp_count      = sum(1 for t in trades if t.status == "TP")
    sl_count      = sum(1 for t in trades if t.status == "SL")
    expired_count = sum(1 for t in trades if t.status == "EXPIRED")

    return {
        "n":              n,
        "win_rate":       round(win_rate, 1),
        "expectancy_r":   round(mean_r, 4),
        "ci_low":         round(ci_low, 4),
        "ci_high":        round(ci_high, 4),
        "max_drawdown_r": round(max_dd, 4),
        "total_r":        round(sum(r_values), 4),
        "tp_count":       tp_count,
        "sl_count":       sl_count,
        "expired_count":  expired_count,
    }


# ─────────────────────────────────────────────
# Contribution par stratégie
# ─────────────────────────────────────────────

def _strategy_breakdown(trades: list[TradeResult]) -> dict:
    """Espérance en R pour chaque stratégie individuellement."""
    from app.analysis.strategies.config import STRATEGY_KEYS
    strategies = list(STRATEGY_KEYS)
    result = {}
    for strat in strategies:
        subset = [t for t in trades if t.strategy_flags.get(strat, False)]
        result[strat] = _stats(subset)
    return result


# ─────────────────────────────────────────────
# Affichage console
# ─────────────────────────────────────────────

def _bar(value: float, scale: float = 5.0, width: int = 20) -> str:
    """Barre ASCII proportionnelle à la valeur."""
    filled = min(int(abs(value) / scale * width), width)
    char   = "█" if value >= 0 else "░"
    return char * filled + " " * (width - filled)


def _line(label: str, value: str, width: int = 30) -> str:
    return f"  {label:<{width}} {value}"


def print_report(
    result: BacktestResult,
    null_trades: Optional[list[TradeResult]] = None,
) -> dict:
    """Affiche le rapport complet et retourne le dict JSON."""

    sig_stats  = _stats(result.signal_trades)
    ctrl_stats = _stats(result.control_trades)
    null_stats = _stats(null_trades) if null_trades else None

    strat_breakdown = _strategy_breakdown(result.signal_trades)

    sep = "─" * 60

    print(f"\n{'═' * 60}")
    print(f"  BACKTEST — {result.symbol}  |  {result.days}j  |  coût {result.cost_pct*100:.3f}%")
    print(f"{'═' * 60}")
    print(f"  Bougies M1 totales : {result.total_m1_candles:,}")
    print()

    # ── Signal vs Contrôle vs Nul ──
    print(f"  {'':30} {'SIGNAL':>10}  {'CONTRÔLE':>10}  {'NUL':>10}")
    print(f"  {sep}")

    def _fmt(stats: Optional[dict], key: str, fmt: str = ".4f") -> str:
        if stats is None:
            return f"{'N/A':>10}"
        v = stats.get(key, 0)
        return f"{v:{fmt}}" if isinstance(v, float) else f"{v:>10}"

    rows = [
        ("Nb trades",       "n",              "d"),
        ("Win rate %",      "win_rate",       ".1f"),
        ("Espérance R",     "expectancy_r",   ".4f"),
        ("IC 95% bas",      "ci_low",         ".4f"),
        ("IC 95% haut",     "ci_high",        ".4f"),
        ("Total R",         "total_r",        ".4f"),
        ("Drawdown max R",  "max_drawdown_r", ".4f"),
        ("TP",              "tp_count",       "d"),
        ("SL",              "sl_count",       "d"),
        ("Expiré",          "expired_count",  "d"),
    ]

    for label, key, fmt in rows:
        s = sig_stats.get(key, 0)
        c = ctrl_stats.get(key, 0)
        n = null_stats.get(key, 0) if null_stats else None

        s_str = f"{s:{fmt}}" if isinstance(s, (int, float)) else str(s)
        c_str = f"{c:{fmt}}" if isinstance(c, (int, float)) else str(c)
        n_str = f"{n:{fmt}}" if (n is not None and isinstance(n, (int, float))) else "N/A"

        print(f"  {label:<30} {s_str:>10}  {c_str:>10}  {n_str:>10}")

    # ── Verdict ──
    print(f"\n  {sep}")
    exp_r = sig_stats["expectancy_r"]
    ci_l  = sig_stats["ci_low"]
    ci_h  = sig_stats["ci_high"]
    n_sig = sig_stats["n"]

    print(f"\n  VERDICT :")
    if n_sig < 30:
        print(f"  ⚠  Seulement {n_sig} trades — résultats non significatifs (besoin ≥ 30)")
    elif ci_l > 0:
        print(f"  ✅ Edge positif confirmé : E[R] = {exp_r:.4f} R  IC95% [{ci_l:.4f}, {ci_h:.4f}]")
        print(f"     L'intervalle de confiance est entièrement positif.")
    elif ci_h < 0:
        print(f"  ❌ Edge négatif : E[R] = {exp_r:.4f} R  IC95% [{ci_l:.4f}, {ci_h:.4f}]")
        print(f"     Le moteur perd en espérance — ne pas trader.")
    else:
        print(f"  ⚠  Résultat inconclusif : E[R] = {exp_r:.4f} R  IC95% [{ci_l:.4f}, {ci_h:.4f}]")
        print(f"     L'intervalle chevauche zéro — besoin de plus de trades.")

    if null_stats and null_stats["n"] > 0:
        null_exp = null_stats["expectancy_r"]
        if abs(exp_r - null_exp) < 0.05:
            print(f"\n  ⚠  TEST NUL : E[R] signal ({exp_r:.4f}) ≈ E[R] nul ({null_exp:.4f})")
            print(f"     Le moteur ne fait pas mieux que le hasard.")
        else:
            print(f"\n  ✓  TEST NUL : E[R] signal ({exp_r:.4f}) vs nul ({null_exp:.4f})")

    # ── Contribution par stratégie ──
    print(f"\n  {sep}")
    print(f"  CONTRIBUTION PAR STRATÉGIE :")
    print(f"  {'Stratégie':<25} {'N':>5}  {'E[R]':>8}  {'IC95%':>20}  {'WR%':>6}")
    for strat, s in strat_breakdown.items():
        if s["n"] == 0:
            print(f"  {strat:<25} {'0':>5}  {'—':>8}")
            continue
        ci_str = f"[{s['ci_low']:.3f}, {s['ci_high']:.3f}]"
        bar    = _bar(s["expectancy_r"])
        print(f"  {strat:<25} {s['n']:>5}  {s['expectancy_r']:>8.4f}  {ci_str:>20}  {s['win_rate']:>6.1f}%  {bar}")

    print(f"\n{'═' * 60}\n")

    # ── JSON ──
    report = {
        "symbol":     result.symbol,
        "days":       result.days,
        "cost_pct":   result.cost_pct,
        "m1_candles": result.total_m1_candles,
        "signal":     sig_stats,
        "control":    ctrl_stats,
        "null":       null_stats,
        "strategies": strat_breakdown,
    }

    out_file = REPORT_DIR / f"backtest_{result.symbol}.json"
    with open(out_file, "w") as f:
        json.dump(report, f, indent=2)
    print(f"  Rapport JSON sauvegardé : {out_file}")

    return report
