"""
Journal de signaux — forward test sans argent.

Chaque signal actionnable (BUY/SELL confirmé, verrouillé, mise > 0) est enregistré
avec son TP/SL, puis suivi tick par tick jusqu'à TP, SL ou expiration.

Pour chaque signal, un trade « contrôle » INVERSE est enregistré au même instant
(direction opposée, TP/SL en miroir). Si le moteur a un vrai avantage, le signal doit
nettement battre son contrôle ; sinon les deux se valent et il n'y a pas d'edge.

Fichier à placer dans : backend/app/journal.py
"""
import json
import logging
import re
import sqlite3
from collections import Counter
from pathlib import Path

logger = logging.getLogger(__name__)

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "journal.db"
MAX_HOLD_MIN = 60  # durée max de suivi d'un trade (minutes)

SCHEMA = """
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pair_id INTEGER,
  kind TEXT NOT NULL,              -- 'signal' | 'control'
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL,
  opened_ts REAL NOT NULL,
  entry REAL NOT NULL,
  tp REAL NOT NULL,
  sl REAL NOT NULL,
  expires_ts REAL NOT NULL,
  confidence INTEGER,
  strategies_agree INTEGER,
  context TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN',  -- OPEN | TP | SL | EXPIRED
  closed_ts REAL,
  exit_price REAL,
  r_multiple REAL                  -- résultat en multiples du risque (SL = -1R)
);
CREATE INDEX IF NOT EXISTS idx_trades_open ON trades(status, symbol);
"""


class Journal:
    def __init__(self, db_path: Path = DB_PATH):
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(db_path), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.db.commit()
        # trades ouverts gardés en mémoire pour ne pas interroger la base à chaque tick
        self._open: list[dict] = [
            dict(r) for r in self.db.execute("SELECT * FROM trades WHERE status='OPEN'")
        ]
        # diagnostic : pourquoi aucun signal n'est enregistré ? (en mémoire, remis à zéro au redémarrage)
        self.analyses = 0
        self.rejects: Counter = Counter()
        self._last_report_ts = 0.0
        logger.info(f"[JOURNAL] {len(self._open)} trade(s) ouvert(s) rechargé(s)")

    # ── Enregistrement ─────────────────────────────────────────────
    def _reject(self, reason: str) -> None:
        if len(self.rejects) > 60 and reason not in self.rejects:
            reason = "autres"
        self.rejects[reason] += 1

    def _report(self, ts: float) -> None:
        """Résumé dans les logs toutes les 10 minutes de marché."""
        if self._last_report_ts == 0.0:
            self._last_report_ts = ts
        if ts - self._last_report_ts < 600:
            return
        self._last_report_ts = ts
        top = ", ".join(f"{n}× {r}" for r, n in self.rejects.most_common(4))
        logger.info(f"[JOURNAL] {self.analyses} analyses, rejets principaux : {top or 'aucun'}")

    def maybe_log(self, result) -> None:
        """À appeler après analyze(). N'enregistre que les vrais signaux actionnables."""
        try:
            self.analyses += 1
            self._report(float(result.timestamp))
            pos = result.position
            # Signal déjà journalisé à son émission : les ticks suivants le réaffichent seulement
            if result.signal_locked:
                return
            if result.signal not in ("BUY", "SELL"):
                why = re.sub(r"\d+(\.\d+)?", "#", (result.why or "WAIT"))[:70]
                self._reject(f"pas de signal : {why}")
                return
            if not result.confirmation_ok:
                self._reject("signal non confirmé (3 bougies M15)")
                return
            # Un signal vient d'être verrouillé quand signal_remaining > 0
            # (signal_locked ne devient vrai qu'aux ticks suivants).
            if result.signal_remaining <= 0:
                self._reject("confiance < 60")
                return
            if pos is None or pos.total_stake <= 0:
                self._reject("mise = 0")
                return
            # un seul signal ouvert à la fois par actif
            if any(t["symbol"] == result.symbol and t["kind"] == "signal" for t in self._open):
                return

            entry = float(result.price)
            tp_dist = abs(pos.take_profit - pos.entry_price)
            sl_dist = abs(pos.entry_price - pos.stop_loss)
            if tp_dist <= 0 or sl_dist <= 0:
                return

            ts = float(result.timestamp)
            expires = ts + min(pos.max_duration_min, MAX_HOLD_MIN) * 60
            agree = None
            if result.strategies is not None:
                agree = result.strategies.strategies_agree
            ctx = json.dumps(
                result.context.to_dict() if result.context else {}, default=str
            )

            sign = 1 if result.signal == "BUY" else -1
            sig_id = self._insert(
                None, "signal", result.symbol, result.signal, ts, entry,
                entry + sign * tp_dist, entry - sign * sl_dist, expires,
                result.confidence, agree, ctx,
            )
            self._insert(
                sig_id, "control", result.symbol,
                "SELL" if result.signal == "BUY" else "BUY", ts, entry,
                entry - sign * tp_dist, entry + sign * sl_dist, expires,
                result.confidence, agree, ctx,
            )
            logger.info(f"[JOURNAL] signal #{sig_id} {result.signal} {result.symbol} @ {entry}")
        except Exception as e:
            logger.error(f"[JOURNAL] erreur maybe_log : {e}", exc_info=True)

    def _insert(self, pair_id, kind, symbol, direction, ts, entry, tp, sl,
                expires, conf, agree, ctx) -> int:
        cur = self.db.execute(
            """INSERT INTO trades (pair_id, kind, symbol, direction, opened_ts, entry,
               tp, sl, expires_ts, confidence, strategies_agree, context)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (pair_id, kind, symbol, direction, ts, entry, tp, sl, expires, conf, agree, ctx),
        )
        self.db.commit()
        row = dict(self.db.execute("SELECT * FROM trades WHERE id=?", (cur.lastrowid,)).fetchone())
        self._open.append(row)
        return cur.lastrowid

    # ── Suivi tick par tick ────────────────────────────────────────
    def on_tick(self, symbol: str, price: float, ts: float) -> None:
        """À appeler à chaque tick reçu, AVANT analyze()."""
        if not self._open:
            return
        still_open = []
        for t in self._open:
            if t["symbol"] != symbol:
                still_open.append(t)
                continue
            buy = t["direction"] == "BUY"
            if (buy and price >= t["tp"]) or (not buy and price <= t["tp"]):
                self._close(t, "TP", price, ts)
            elif (buy and price <= t["sl"]) or (not buy and price >= t["sl"]):
                self._close(t, "SL", price, ts)
            elif ts >= t["expires_ts"]:
                self._close(t, "EXPIRED", price, ts)
            else:
                still_open.append(t)
        self._open = still_open

    def _close(self, t: dict, status: str, price: float, ts: float) -> None:
        sign = 1 if t["direction"] == "BUY" else -1
        sl_dist = abs(t["entry"] - t["sl"])
        r = sign * (price - t["entry"]) / sl_dist if sl_dist else 0.0
        self.db.execute(
            "UPDATE trades SET status=?, closed_ts=?, exit_price=?, r_multiple=? WHERE id=?",
            (status, ts, price, round(r, 4), t["id"]),
        )
        self.db.commit()


journal = Journal()
