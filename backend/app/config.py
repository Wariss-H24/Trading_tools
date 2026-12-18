from pydantic_settings import BaseSettings
from typing import List


class Settings(BaseSettings):
    deriv_app_id: str = "1089"
    deriv_api_token: str = ""
    deriv_ws_url: str = "wss://api.derivws.com/trading/v1/options/ws/public"
    # Compte (nouvelle API) : App ID d'une application enregistrée sur developers.deriv.com.
    # Vide → DERIV_APP_ID est utilisé (1089 ne fonctionne pas pour le compte).
    deriv_account_app_id: str = ""
    deriv_account_type: str = "demo"      # compte utilisé : "demo" ou "real"
    deriv_account_id: str = ""            # optionnel : forcer un compte précis (ex. DOT…)
    allowed_origins: List[str] = ["http://localhost:5173", "http://localhost:3000"]
    # Vide par défaut. Un motif large (*.vercel.app) autoriserait les sites de tout le monde.
    allowed_origin_regex: str = ""
    # Clé exigée sur les routes sensibles (voir app/security.py). Vide → accès local seulement.
    app_access_key: str = ""

    model_config = {"env_file": ".env"}

    @property
    def account_app_id(self) -> str:
        return self.deriv_account_app_id or self.deriv_app_id


settings = Settings()
