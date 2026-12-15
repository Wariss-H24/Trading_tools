from pydantic_settings import BaseSettings
from typing import List


class Settings(BaseSettings):
    deriv_app_id: str = "1089"
    deriv_api_token: str = ""
    deriv_ws_url: str = "wss://api.derivws.com/trading/v1/options/ws/public"
    allowed_origins: List[str] = ["http://localhost:5173", "http://localhost:3000"]
    allowed_origin_regex: str = r"https://.*\.vercel\.app"

    model_config = {"env_file": ".env"}

    def set_token(self, token: str):
        """Met à jour le token en mémoire (sans persister dans .env)."""
        object.__setattr__(self, "deriv_api_token", token)


settings = Settings()
