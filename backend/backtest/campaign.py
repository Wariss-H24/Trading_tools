"""
Campagne de mesure : tous les actifs × ratios × scores minimum, en un passage par actif.

Usage (depuis backend/) :
  python -m backtest.campaign                    # 17 actifs, 3 processus
  python -m backtest.campaign --symbols R_50,BOOM500 --workers 2

Résultat : data/campaign.json (réutilisable avec --report pour réafficher le tableau).

Mesures, toutes en R (1R = montant risqué) :
  - moteur    : vrais signaux, avec la garde « volatilité extrême » du direct
  - sans garde: mêmes règles sans cette garde
  - stratégies seules et « 2 d'accord » : pour situer ce que le consensus apporte
  - hasard    : direction tirée au sort sur les mêmes données
  - marche    : moteur complet rejoué sur une marche aléatoire simulée
"""

import argparse
import asyncio
import json
import logging
import math
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.analysis.strategies import config as strat_config
from app.assets import ASSETS
from backtest.data_fetcher import fetch_m1_candles
from backtest.engine import Entry, build_trades, random_entries, random_walk_m1, replay

logger = logging.getLogger(__name__)

RATIOS = (1.5, 2.0, 3.0)
SCORES = (75, 80, 85)
OUT_FILE = Path(__file__).resolve().parent.parent / "data" / "campaign.json"


def _compact(trades) -> list:
    """(R brut, coût en R, statut, époque) — suffisant pour toutes les statistiques."""
    return [(t.r_multiple, t.cost_r, t.status[0], t.entry_epoch) for t in trades]


def _solo(raw: list[Entry], key: str) -> list[Entry]:
    return [Entry(e.idx, *e.flags[key], e.atr, e.regime, e.unstable) for e in raw if key in e.flags]


def _pairs(raw: list[Entry]) -> list[Entry]:
    """Au moins 2 stratégies activées par défaut dans le même sens, majorité stricte."""
    on = strat_config.StrategyConfig().enabled
    out = []
    for e in raw:
        by_dir = {d: [s for k, (dd, s) in e.flags.items() if dd == d and on[k]] for d in ("BUY", "SELL")}
        d = max(by_dir, key=lambda x: len(by_dir[x]))
        n, other = len(by_dir[d]), len(by_dir["SELL" if d == "BUY" else "BUY"])
        if n >= 2 and n > other:
            out.append(Entry(e.idx, d, sum(by_dir[d]) // n, e.atr, e.regime, e.unstable, agree=n))
    return out


def measure(symbol: str, m1: list[dict], walk_seed: int | None = None) -> dict:
    """Un passage du moteur (score plancher), puis toutes les combinaisons."""
    strat_config.set_config(strat_config.from_dict({"min_score": min(SCORES)}))
    t0 = time.time()
    if walk_seed is not None:
        m1 = random_walk_m1(m1, walk_seed)
    rep = replay(m1, symbol, ignore_unstable=True)
    groups = {}
    for score in SCORES:
        sig = [e for e in rep.signals if e.score >= score]
        groups[f"moteur:{score}"] = [e for e in sig if not e.unstable]
        groups[f"sans_garde:{score}"] = sig
    for key in strat_config.STRATEGY_KEYS:
        groups[f"seule:{key}"] = _solo(rep.raw, key)
    groups["deux_accord"] = _pairs(rep.raw)
    groups["hasard"] = random_entries(rep)
    trades = {
        f"{name}|{rr}": _compact(build_trades(entries, m1, symbol, rr)[0])
        for name, entries in groups.items() for rr in RATIOS
    }
    return {
        "symbol": symbol, "walk": walk_seed, "family": ASSETS[symbol].family,
        "days": (m1[-1]["epoch"] - m1[0]["epoch"]) / 86400, "analyses": rep.analyses,
        "unstable_pct": round(100 * rep.blocked_unstable / max(rep.analyses, 1), 1),
        "seconds": round(time.time() - t0), "trades": trades,
    }


def stats(trades: list, days: float) -> dict | None:
    """Statistiques d'une série (ordre chronologique). IC 95 % par l'écart-type."""
    if not trades:
        return None
    n = len(trades)
    gross = [t[0] for t in trades]
    net = [t[0] - t[1] for t in trades]

    def mean_ci(v):
        m = sum(v) / n
        sd = (sum((x - m) ** 2 for x in v) / (n - 1)) ** 0.5 if n > 1 else math.inf
        return m, 1.96 * sd / n ** 0.5

    streak = worst = 0
    for x in net:
        streak = streak + 1 if x <= 0 else 0
        worst = max(worst, streak)
    (mg, cg), (mn, cn) = mean_ci(gross), mean_ci(net)
    return {
        "n": n, "per_month": n / days * 30, "win": 100 * sum(x > 0 for x in net) / n,
        "tp": 100 * sum(t[2] == "T" for t in trades) / n, "expired": 100 * sum(t[2] == "E" for t in trades) / n,
        "gross": mg, "gross_ci": cg, "net": mn, "net_ci": cn, "worst_streak": worst,
    }


def _merge(runs: list[dict], key: str) -> dict | None:
    """Plusieurs actifs : trades regroupés, pire série = la pire d'un actif."""
    days = sum(r["days"] for r in runs)
    s = stats([t for r in runs for t in r["trades"][key]], days)
    if s:
        s["worst_streak"] = max(x["worst_streak"] for r in runs if (x := stats(r["trades"][key], r["days"])))
    return s


def _row(label: str, s: dict | None) -> str:
    if not s:
        return f"{label:<34} {0:>6}"
    return (f"{label:<34} {s['n']:>6} {s['per_month']:>7.1f} {s['win']:>6.1f} {s['expired']:>6.1f} "
            f"{s['gross']:>+8.3f} ±{s['gross_ci']:.3f} {s['net']:>+8.3f} ±{s['net_ci']:.3f} {s['worst_streak']:>5}")


def report(data: list[dict]) -> None:
    real = sorted((r for r in data if r["walk"] is None), key=lambda r: list(ASSETS).index(r["symbol"]))
    walks = [r for r in data if r["walk"] is not None]
    head = (f"{'':<34} {'n':>6} {'/mois*':>7} {'gagn%':>6} {'expir%':>6} "
            f"{'R brut':>8} {'':6} {'R net':>8} {'':6} {'série':>5}")
    print("* signaux par mois et par actif. « série » : pire suite de pertes.\n")
    print("Actif        jours   régime instable (entrées bloquées en direct)")
    for r in real:
        print(f"  {r['symbol']:<10} {r['days']:>5.1f}   {r['unstable_pct']:>5.1f} %")
    for title, runs in (("17 ACTIFS", real), ("MARCHE ALÉATOIRE", walks)):
        if not runs:
            continue
        print(f"\n═══ {title} ({len(runs)}) ═══\n{head}")
        for name in ("moteur", "sans_garde"):
            for score in SCORES:
                for rr in RATIOS:
                    print(_row(f"{name} score≥{score} 1:{rr:g}", _merge(runs, f"{name}:{score}|{rr}")))
        for name in ["deux_accord", *(f"seule:{k}" for k in strat_config.STRATEGY_KEYS), "hasard"]:
            for rr in RATIOS:
                print(_row(f"{name} 1:{rr:g}", _merge(runs, f"{name}|{rr}")))
    print(f"\n═══ PAR ACTIF, 1:2 ═══\n{head}")
    for name in ("sans_garde:80", "deux_accord", "hasard"):
        for r in real:
            print(_row(f"{name} {r['symbol']}", stats(r["trades"][f"{name}|2.0"], r["days"])))


def main() -> None:
    p = argparse.ArgumentParser(description="Campagne de mesure multi-actifs")
    p.add_argument("--symbols", default=",".join(ASSETS), help="actifs séparés par des virgules")
    p.add_argument("--days", type=int, default=90)
    p.add_argument("--workers", type=int, default=3)
    p.add_argument("--walks", default="R_25,R_50,R_75", help="actifs servant de modèle aux marches aléatoires")
    p.add_argument("--limit", type=int, default=0, help="garder les N dernières bougies M1 (essai rapide)")
    p.add_argument("--report", action="store_true", help="réafficher le dernier résultat")
    a = p.parse_args()
    if a.report:
        return report(json.loads(OUT_FILE.read_text(encoding="utf-8")))

    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    symbols = [s for s in a.symbols.split(",") if s]
    walks = [s for s in a.walks.split(",") if s in symbols]
    if bad := [s for s in symbols if s not in ASSETS]:
        sys.exit(f"Actifs inconnus : {bad}")
    data, done = {}, []
    for s in symbols:
        m1 = asyncio.run(fetch_m1_candles(s, a.days))
        if len(m1) < 5000:
            print(f"{s} : données insuffisantes ({len(m1)}), ignoré", flush=True)
            continue
        data[s] = m1[-a.limit:]
        gaps = sum(b["epoch"] - x["epoch"] != 60 for x, b in zip(m1, m1[1:]))
        print(f"{s} : {len(m1)} bougies M1, {gaps} trou(s)", flush=True)
    with ProcessPoolExecutor(a.workers) as pool:
        jobs = [pool.submit(measure, s, data[s]) for s in data]
        jobs += [pool.submit(measure, s, data[s], 42 + i) for i, s in enumerate(walks) if s in data]
        for j in as_completed(jobs):
            r = j.result()
            done.append(r)
            OUT_FILE.write_text(json.dumps(done), encoding="utf-8")
            print(f"[{len(done)}/{len(jobs)}] {r['symbol']}{' (marche)' if r['walk'] else ''} "
                  f"{r['seconds']} s — instable {r['unstable_pct']} %", flush=True)
    report(done)


if __name__ == "__main__":
    main()
