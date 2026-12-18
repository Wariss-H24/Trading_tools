"""
Routes REST pour les données du compte Deriv.
Chaque endpoint ouvre sa propre connexion WebSocket dédiée.
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from app.account import account_manager
from app.security import require_access

router = APIRouter(prefix="/account", tags=["account"], dependencies=[Depends(require_access)])


def _check_token():
    """Vérifie que le token est configuré, lève 401 sinon."""
    status = account_manager.get_status()
    if not status["token_configured"]:
        raise HTTPException(
            status_code=401,
            detail="DERIV_API_TOKEN non configuré dans backend/.env",
        )


@router.get("/status")
async def get_status():
    """Statut de la connexion compte."""
    return account_manager.get_status()


@router.get("/info")
async def get_account_info():
    """Informations du compte (solde, devise, type)."""
    _check_token()
    info = await account_manager.fetch_account_info()
    if not info:
        raise HTTPException(
            status_code=502,
            detail=account_manager.get_status().get("error") or "Impossible de récupérer les infos du compte",
        )
    return info.to_dict()


@router.get("/positions")
async def get_positions():
    """Positions (contrats) ouvertes."""
    _check_token()
    if not await account_manager.refresh():
        raise HTTPException(status_code=502, detail=account_manager.get_status().get("error"))
    positions = await account_manager.fetch_open_positions()
    return {
        "count": len(positions),
        "positions": [p.to_dict() for p in positions],
    }


@router.get("/transactions")
async def get_transactions(limit: int = Query(20, ge=1, le=200)):
    """Historique des transactions récentes."""
    _check_token()
    if not await account_manager.refresh():
        raise HTTPException(status_code=502, detail=account_manager.get_status().get("error"))
    txs = await account_manager.fetch_transactions(limit=limit)
    return {
        "count": len(txs),
        "transactions": [t.to_dict() for t in txs],
    }


@router.post("/connect")
async def connect_account():
    """Force une reconnexion et retourne les infos du compte."""
    _check_token()
    account_manager.invalidate()
    info = await account_manager.fetch_account_info()
    if info:
        return {
            "status": "connected",
            "account": info.to_dict(),
        }
    return {
        "status": "failed",
        "error": account_manager.get_status().get("error"),
    }
