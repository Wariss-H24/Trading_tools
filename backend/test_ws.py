"""
Test de connexion Deriv — à lancer depuis backend/ avec le venv activé :
    python test_ws.py
Teste l'URL publique avec et sans ?app_id=1089, puis l'ancienne URL.
Copie-moi toute la sortie.
"""
import asyncio
import json

import websockets

NOUVELLE = "wss://api.derivws.com/trading/v1/options/ws/public"
ANCIENNE = "wss://ws.binaryws.com/websockets/v3"

REQUETES = [
    ("time", {"time": 1}),
    ("ticks (sans subscribe)", {"ticks": "R_50"}),
    ("ticks (avec subscribe)", {"ticks": "R_50", "subscribe": 1}),
    ("ticks_history bougies M15", {"ticks_history": "R_50", "style": "candles",
                                    "granularity": 900, "count": 5, "end": "latest"}),
    ("ticks_history ticks", {"ticks_history": "R_50", "style": "ticks",
                              "count": 5, "end": "latest"}),
    ("active_symbols", {"active_symbols": "brief"}),
]


async def sonde(url: str) -> None:
    print(f"\n=== {url}")
    try:
        async with websockets.connect(url, open_timeout=10) as ws:
            print("  connexion : OK")
            for i, (nom, req) in enumerate(REQUETES, start=1):
                await ws.send(json.dumps({**req, "req_id": i}))
                try:
                    while True:
                        rep = json.loads(await asyncio.wait_for(ws.recv(), 10))
                        if rep.get("req_id") == i:
                            break
                except asyncio.TimeoutError:
                    print(f"  {nom:<28} -> PAS DE RÉPONSE (10 s)")
                    continue
                if "error" in rep:
                    e = rep["error"]
                    print(f"  {nom:<28} -> ERREUR {e.get('code')}: {e.get('message')}")
                else:
                    print(f"  {nom:<28} -> OK ({rep.get('msg_type')})")
            await ws.send(json.dumps({"forget_all": "ticks"}))
    except Exception as e:
        print(f"  connexion : ÉCHEC -> {type(e).__name__}: {e}")


async def main() -> None:
    await sonde(NOUVELLE)
    await sonde(NOUVELLE + "?app_id=1089")
    await sonde(ANCIENNE + "?app_id=1089")


asyncio.run(main())
