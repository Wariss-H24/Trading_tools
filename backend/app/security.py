"""
Protection des routes sensibles (compte, réglages, journal).

Deux modes :
  - APP_ACCESS_KEY définie → l'en-tête X-Access-Key est obligatoire.
  - APP_ACCESS_KEY vide    → seules les requêtes venant de cette machine passent.
    Un serveur mis en ligne sans clé refuse donc ces routes au lieu de les ouvrir.

La clé est saisie par l'utilisateur dans Paramètres → Système. Ne jamais la mettre
dans une variable VITE_* : elle serait lisible dans le JavaScript public.
"""
import re
import secrets
from urllib.parse import urlsplit

from fastapi import HTTPException, Request, WebSocket

from app.config import settings

LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost"}


def origin_allowed(origin: str | None) -> bool:
    """Origine absente = client hors navigateur (curl, scripts) : pas de risque CSRF."""
    if origin is None or origin in settings.allowed_origins:
        return True
    regex = settings.allowed_origin_regex
    return bool(regex and re.fullmatch(regex, origin))


def _is_local(request: Request) -> bool:
    """Client local ET adresse demandée locale (bloque tunnels et DNS rebinding)."""
    client = request.client.host if request.client else ""
    host = urlsplit(f"//{request.headers.get('host', '')}").hostname or ""
    return client in LOCAL_HOSTS and host in LOCAL_HOSTS


async def require_access(request: Request) -> None:
    """Dépendance FastAPI des routes sensibles. 403 : le 401 signifie « token Deriv absent »."""
    if not origin_allowed(request.headers.get("origin")):
        raise HTTPException(status_code=403, detail="Origine non autorisée")
    key = settings.app_access_key
    if key:
        given = request.headers.get("x-access-key", "")
        if not secrets.compare_digest(given.encode(), key.encode()):
            raise HTTPException(
                status_code=403,
                detail="Clé d'accès manquante ou incorrecte (Paramètres → Système)",
            )
    elif not _is_local(request):
        raise HTTPException(
            status_code=403,
            detail="Accès distant refusé : définir APP_ACCESS_KEY sur le serveur",
        )


def websocket_allowed(websocket: WebSocket) -> bool:
    """CORS ne s'applique pas aux WebSockets : l'origine se vérifie à la main."""
    return origin_allowed(websocket.headers.get("origin"))
