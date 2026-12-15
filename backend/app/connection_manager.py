"""
Gestionnaire des connexions WebSocket côté clients (frontend React).
Diffuse les données à tous les clients connectés.
"""

import asyncio
import json
import logging
from typing import List

from fastapi import WebSocket

logger = logging.getLogger(__name__)

# Un client lent ne doit jamais bloquer les autres ni la boucle de ticks
SEND_TIMEOUT = 5.0


def dumps(message: dict) -> str:
    return json.dumps(message, separators=(",", ":"), ensure_ascii=False)


class ConnectionManager:
    """Gère les connexions WebSocket des clients frontend."""

    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f"Client connecté. Total : {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info(f"Client déconnecté. Total : {len(self.active_connections)}")

    @property
    def has_clients(self) -> bool:
        return bool(self.active_connections)

    async def _send(self, ws: WebSocket, text: str) -> bool:
        try:
            await asyncio.wait_for(ws.send_text(text), timeout=SEND_TIMEOUT)
            return True
        except Exception:
            return False

    async def broadcast(self, message: dict):
        """
        Envoie un message JSON à tous les clients connectés.
        Le JSON est sérialisé UNE fois, puis envoyé en parallèle.
        """
        if not self.active_connections:
            return
        text = dumps(message)
        targets = list(self.active_connections)
        results = await asyncio.gather(*(self._send(ws, text) for ws in targets))
        for ws, ok in zip(targets, results):
            if not ok:
                self.disconnect(ws)


# Instance partagée
manager = ConnectionManager()
