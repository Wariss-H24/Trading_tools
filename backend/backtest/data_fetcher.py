"""
Récupère les bougies M1 historiques depuis l'API Deriv (WebSocket).
Pagine par blocs de 5000 bougies, reconstruit M5/M15/M30/H1 par agrégation.
Cache JSON local dans backend/data/cache/ pour éviter de re-fetcher.
"""

import asyncio
import json
import logging
import time
from pathlib import Path
from typing import Optional

import websockets

logger = logging.getLogger(__name__)

CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Même point d'accès que le backend live (l'ancien ws.binaryws.com refuse désormais)
from app.config import settings as _settings
DERIV_WS = _settings.deriv_ws_url
APP_ID   = _settings.deriv_app_id

# Granularités à reconstruire depuis M1
RESAMPLE_GRANULARITIES = {
    300:  "5min",
    900:  "15min",
    1800: "30min",
    3600: "1h",
}


# ─────────────────────────────────────────────
# Fetch WebSocket
# ─────────────────────────────────────────────

async def _fetch_candles_page(
    symbol: str,
    start: int,
    end: int,
    count: int = 5000,
) -> list[dict]:
    """Récupère une page de bougies M1 entre start et end (epoch)."""
    url = f"{DERIV_WS}?app_id={APP_ID}"
    payload = {
        "ticks_history": symbol,
        "adjust_start_time": 1,
        "count": count,
        "start": start,
        "end": end,
        "granularity": 60,
        "style": "candles",
    }
    try:
        async with websockets.connect(url, ping_interval=20, ping_timeout=10) as ws:
            await ws.send(json.dumps(payload))
            # Attendre la réponse candles (ignorer les autres messages)
            for _ in range(10):
                raw = await asyncio.wait_for(ws.recv(), timeout=30)
                msg = json.loads(raw)
                if msg.get("msg_type") == "candles":
                    return msg.get("candles", [])
                if "error" in msg:
                    logger.error(f"[FETCH] Erreur Deriv : {msg['error']}")
                    return []
    except Exception as e:
        logger.error(f"[FETCH] Erreur WebSocket : {e}")
    return []


async def fetch_m1_candles(
    symbol: str,
    days: int = 90,
    force_refresh: bool = False,
) -> list[dict]:
    """
    Récupère les bougies M1 sur `days` jours, paginées par blocs de 5000.
    Retourne une liste de dicts {epoch, open, high, low, close}.
    Utilise le cache si disponible.
    """
    cache_file = CACHE_DIR / f"{symbol}_m1_{days}d.json"

    if not force_refresh and cache_file.exists():
        age_hours = (time.time() - cache_file.stat().st_mtime) / 3600
        if age_hours < 6:
            logger.info(f"[CACHE] Chargement {cache_file.name} ({age_hours:.1f}h)")
            with open(cache_file) as f:
                cached = json.load(f)
            if cached:
                return cached

    logger.info(f"[FETCH] Récupération {days}j de bougies M1 pour {symbol}...")

    end_ts   = int(time.time())
    start_ts = end_ts - days * 86400
    all_candles: list[dict] = []

    # Pagination : on remonte dans le temps par blocs de 5000 bougies M1
    # 5000 bougies M1 = ~3.5 jours
    current_end = end_ts
    max_pages   = (days // 3) + 2  # sécurité

    for page in range(max_pages):
        # Une page vide peut être une simple coupure : sans nouvel essai, l'historique
        # serait tronqué ET mis en cache.
        for attempt in range(4):
            candles = await _fetch_candles_page(symbol, start_ts, current_end, count=5000)
            if candles:
                break
            await asyncio.sleep(2 * (attempt + 1))
        if not candles:
            logger.warning(f"[FETCH] Page {page+1} vide — arrêt")
            break

        # Dédupliquer et convertir
        for c in candles:
            all_candles.append({
                "epoch": int(c["epoch"]),
                "open":  float(c["open"]),
                "high":  float(c["high"]),
                "low":   float(c["low"]),
                "close": float(c["close"]),
            })

        oldest_epoch = int(candles[0]["epoch"])
        logger.info(
            f"[FETCH] Page {page+1} : {len(candles)} bougies, "
            f"plus ancienne = {oldest_epoch} "
            f"(total : {len(all_candles)})"
        )

        if oldest_epoch <= start_ts:
            break

        # Prochaine page : finir juste avant la plus ancienne bougie reçue
        current_end = oldest_epoch - 60
        await asyncio.sleep(0.5)  # respecter le rate limit Deriv

    # Trier par epoch croissant, dédupliquer
    seen: set[int] = set()
    unique: list[dict] = []
    for c in sorted(all_candles, key=lambda x: x["epoch"]):
        if c["epoch"] not in seen:
            seen.add(c["epoch"])
            unique.append(c)

    # Filtrer sur la période demandée
    unique = [c for c in unique if c["epoch"] >= start_ts]

    logger.info(f"[FETCH] Total : {len(unique)} bougies M1 pour {symbol}")

    if unique:   # ne jamais mettre en cache un échec de téléchargement
        with open(cache_file, "w") as f:
            json.dump(unique, f)

    return unique


# ─────────────────────────────────────────────
# Agrégation M1 → M5/M15/M30/H1
# ─────────────────────────────────────────────

def resample(m1_candles: list[dict], granularity: int) -> list[dict]:
    """
    Agrège les bougies M1 en bougies de `granularity` secondes.
    Règle : une bougie commence à epoch aligné sur la granularité.
    """
    if not m1_candles:
        return []

    buckets: dict[int, dict] = {}
    for c in m1_candles:
        bucket_ts = (c["epoch"] // granularity) * granularity
        if bucket_ts not in buckets:
            buckets[bucket_ts] = {
                "epoch": bucket_ts,
                "open":  c["open"],
                "high":  c["high"],
                "low":   c["low"],
                "close": c["close"],
            }
        else:
            b = buckets[bucket_ts]
            b["high"]  = max(b["high"],  c["high"])
            b["low"]   = min(b["low"],   c["low"])
            b["close"] = c["close"]

    return sorted(buckets.values(), key=lambda x: x["epoch"])


def build_all_timeframes(m1_candles: list[dict]) -> dict[int, list[dict]]:
    """
    Retourne un dict {granularity: [candles]} pour toutes les granularités.
    Inclut M1 (60) et les granularités reconstruites.
    """
    result: dict[int, list[dict]] = {60: m1_candles}
    for gran in RESAMPLE_GRANULARITIES:
        result[gran] = resample(m1_candles, gran)
        logger.info(
            f"[RESAMPLE] {RESAMPLE_GRANULARITIES[gran]} : "
            f"{len(result[gran])} bougies"
        )
    return result


# ─────────────────────────────────────────────
# Point d'entrée synchrone (pour run.py)
# ─────────────────────────────────────────────

def fetch_and_build(
    symbol: str,
    days: int = 90,
    force_refresh: bool = False,
) -> dict[int, list[dict]]:
    """Wrapper synchrone : fetch M1 + reconstruction tous TF."""
    m1 = asyncio.run(fetch_m1_candles(symbol, days, force_refresh))
    if not m1:
        raise RuntimeError(f"Aucune bougie M1 récupérée pour {symbol}")
    return build_all_timeframes(m1)
