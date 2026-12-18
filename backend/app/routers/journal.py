"""
Routes REST pour le journal de forward test.
"""
import sqlite3
import sys
from pathlib import Path
from fastapi import APIRouter, Depends
from app.journal import journal, DB_PATH
from app.security import require_access

# Import stats.py depuis backend/ (hors package app)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
from stats import summarize as _summarize
import math

_EMPTY_STATS = {"n": 0, "win_rate": 0.0, "mean_r": 0.0, "ci": None, "total_r": 0.0, "pf": None, "max_dd": 0.0}


def summarize(rs: list[float]) -> dict:
    """Stats complètes et sérialisables en JSON (NaN / Infinity → None)."""
    out = {**_EMPTY_STATS, **_summarize(rs)}
    return {k: (None if isinstance(v, float) and not math.isfinite(v) else v) for k, v in out.items()}

router = APIRouter(prefix="/journal", tags=["journal"])


@router.get("/stats")
async def get_stats():
    """Statistiques globales : signal vs contrôle, par actif."""
    if not DB_PATH.exists():
        return {"status": "no_data", "message": "Pas encore de journal."}

    db = sqlite3.connect(str(DB_PATH))
    db.row_factory = sqlite3.Row

    opened = db.execute(
        "SELECT COUNT(*) FROM trades WHERE status='OPEN' AND kind='signal'"
    ).fetchone()[0]

    symbols = [r[0] for r in db.execute("SELECT DISTINCT symbol FROM trades")]

    result = {"open_signals": opened, "by_asset": {}}

    for sym in [None] + symbols:
        where = "" if sym is None else "AND symbol = ?"
        sym_params: tuple = () if sym is None else (sym,)
        key = "all" if sym is None else sym
        entry: dict = {}

        for kind in ("signal", "control"):
            rs = [r[0] for r in db.execute(
                "SELECT r_multiple FROM trades "
                f"WHERE kind = ? AND status!='OPEN' {where} "
                "ORDER BY closed_ts",
                (kind, *sym_params),
            )]
            entry[kind] = summarize(rs)

        st = dict(db.execute(
            "SELECT status, COUNT(*) FROM trades "
            f"WHERE kind='signal' AND status!='OPEN' {where} "
            "GROUP BY status",
            sym_params,
        ).fetchall())
        entry["outcomes"] = st
        result["by_asset"][key] = entry

    n_sig = db.execute(
        "SELECT COUNT(*) FROM trades WHERE kind='signal' AND status!='OPEN'"
    ).fetchone()[0]
    result["total_closed"] = n_sig
    result["warning"] = (
        f"Seulement {n_sig} signaux clôturés — vise 200 à 300 pour conclure."
        if n_sig < 100 else None
    )
    db.close()
    return result


@router.get("/trades")
async def get_trades(limit: int = 50, symbol: str = None, kind: str = None):
    """Derniers trades du journal (signal + contrôle)."""
    if not DB_PATH.exists():
        return {"trades": []}

    db = sqlite3.connect(str(DB_PATH))
    db.row_factory = sqlite3.Row

    # Paramètres liés : jamais de valeur utilisateur interpolée dans le SQL
    where_parts: list[str] = []
    params: list = []
    if symbol:
        where_parts.append("symbol = ?")
        params.append(symbol)
    if kind in ("signal", "control"):
        where_parts.append("kind = ?")
        params.append(kind)
    where = ("WHERE " + " AND ".join(where_parts)) if where_parts else ""
    params.append(max(1, min(int(limit), 5000)))

    rows = db.execute(
        f"SELECT * FROM trades {where} ORDER BY opened_ts DESC LIMIT ?", params
    ).fetchall()
    db.close()
    return {"trades": [dict(r) for r in rows]}


@router.delete("/reset", dependencies=[Depends(require_access)])
async def reset_journal():
    """Vide le journal (utile pour repartir d'un test propre)."""
    if not DB_PATH.exists():
        return {"status": "nothing_to_reset"}
    db = sqlite3.connect(str(DB_PATH))
    db.execute("DELETE FROM trades")
    db.commit()
    db.close()
    journal._open.clear()
    return {"status": "ok", "message": "Journal vidé."}


@router.get("/funnel")
async def get_funnel():
    """Pourquoi aucun signal : compteurs de rejets depuis le démarrage du backend."""
    return {"analyses": journal.analyses, "rejects": dict(journal.rejects.most_common(15))}
