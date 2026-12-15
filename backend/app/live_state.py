"""
État live partagé entre main.py et les routers (évite les imports circulaires).
"""

from typing import Optional

# Montant de base de l'utilisateur (modifiable via /settings/amount)
base_amount: float = 100.0

# Dernière analyse sérialisée — renvoyée telle quelle aux nouveaux clients
# au lieu de relancer le moteur à chaque connexion.
last_analysis: Optional[dict] = None


def reset():
    global last_analysis
    last_analysis = None
