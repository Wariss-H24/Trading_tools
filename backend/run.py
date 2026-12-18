"""
Script de démarrage du serveur de développement.
Usage : python run.py

Écoute sur cette machine uniquement. Pour tester depuis un téléphone du même réseau :
HOST=0.0.0.0 python run.py (avec APP_ACCESS_KEY défini dans .env).
"""
import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host=os.getenv("HOST", "127.0.0.1"),
        port=8000,
        reload=True,
        log_level="info",
    )
