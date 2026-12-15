import os
from functools import lru_cache
import json
from pathlib import Path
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


# bKash Tokenized Checkout. The sandbox URL is bKash's published one; the production URL
# must come from the merchant's own bKash onboarding documents (BKASH_BASE_URL).
BKASH_SANDBOX_BASE_URL = "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout"


def _env(name: str) -> str | None:
    return (os.getenv(name) or "").strip() or None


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
        
        self.FIREBASE_CREDENTIALS_JSON = (os.getenv("FIREBASE_CREDENTIALS_JSON") or "").strip() or None
        self.firebase_credentials_dict: dict[str, object] | None = None
        if self.FIREBASE_CREDENTIALS_JSON:
            parsed = json.loads(self.FIREBASE_CREDENTIALS_JSON)
            if isinstance(parsed.get("private_key"), str):
                parsed["private_key"] = parsed["private_key"].replace("\\n", "\n")
            self.firebase_credentials_dict = parsed
            self.FIREBASE_CREDENTIALS_PATH = None

        # Listing photos (Milestone 4): Supabase Storage, used ONLY by the backend. The
        # service-role key must never reach the browser or the logs. Unset = uploads off (503).
        self.SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/") or None
        self.SUPABASE_SERVICE_ROLE_KEY = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip() or None
        self.LISTING_PHOTOS_BUCKET = (os.getenv("LISTING_PHOTOS_BUCKET") or "").strip() or "listing-photos"

        # Payments (migration 009). Merchant credentials live ONLY in the backend environment;
        # they are never returned by an endpoint, logged, or sent to the browser.
        # bKash stays off unless BKASH_ENABLED=true AND every credential is set. Production
        # additionally needs an explicit BKASH_BASE_URL and BKASH_ALLOW_PRODUCTION=true.
        self.BKASH_ENABLED = _as_bool(os.getenv("BKASH_ENABLED"), default=False)
        self.BKASH_MODE = (_env("BKASH_MODE") or "sandbox").lower()
        if self.BKASH_MODE not in {"sandbox", "production"}:
            raise ValueError("BKASH_MODE must be 'sandbox' or 'production'.")
        self.BKASH_ALLOW_PRODUCTION = _as_bool(os.getenv("BKASH_ALLOW_PRODUCTION"), default=False)
        explicit_base = (_env("BKASH_BASE_URL") or "").rstrip("/") or None
        self.BKASH_BASE_URL = explicit_base or (BKASH_SANDBOX_BASE_URL if self.BKASH_MODE == "sandbox" else None)
        self._bkash_username = _env("BKASH_USERNAME")
        self._bkash_password = _env("BKASH_PASSWORD")
        self._bkash_app_key = _env("BKASH_APP_KEY")
        self._bkash_app_secret = _env("BKASH_APP_SECRET")
        try:
            self.BKASH_TIMEOUT_SECONDS = min(60.0, max(5.0, float(_env("BKASH_TIMEOUT_SECONDS") or 30)))
        except ValueError:
            raise ValueError("BKASH_TIMEOUT_SECONDS must be a number of seconds.") from None
        # Where bKash sends the buyer back: the frontend's /payments/bkash/return page.
        self.PAYMENT_RETURN_BASE_URL = (_env("PAYMENT_RETURN_BASE_URL") or "").rstrip("/") or None
        if self.PAYMENT_RETURN_BASE_URL and not self.PAYMENT_RETURN_BASE_URL.startswith(("https://", "http://localhost", "http://127.0.0.1")):
            raise ValueError("PAYMENT_RETURN_BASE_URL must be https (or a localhost address for development).")

        origins = _split_csv(os.getenv("CORS_ORIGINS"))
        self.CORS_ORIGINS = origins or list(DEFAULT_CORS_ORIGINS)
        if "*" in self.CORS_ORIGINS:
            raise ValueError("CORS_ORIGINS must list explicit origins; '*' is not allowed.")

    def get_database_url(self) -> str:
        return self.DATABASE_URL

    @property
    def photo_storage_configured(self) -> bool:
        return bool(self.SUPABASE_URL and self.SUPABASE_SERVICE_ROLE_KEY)

    @property
    def bkash_credentials(self) -> tuple[str, str, str, str] | None:
        """(username, password, app_key, app_secret) when all are set. Backend use only."""
        creds = (self._bkash_username, self._bkash_password, self._bkash_app_key, self._bkash_app_secret)
        return creds if all(creds) else None

    @property
    def bkash_unavailable_reason(self) -> str | None:
        """Why bKash checkout is off (for operators' logs and the admin page), or None when on.
        Never contains a credential."""
        if not self.BKASH_ENABLED:
            return "BKASH_ENABLED is not true."
        if self.bkash_credentials is None:
            return "bKash merchant credentials are not configured."
        if not self.PAYMENT_RETURN_BASE_URL:
            return "PAYMENT_RETURN_BASE_URL is not configured."
        if self.BKASH_MODE == "production":
            if not self.BKASH_ALLOW_PRODUCTION:
                return "Production bKash needs BKASH_ALLOW_PRODUCTION=true."
            if not self.BKASH_BASE_URL:
                return "Production bKash needs BKASH_BASE_URL."
        return None

    @property
    def bkash_configured(self) -> bool:
        return self.bkash_unavailable_reason is None

    def __repr__(self) -> str:  # never print secrets
        return (f"Config(photo_storage_configured={self.photo_storage_configured}, "
                f"bkash_configured={self.bkash_configured}, bkash_mode={self.BKASH_MODE!r})")


@lru_cache
def get_config() -> Config:
    """Process-wide configuration, read once from the environment."""
    return Config()
