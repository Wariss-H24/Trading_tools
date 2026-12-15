"""
Compatibilité : `python run.py` et `uvicorn main:app` pointent ici.
L'application réelle est définie dans app/main.py (utilisée aussi par Render).
"""
from app.main import app  # noqa: F401
