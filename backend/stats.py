"""
Statistiques du journal : signaux vs contrôle inverse.

Usage (depuis backend/) :   python stats.py
Fichier à placer dans : backend/stats.py
"""
import math
import sqlite3
from pathlib import Path

DB = Path(__file__).resolve().parent / "data" / "journal.db"


def summarize(rs: list[float]) -> dict:
    n = len(rs)
    if n == 0:
        return {"n": 0}
    wins = [r for r in rs if r > 0]
    losses = [r for r in rs if r <= 0]
    mean = sum(rs) / n
    sd = math.sqrt(sum((r - mean) ** 2 for r in rs) / (n - 1)) if n > 1 else 0.0
    ci = 1.96 * sd / math.sqrt(n) if n > 1 else float("nan")
    gross_loss = -sum(losses)
    pf = (sum(wins) / gross_loss) if gross_loss > 0 else float("inf")
    cum = peak = dd = 0.0
    for r in rs:
        cum += r
        peak = max(peak, cum)
        dd = max(dd, peak - cum)
    return {"n": n, "win_rate": len(wins) / n, "mean_r": mean, "ci": ci,
            "total_r": sum(rs), "pf": pf, "max_dd": dd}


def line(label: str, s: dict) -> str:
    if s["n"] == 0:
        return f"  {label:<9} aucun trade clôturé"
    return (f"  {label:<9} n={s['n']:<4} gagnants={s['win_rate']*100:5.1f}%  "
            f"espérance={s['mean_r']:+.3f}R (±{s['ci']:.3f})  total={s['total_r']:+.1f}R  "
            f"profit factor={s['pf']:.2f}  drawdown max={s['max_dd']:.1f}R")


def main() -> None:
    if not DB.exists():
        print("Pas encore de journal (backend/data/journal.db introuvable).")
        return
    db = sqlite3.connect(str(DB))
    opened = db.execute("SELECT COUNT(*) FROM trades WHERE status='OPEN' AND kind='signal'").fetchone()[0]
    symbols = [r[0] for r in db.execute("SELECT DISTINCT symbol FROM trades")]
    print(f"Signaux encore ouverts : {opened}\n")
    for sym in [None] + symbols:
        where = "" if sym is None else f"AND symbol='{sym}'"
        print(f"=== {'TOUS LES ACTIFS' if sym is None else sym} ===")
        for kind, label in (("signal", "SIGNAL"), ("control", "CONTRÔLE")):
            rs = [r[0] for r in db.execute(
                f"SELECT r_multiple FROM trades WHERE kind='{kind}' AND status!='OPEN' {where} "
                f"ORDER BY closed_ts")]
            print(line(label, summarize(rs)))
        st = dict(db.execute(
            f"SELECT status, COUNT(*) FROM trades WHERE kind='signal' AND status!='OPEN' {where} "
            f"GROUP BY status").fetchall())
        if st:
            print(f"  signaux par issue : {st}")
        print()
    n_sig = db.execute("SELECT COUNT(*) FROM trades WHERE kind='signal' AND status!='OPEN'").fetchone()[0]
    if n_sig < 100:
        print(f"⚠ Seulement {n_sig} signaux clôturés : trop peu pour conclure (vise 200 à 300).")
    print("Lecture : si l'espérance du SIGNAL n'est pas nettement au-dessus de celle du CONTRÔLE "
          "(intervalles ±  qui ne se chevauchent pas), il n'y a pas d'avantage démontré.")


if __name__ == "__main__":
    main()
