import os
from functools import lru_cache

from dotenv import load_dotenv

# Local development origins plus the deployed frontend. Override with CORS_ORIGINS
# (a comma-separated list that REPLACES these defaults, so include every origin you need).
# Vite serves on 5173 and moves to 5174 when 5173 is busy; 4173 is `vite preview`.
DEFAULT_CORS_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "https://biponi-phi.vercel.app",
)


def _split_csv(value: str | None) -> list[str]:
    if not value:
        return []
    return [item.strip().rstrip("/") for item in value.split(",") if item.strip()]


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None or not value.strip():
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


class Config:
    def __init__(self):
        load_dotenv()
        self.DATABASE_URL = os.getenv("DATABASE_URL")
        if not self.DATABASE_URL:
            raise ValueError("DATABASE_URL is not set in the environment variables.")

        # Firebase project that issues the ID tokens. Verifying a token needs only this
        # project ID and Google's public signing keys.
        self.FIREBASE_PROJECT_ID = (os.getenv("FIREBASE_PROJECT_ID") or "").strip() or None
        # Optional path to a service-account JSON file kept OUTSIDE the repository.
        # When unset, Application Default Credentials are used if available.
        self.FIREBASE_CREDENTIALS_PATH = (os.getenv("FIREBASE_CREDENTIALS_PATH") or "").strip() or None
        # Revocation checks need working credentials and add a network call per request.
        self.FIREBASE_CHECK_REVOKED = _as_bool(os.getenv("FIREBASE_CHECK_REVOKED"), default=False)

        # Listing photos (Milestone 4): Supabase Storage, used ONLY by the backend. The
        # service-role key must never reach the browser or the logs. Unset = uploads off (503).
        self.SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/") or None
        self.SUPABASE_SERVICE_ROLE_KEY = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip() or None
        self.LISTING_PHOTOS_BUCKET = (os.getenv("LISTING_PHOTOS_BUCKET") or "").strip() or "listing-photos"

        origins = _split_csv(os.getenv("CORS_ORIGINS"))
        self.CORS_ORIGINS = origins or list(DEFAULT_CORS_ORIGINS)
        if "*" in self.CORS_ORIGINS:
            raise ValueError("CORS_ORIGINS must list explicit origins; '*' is not allowed.")

    def get_database_url(self) -> str:
        return self.DATABASE_URL

    @property
    def photo_storage_configured(self) -> bool:
        return bool(self.SUPABASE_URL and self.SUPABASE_SERVICE_ROLE_KEY)

    def __repr__(self) -> str:  # never print secrets
        return f"Config(photo_storage_configured={self.photo_storage_configured})"


@lru_cache
def get_config() -> Config:
    """Process-wide configuration, read once from the environment."""
    return Config()
