"""
Routes WebSocket et REST pour les données de marché.
WebSocket envoie : ticks + analyse + bougies OHLC par timeframe.
"""

import asyncio
import logging
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.candle_store import TIMEFRAMES, candle_store
from app import live_state
from app.connection_manager import dumps, manager
from app.security import websocket_allowed
from app.tick_store import tick_store

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/market", tags=["market"])

PRICES_TTL = 3.0
_prices_cache: tuple[float, dict] | None = None
_prices_lock = asyncio.Lock()

@router.websocket("/ws")
async def websocket_market(websocket: WebSocket):
    """
    WebSocket endpoint pour le frontend.
    Envoie snapshot + tick initial dès la connexion.
    """
    if not websocket_allowed(websocket):
        logger.warning("WebSocket refusé : origine non autorisée")
        await websocket.close(code=1008)
        return
    await manager.connect(websocket)

    try:
        # 1. Snapshot bougies (toujours reconstruit : les bougies sont live)
        snapshot = _build_candles_snapshot()
        if snapshot:
            await websocket.send_text(dumps({"type": "candles_snapshot", "data": snapshot}))
            logger.info(f"Snapshot envoyé au client ({len(snapshot)} TF)")
        else:
            logger.info("Snapshot vide — client recevra le broadcast quand prêt")

        # 2. Tick initial + dernière analyse en cache — débloque le loader
        last = tick_store.last
        if last and last.price > 0:
            msg: dict = {
                "type": "tick",
                "symbol": last.symbol,
                "price": last.price,
                "timestamp": last.timestamp,
            }
            analysis = live_state.last_analysis
            if analysis is None:
                from app.analysis.engine import analyze
                result = analyze(symbol=last.symbol, base_amount=live_state.base_amount)
                analysis = result.to_dict() if result else None
            if analysis:
                msg["analysis"] = analysis
            await websocket.send_text(dumps(msg))

    except Exception as e:
        logger.warning(f"Envoi initial échoué : {e}")

    try:
        while True:
            data = await websocket.receive_text()
            if data == 'ping':
                await websocket.send_text('pong')
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception as e:
        logger.error(f"Erreur WebSocket inattendue : {e}")
        manager.disconnect(websocket)


def _candle_dict(c) -> dict:
    return {
        "time":  c.timestamp,
        "open":  round(c.open,  4),
        "high":  round(c.high,  4),
        "low":   round(c.low,   4),
        "close": round(c.close, 4),
    }


def _build_candles_snapshot() -> dict:
    """Snapshot complet des bougies pour tous les TF."""
    snapshot = {}
    for gran, label in TIMEFRAMES.items():
        candles = candle_store.get_candles(gran)
        if candles:
            snapshot[label] = [_candle_dict(c) for c in candles]
    return snapshot


@router.get("/last-tick")
async def get_last_tick():
    """Retourne le dernier tick reçu."""
    tick = tick_store.last
    if not tick:
        return {"status": "no_data"}
    return tick_store.to_dict(tick)


@router.get("/prices")
async def get_all_prices():
    """
    Retourne les derniers prix de tous les actifs supportés via l'API Deriv REST.
    Utilisé pour le ticker de la page d'accueil (et le scanner).
    """

    global _prices_cache
    # Cache court : chaque appel ouvrait une nouvelle connexion Deriv
    now = time.monotonic()
    if _prices_cache and now - _prices_cache[0] < PRICES_TTL:
        return _prices_cache[1]

    async with _prices_lock:
        if _prices_cache and time.monotonic() - _prices_cache[0] < PRICES_TTL:
            return _prices_cache[1]
        payload = await _fetch_all_prices()
        if payload["prices"]:
            _prices_cache = (time.monotonic(), payload)
        return payload


async def _fetch_all_prices() -> dict:
    import asyncio
    import json
    import websockets
    from app.config import settings
    from app.assets import ASSETS

    symbols = list(ASSETS.keys())
    results = {}

    try:
        url = f"{settings.deriv_ws_url}?app_id={settings.deriv_app_id}"
        async with websockets.connect(url, ping_interval=None, open_timeout=8) as ws:
            # Envoyer toutes les requêtes en parallèle
            for sym in symbols:
                await ws.send(json.dumps({
                    "ticks_history": sym,
                    "count": 2,
                    "end": "latest",
                    "style": "ticks",
                    "req_id": hash(sym) & 0xFFFF,
                }))

            # Collecter les réponses avec un timeout
            deadline = asyncio.get_event_loop().time() + 6.0
            while len(results) < len(symbols):
                remaining = deadline - asyncio.get_event_loop().time()
                if remaining <= 0:
                    break
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
                    msg = json.loads(raw)
                    if msg.get("msg_type") == "history":
                        sym = msg.get("echo_req", {}).get("ticks_history")
                        prices = msg.get("history", {}).get("prices", [])
                        times  = msg.get("history", {}).get("times", [])
                        if sym and len(prices) >= 1:
                            price = float(prices[-1])
                            prev  = float(prices[-2]) if len(prices) >= 2 else price
                            pct   = ((price - prev) / prev * 100) if prev else 0
                            results[sym] = {
                                "symbol": sym,
                                "label":  ASSETS[sym].label if sym in ASSETS else sym,
                                "price":  price,
                                "change_pct": round(pct, 3),
                            }
                except asyncio.TimeoutError:
                    break
    except Exception as e:
        logger.warning(f"Erreur fetch prices : {e}")

    return {"prices": results}



@router.get("/ticks")
async def get_ticks(limit: int = 50):
    """Retourne les derniers N ticks."""
    ticks = tick_store.all[-limit:]
    return [tick_store.to_dict(t) for t in ticks]


@router.get("/candles/{timeframe}")
async def get_candles(timeframe: str, limit: int = 200):
    """
    Retourne les bougies OHLC d'un timeframe.
    timeframe : '1min' | '5min' | '15min' | '1h'
    """
    # Trouver la granularité correspondante
    gran_map = {v: k for k, v in TIMEFRAMES.items()}
    gran = gran_map.get(timeframe)
    if gran is None:
        return {"error": f"Timeframe inconnu : {timeframe}. Disponibles : {list(gran_map.keys())}"}

    candles = candle_store.get_candles(gran)[-limit:]
    return {
        "timeframe": timeframe,
        "granularity": gran,
        "count": len(candles),
        "candles": [_candle_dict(c) for c in candles],
    }


@router.get("/candles")
async def get_all_candles():
    """Retourne les bougies de tous les timeframes."""
    return _build_candles_snapshot()


# ── Scanner multi-actifs ──────────────────────────────────────────────────────
SCAN_TTL = 60.0
SCAN_GRANULARITY = 300   # M5
SCAN_COUNT = 80
_scan_cache: tuple[float, dict] | None = None
_scan_lock = asyncio.Lock()


def _score_asset(closes: list[float], highs: list[float], lows: list[float]) -> dict:
    """Indicateurs rapides + score directionnel (-100 … +100) pour le scanner."""
    from app.analysis.indicators import atr, ema, rsi

    e20, e50 = ema(closes, 20), ema(closes, 50)
    r = rsi(closes, 14)
    a = atr(highs, lows, closes, 14)
    price = closes[-1]

    trend = 0
    trend_pts = 0.0
    if e20 is not None and e50 is not None and e50:
        diff = (e20 - e50) / e50 * 100
        trend = 1 if diff > 0.02 else -1 if diff < -0.02 else 0
        # Force de tendance continue, normalisée par la volatilité (ATR %)
        atr_pct = (a / price * 100) if a and price else 0.1
        trend_pts = max(-1.0, min(1.0, diff / max(atr_pct, 0.01))) * 50
    # momentum : position du prix par rapport à l'EMA20
    mom = 0 if e20 is None else (1 if price > e20 else -1)
    # RSI : favorise la direction sans être en excès
    rsi_pts = 0
    if r is not None:
        if 50 < r < 70:
            rsi_pts = 1
        elif 30 < r < 50:
            rsi_pts = -1
    score = round(trend_pts + mom * 25 + rsi_pts * 25)

    window = closes[-12:]  # 1 heure en M5
    change_1h = (price - window[0]) / window[0] * 100 if window and window[0] else 0.0
    change_all = (price - closes[0]) / closes[0] * 100 if closes[0] else 0.0

    return {
        "price": price,
        "change_1h": round(change_1h, 3),
        "change_window": round(change_all, 3),
        "rsi": round(r, 1) if r is not None else None,
        "atr_pct": round(a / price * 100, 3) if a and price else None,
        "trend": "up" if trend > 0 else "down" if trend < 0 else "neutral",
        "score": score,
        # Direction : score marqué ET tendance de fond dans le même sens
        "direction": "BUY" if score >= 60 and trend_pts > 0 else "SELL" if score <= -60 and trend_pts < 0 else "NEUTRAL",
        "spark": [round(c, 4) for c in closes[-40:]],
    }


async def _fetch_scan() -> dict:
    import json
    import websockets
    from app.assets import ASSETS
    from app.config import settings

    symbols = list(ASSETS.keys())
    results: dict = {}
    url = f"{settings.deriv_ws_url}?app_id={settings.deriv_app_id}"
    try:
        async with websockets.connect(url, ping_interval=None, open_timeout=8, max_size=2**22) as ws:
            for i, sym in enumerate(symbols, start=1):
                await ws.send(json.dumps({
                    "ticks_history": sym, "style": "candles", "granularity": SCAN_GRANULARITY,
                    "count": SCAN_COUNT, "end": "latest", "req_id": i,
                }))
            deadline = asyncio.get_event_loop().time() + 10.0
            while len(results) < len(symbols):
                remaining = deadline - asyncio.get_event_loop().time()
                if remaining <= 0:
                    break
                try:
                    msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=remaining))
                except asyncio.TimeoutError:
                    break
                if msg.get("msg_type") != "candles":
                    continue
                sym = msg.get("echo_req", {}).get("ticks_history")
                candles = msg.get("candles") or []
                if not sym or len(candles) < 30:
                    continue
                closes = [float(c["close"]) for c in candles]
                highs = [float(c["high"]) for c in candles]
                lows = [float(c["low"]) for c in candles]
                a = ASSETS.get(sym)
                results[sym] = {
                    "symbol": sym,
                    "label": a.label if a else sym,
                    "family": a.family if a else "",
                    **_score_asset(closes, highs, lows),
                }
    except Exception as e:
        logger.warning(f"Erreur scan : {e}")
    return {"generated_at": time.time(), "granularity": SCAN_GRANULARITY, "assets": list(results.values())}


@router.get("/scan")
async def scan_assets(force: bool = False):
    """
    Scanner : tendance / RSI / ATR / score sur les bougies M5 de tous les actifs.
    Résultat mis en cache SCAN_TTL secondes (une seule connexion Deriv par scan).
    """
    global _scan_cache
    # force=true ne peut pas relancer un scan plus d'une fois toutes les 10 s
    ttl = 10.0 if force else SCAN_TTL
    if _scan_cache and time.monotonic() - _scan_cache[0] < ttl:
        return _scan_cache[1]
    async with _scan_lock:
        if _scan_cache and time.monotonic() - _scan_cache[0] < ttl:
            return _scan_cache[1]
        data = await _fetch_scan()
        if data["assets"]:
            _scan_cache = (time.monotonic(), data)
        return data
