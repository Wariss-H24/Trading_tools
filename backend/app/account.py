"""
Compte Deriv (Options / Deriv Trader) — nouvelle API Deriv (api.derivws.com).

Connexion en 3 temps (documentation : developers.deriv.com → Authentication) :
  1. GET  /trading/v1/options/accounts              → liste des comptes (démo / réel)
  2. POST /trading/v1/options/accounts/{id}/otp     → URL WebSocket avec un code à usage unique (120 s)
  3. WebSocket sur cette URL → balance, portfolio, proposal_open_contract, statement

En-têtes REST : Authorization: Bearer <Personal Access Token>  +  Deriv-App-ID: <App ID>.
L'App ID public 1089 et les anciens tokens ne fonctionnent pas : il faut une application
enregistrée sur developers.deriv.com et un token « pat_… ».

Les comptes MT5 ne sont pas accessibles par cette API.

Une seule connexion lit solde + positions + historique ; le résultat est gardé en cache
SNAPSHOT_TTL secondes pour que les 3 routes /account/* n'ouvrent pas 3 connexions.
"""

import asyncio
import json
import logging
import time
from dataclasses import dataclass, field
from typing import Optional

import httpx
import websockets

from app.config import settings

logger = logging.getLogger(__name__)

API_BASE = "https://api.derivws.com/trading/v1/options"
SNAPSHOT_TTL = 10.0          # secondes
STATEMENT_LIMIT = 25
MAX_CONTRACT_DETAILS = 15    # détails (P/L) demandés pour au plus N positions


# ─────────────────────────────────────────────
# Structures de données
# ─────────────────────────────────────────────

@dataclass
class AccountInfo:
    loginid: str
    balance: float
    currency: str
    account_type: str        # "demo" | "real"
    is_virtual: bool
    status: str
    last_updated: float = field(default_factory=time.time)

    def to_dict(self) -> dict:
        return {
            "loginid": self.loginid,
            "balance": self.balance,
            "currency": self.currency,
            "account_type": self.account_type,
            "is_virtual": self.is_virtual,
            "status": self.status,
            "last_updated": self.last_updated,
        }


@dataclass
class OpenPosition:
    contract_id: str
    contract_type: str
    symbol: str
    buy_price: float
    current_value: float
    profit_loss: float
    profit_loss_pct: float
    entry_spot: float
    current_spot: float
    date_start: int
    expiry_time: Optional[int]
    status: str
    longcode: str
    payout: float

    def to_dict(self) -> dict:
        return {
            "contract_id": self.contract_id,
            "contract_type": self.contract_type,
            "symbol": self.symbol,
            "buy_price": self.buy_price,
            "current_value": self.current_value,
            "profit_loss": round(self.profit_loss, 2),
            "profit_loss_pct": round(self.profit_loss_pct, 2),
            "entry_spot": self.entry_spot,
            "current_spot": self.current_spot,
            "date_start": self.date_start,
            "expiry_time": self.expiry_time,
            "status": self.status,
            "duration": self.longcode,
            "payout": self.payout,
        }


@dataclass
class Transaction:
    transaction_id: str
    action: str
    amount: float
    balance_after: float
    contract_id: Optional[str]
    symbol: str
    timestamp: int
    contract_type: str = ""
    shortcode: str = ""
    longcode: str = ""

    def to_dict(self) -> dict:
        return {
            "transaction_id": self.transaction_id,
            "action": self.action,
            "amount": self.amount,
            "balance_after": self.balance_after,
            "contract_id": self.contract_id,
            "symbol": self.symbol,
            "contract_type": self.contract_type,
            "shortcode": self.shortcode,
            "longcode": self.longcode,
            "timestamp": self.timestamp,
        }


class AccountError(Exception):
    """Erreur lisible par l'utilisateur (affichée dans l'interface)."""


def parse_shortcode(code: str) -> tuple[str, str]:
    """« CALL_1HZ100V_190.14_1797421596_5T_S0P_0 » → (« CALL », « 1HZ100V »)."""
    parts = (code or "").split("_")
    if len(parts) < 2:
        return "", ""
    # Symboles contenant « _ » : R_10, R_25…
    if len(parts) >= 3 and parts[1] == "R" and parts[2].isdigit():
        return parts[0], f"R_{parts[2]}"
    return parts[0], parts[1]


def _f(v, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


# ─────────────────────────────────────────────
# Accès à l'API
# ─────────────────────────────────────────────

def _headers() -> dict:
    return {
        "Authorization": f"Bearer {settings.deriv_api_token}",
        "Deriv-App-ID": settings.account_app_id,
        "Accept": "application/json",
    }


def _api_error(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        errs = body.get("errors") or []
        if errs:
            return errs[0].get("message") or errs[0].get("code") or resp.text
    except ValueError:
        pass
    return (resp.text or f"HTTP {resp.status_code}").strip()[:200]


def _explain(status: int, msg: str) -> str:
    """Traduit les erreurs fréquentes en consignes claires."""
    low = msg.lower()
    if "invalid application" in low or "app id" in low:
        return ("App ID refusé : utilisez l'App ID de votre application enregistrée sur "
                "developers.deriv.com (DERIV_ACCOUNT_APP_ID ou DERIV_APP_ID dans backend/.env).")
    if "token" in low and status == 401:
        return ("Token refusé (invalide ou expiré) : créez un token « pat_… » dans "
                "developers.deriv.com → API tokens et mettez-le dans DERIV_API_TOKEN.")
    return f"Erreur Deriv ({status}) : {msg}"


async def _list_accounts(client: httpx.AsyncClient) -> list[dict]:
    r = await client.get(f"{API_BASE}/accounts", headers=_headers())
    if r.status_code != 200:
        raise AccountError(_explain(r.status_code, _api_error(r)))
    data = r.json().get("data") or []
    return data if isinstance(data, list) else []


def _pick_account(accounts: list[dict]) -> dict:
    """Compte choisi : DERIV_ACCOUNT_ID s'il est défini, sinon le 1er compte actif du type voulu."""
    if not accounts:
        raise AccountError("Aucun compte Options trouvé pour ce token.")
    if settings.deriv_account_id:
        for a in accounts:
            if a.get("account_id") == settings.deriv_account_id:
                return a
        raise AccountError("DERIV_ACCOUNT_ID ne correspond à aucun compte de ce token.")
    wanted = settings.deriv_account_type.lower()
    active = [a for a in accounts if str(a.get("status", "active")).lower() == "active"] or accounts
    for a in active:
        if str(a.get("account_type", "")).lower() == wanted:
            return a
    return active[0]


async def _otp_url(client: httpx.AsyncClient, account_id: str) -> str:
    r = await client.post(f"{API_BASE}/accounts/{account_id}/otp", headers=_headers())
    if r.status_code != 200:
        raise AccountError(_explain(r.status_code, _api_error(r)))
    url = (r.json().get("data") or {}).get("url")
    if not url:
        raise AccountError("Réponse Deriv inattendue : pas d'URL de connexion.")
    return url


class _Session:
    """Connexion WebSocket authentifiée : requêtes numérotées (req_id)."""

    def __init__(self, ws):
        self.ws = ws
        self._next = 0

    async def request(self, payload: dict, timeout: float = 10.0) -> dict:
        self._next += 1
        rid = self._next
        await self.ws.send(json.dumps({**payload, "req_id": rid}))
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise AccountError(f"Délai dépassé pour « {next(iter(payload))} ».")
            msg = json.loads(await asyncio.wait_for(self.ws.recv(), timeout=remaining))
            if msg.get("req_id") != rid:
                continue
            if msg.get("error"):
                err = msg["error"]
                raise AccountError(f"{next(iter(payload))} : {err.get('message') or err.get('code')}")
            return msg


# ─────────────────────────────────────────────
# Gestionnaire de compte
# ─────────────────────────────────────────────

class AccountManager:
    def __init__(self):
        self.info: Optional[AccountInfo] = None
        self.open_positions: list[OpenPosition] = []
        self.transactions: list[Transaction] = []
        self._authorized: bool = False
        self._error: Optional[str] = None
        self._snapshot_at: float = 0.0
        self._lock = asyncio.Lock()

    async def refresh(self, force: bool = False) -> bool:
        """Lit solde + positions + historique en une connexion (cache SNAPSHOT_TTL)."""
        if not settings.deriv_api_token:
            self._error = "DERIV_API_TOKEN non configuré dans backend/.env"
            return False
        async with self._lock:
            if not force and self._authorized and time.monotonic() - self._snapshot_at < SNAPSHOT_TTL:
                return True
            try:
                await self._fetch_snapshot()
                self._authorized = True
                self._error = None
                self._snapshot_at = time.monotonic()
                return True
            except AccountError as e:
                self._error = str(e)
            except (httpx.HTTPError, OSError, asyncio.TimeoutError, websockets.WebSocketException) as e:
                self._error = f"Connexion à Deriv impossible : {type(e).__name__}"
            self._authorized = False
            logger.warning(f"Compte Deriv : {self._error}")
            return False

    async def _fetch_snapshot(self) -> None:
        async with httpx.AsyncClient(timeout=15.0) as client:
            account = _pick_account(await _list_accounts(client))
            url = await _otp_url(client, account["account_id"])

        async with websockets.connect(url, ping_interval=None, open_timeout=10) as ws:
            s = _Session(ws)
            bal = (await s.request({"balance": 1})).get("balance") or {}
            port = (await s.request({"portfolio": 1})).get("portfolio") or {}
            contracts = port.get("contracts") or []

            # Valeur actuelle et P/L de chaque position ouverte
            details: dict[str, dict] = {}
            for c in contracts[:MAX_CONTRACT_DETAILS]:
                cid = c.get("contract_id")
                if cid is None:
                    continue
                try:
                    poc = await s.request({"proposal_open_contract": 1, "contract_id": cid})
                    details[str(cid)] = poc.get("proposal_open_contract") or {}
                except AccountError as e:
                    logger.debug(f"Détail du contrat {cid} indisponible : {e}")

            stmt = (await s.request({"statement": 1, "description": 1, "limit": STATEMENT_LIMIT})).get("statement") or {}

        acc_type = str(account.get("account_type", "")).lower()
        self.info = AccountInfo(
            loginid=str(bal.get("loginid") or account.get("account_id", "")),
            balance=_f(bal.get("balance", account.get("balance"))),
            currency=str(bal.get("currency") or account.get("currency") or "USD"),
            account_type=acc_type or "demo",
            is_virtual=acc_type != "real",
            status=str(account.get("status", "")),
        )

        positions = []
        for c in contracts:
            d = details.get(str(c.get("contract_id")), {})
            buy_price = _f(d.get("buy_price", c.get("buy_price")))
            bid_price = _f(d.get("bid_price", c.get("bid_price")))
            profit = _f(d.get("profit"), bid_price - buy_price)
            positions.append(OpenPosition(
                contract_id=str(c.get("contract_id", "")),
                contract_type=str(d.get("contract_type") or c.get("contract_type", "")),
                symbol=str(d.get("underlying") or c.get("underlying") or c.get("symbol", "")),
                buy_price=buy_price,
                current_value=bid_price,
                profit_loss=profit,
                profit_loss_pct=_f(d.get("profit_percentage"), (profit / buy_price * 100) if buy_price else 0.0),
                entry_spot=_f(d.get("entry_spot", c.get("entry_spot"))),
                current_spot=_f(d.get("current_spot", c.get("current_spot"))),
                date_start=int(_f(d.get("date_start", c.get("date_start")))),
                expiry_time=d.get("date_expiry", c.get("date_expiry")),
                status=str(d.get("status") or "open"),
                longcode=str(d.get("longcode") or c.get("longcode", "")),
                payout=_f(d.get("payout", c.get("payout"))),
            ))
        self.open_positions = positions

        self.transactions = []
        for t in (stmt.get("transactions") or []):
            ctype, sym = parse_shortcode(str(t.get("shortcode") or ""))
            self.transactions.append(Transaction(
                transaction_id=str(t.get("transaction_id", "")),
                action=str(t.get("action_type", "")),
                amount=_f(t.get("amount")),
                balance_after=_f(t.get("balance_after")),
                contract_id=str(t["contract_id"]) if t.get("contract_id") else None,
                symbol=sym or str(t.get("underlying") or ""),
                timestamp=int(_f(t.get("transaction_time"))),
                contract_type=ctype,
                shortcode=str(t.get("shortcode") or ""),
                longcode=str(t.get("longcode") or ""),
            ))
        logger.info(
            f"Compte Deriv ({self.info.account_type}) : {self.info.balance:.2f} {self.info.currency} · "
            f"{len(self.open_positions)} position(s) ouverte(s)"
        )

    # ── Accès utilisés par les routes ──

    async def connect_and_authorize(self) -> bool:
        return await self.refresh(force=True)

    async def fetch_account_info(self) -> Optional[AccountInfo]:
        return self.info if await self.refresh() else None

    async def fetch_open_positions(self) -> list[OpenPosition]:
        return self.open_positions if await self.refresh() else []

    async def fetch_transactions(self, limit: int = 20) -> list[Transaction]:
        return self.transactions[:limit] if await self.refresh() else []

    def invalidate(self) -> None:
        """Oublie le cache (nouveau token)."""
        self._snapshot_at = 0.0
        self._authorized = False

    def get_status(self) -> dict:
        return {
            "connected": self._authorized,
            "authenticated": self._authorized,
            "error": self._error,
            "has_account": self.info is not None,
            "token_configured": bool(settings.deriv_api_token),
        }


# Instance globale
account_manager = AccountManager()
