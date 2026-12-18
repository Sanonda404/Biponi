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


def _int_env(name: str, default: int, low: int, high: int) -> int:
    raw = _env(name)
    if raw is None:
        return default
    try:
        number = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be a whole number.") from None
    if not low <= number <= high:
        raise ValueError(f"{name} must be between {low} and {high}.")
    return number


# Vercel Functions refuse request bodies over 4.5 MB before the app sees them (the browser then
# gets a bare 413 with no CORS headers, shown as a network error). On a serverless host every
# per-file upload limit is kept at 4 MB so the server's own, translated message is what people see.
SERVERLESS_UPLOAD_MB = 4


class MediaLimits:
    """Upload limits (environment-configurable, with sensible defaults for free-tier hosting).

    Photos stay within 5 MB after metadata removal, like listing photos (migration 003).
    50 MB is Supabase Storage's default largest file on the free plan."""

    def __init__(self, *, image_mb: int, video_mb: int, audio_mb: int, photos_per_post: int,
                 videos_per_post: int, video_seconds: int, voice_seconds: int):
        self.image_bytes = image_mb * 1024 * 1024
        self.video_bytes = video_mb * 1024 * 1024
        self.audio_bytes = audio_mb * 1024 * 1024
        self.photos_per_post = photos_per_post
        self.videos_per_post = videos_per_post
        self.video_seconds = video_seconds
        self.voice_seconds = voice_seconds

    @classmethod
    def from_env(cls, cap_mb: int | None = None) -> "MediaLimits":
        def capped(value: int) -> int:
            return min(value, cap_mb) if cap_mb else value

        return cls(
            image_mb=capped(_int_env("MEDIA_MAX_IMAGE_MB", 5, 1, 5)),
            video_mb=capped(_int_env("MEDIA_MAX_VIDEO_MB", 50, 1, 500)),
            audio_mb=capped(_int_env("MEDIA_MAX_AUDIO_MB", 10, 1, 50)),
            photos_per_post=_int_env("MEDIA_MAX_PHOTOS_PER_POST", 6, 0, 20),
            videos_per_post=_int_env("MEDIA_MAX_VIDEOS_PER_POST", 2, 0, 10),
            video_seconds=_int_env("MEDIA_MAX_VIDEO_SECONDS", 180, 5, 3600),
            voice_seconds=_int_env("MEDIA_MAX_VOICE_SECONDS", 300, 5, 3600),
        )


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

        # Photos, videos and voice messages (migration 013). Files go to object storage, never
        # to PostgreSQL:
        #   MEDIA_STORAGE=supabase  a PRIVATE Supabase Storage bucket (MEDIA_BUCKET, created by
        #                           an operator; this app never creates buckets), written and
        #                           read with the service-role key above;
        #   MEDIA_STORAGE=local     a folder on this server (MEDIA_LOCAL_DIR), for development:
        #                           most hosts lose local files on redeploy;
        #   MEDIA_STORAGE=off       uploads answer 503.
        # Unset: supabase when MEDIA_BUCKET and the Supabase settings are present, else local.
        # Files are served only through the API, with links signed by MEDIA_URL_SECRET that
        # expire (unset: a key derived from the service-role key, or a random key per process).
        #
        # Serverless hosts (Vercel, where the API is deployed, and AWS Lambda) have a read-only
        # disk apart from a /tmp that belongs to one short-lived instance: a file "saved" there is
        # gone or unreachable on the next request. There, "local" is never used: without a bucket
        # uploads are off, with a message that says why (see media_unavailable_reason), instead of
        # failing on every attempt with "The file could not be saved".
        self.SERVERLESS = bool(os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"))
        storage = (_env("MEDIA_STORAGE") or "").lower()
        self.MEDIA_BUCKET = _env("MEDIA_BUCKET")
        if not storage:
            if self.MEDIA_BUCKET and self.photo_storage_configured:
                storage = "supabase"
            else:
                storage = "off" if self.SERVERLESS else "local"
        if storage not in {"supabase", "local", "off"}:
            raise ValueError("MEDIA_STORAGE must be 'supabase', 'local' or 'off'.")
        if storage == "local" and self.SERVERLESS:
            storage = "off"
        self.MEDIA_STORAGE = storage
        self.MEDIA_LOCAL_DIR = _env("MEDIA_LOCAL_DIR") or str(Path(__file__).resolve().parents[2] / "media_store")
        self._media_url_secret = _env("MEDIA_URL_SECRET")
        self.MEDIA_LIMITS = MediaLimits.from_env(SERVERLESS_UPLOAD_MB if self.SERVERLESS else None)

        origins = _split_csv(os.getenv("CORS_ORIGINS"))
        self.CORS_ORIGINS = origins or list(DEFAULT_CORS_ORIGINS)
        if "*" in self.CORS_ORIGINS:
            raise ValueError("CORS_ORIGINS must list explicit origins; '*' is not allowed.")

        # Payments (migration 009). Merchant credentials live ONLY in the backend environment;
        # they are never returned by an endpoint, logged, or sent to the browser.
        # BKASH_ENVIRONMENT (sandbox | production; BKASH_MODE is the older name for the same
        # setting) chooses the bKash environment, and choosing one turns bKash on unless
        # BKASH_ENABLED=false says otherwise. bKash is still offered only when every credential is
        # set AND bKash actually grants an access token (BkashProvider.ready). Production
        # additionally needs an explicit BKASH_BASE_URL and BKASH_ALLOW_PRODUCTION=true.
        environment = (_env("BKASH_ENVIRONMENT") or "").lower()
        legacy_mode = (_env("BKASH_MODE") or "").lower()
        if environment and legacy_mode and environment != legacy_mode:
            raise ValueError("BKASH_ENVIRONMENT and BKASH_MODE disagree: set only BKASH_ENVIRONMENT.")
        self.BKASH_MODE = environment or legacy_mode or "sandbox"
        if self.BKASH_MODE not in {"sandbox", "production"}:
            raise ValueError("BKASH_ENVIRONMENT must be 'sandbox' or 'production'.")
        self.BKASH_ENABLED = _as_bool(os.getenv("BKASH_ENABLED"), default=bool(environment or legacy_mode))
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
        # "raw" sends the access token as bKash's own samples do; "bearer" prefixes "Bearer ".
        # The documentation shows both; the client also switches by itself if bKash refuses one.
        self.BKASH_AUTH_SCHEME = (_env("BKASH_AUTH_SCHEME") or "raw").lower()
        if self.BKASH_AUTH_SCHEME not in {"raw", "bearer"}:
            raise ValueError("BKASH_AUTH_SCHEME must be 'raw' or 'bearer'.")
        # Optional, for local development: keep the access token in this file between restarts
        # (bKash blocks an app for an hour after more than two token requests in an hour, and a
        # reloading dev server would otherwise ask again on every restart). Git-ignored.
        self.BKASH_TOKEN_CACHE_FILE = _env("BKASH_TOKEN_CACHE_FILE")
        # Where bKash sends the buyer back: the frontend's /payments/bkash/return page.
        # In the sandbox it defaults to the first frontend origin (the local dev server).
        self.PAYMENT_RETURN_BASE_URL = (_env("PAYMENT_RETURN_BASE_URL") or "").rstrip("/") or None
        if self.PAYMENT_RETURN_BASE_URL and not self.PAYMENT_RETURN_BASE_URL.startswith(("https://", "http://localhost", "http://127.0.0.1")):
            raise ValueError("PAYMENT_RETURN_BASE_URL must be https (or a localhost address for development).")
        if self.PAYMENT_RETURN_BASE_URL is None and self.BKASH_MODE == "sandbox":
            self.PAYMENT_RETURN_BASE_URL = next(
                (o for o in self.CORS_ORIGINS if o.startswith(("https://", "http://localhost", "http://127.0.0.1"))), None)
        
        self.OPEN_SOURCE_ROUTER_KEY = _env("OPEN_SOURCE_ROUTER_KEY")
        if not self.OPEN_SOURCE_ROUTER_KEY:
            raise ValueError("open source router key not found")

    def get_database_url(self) -> str:
        return self.DATABASE_URL

    @property
    def photo_storage_configured(self) -> bool:
        return bool(self.SUPABASE_URL and self.SUPABASE_SERVICE_ROLE_KEY)

    @property
    def media_url_secret(self) -> str | None:
        """Signs media links. Backend use only: never returned or logged."""
        return self._media_url_secret

    @property
    def media_unavailable_reason(self) -> str | None:
        """Why photo, video, voice and document uploads are off (for the logs), or None."""
        if self.MEDIA_STORAGE == "off":
            if self.SERVERLESS and not self.MEDIA_BUCKET:
                return ("this server runs on a serverless host that cannot keep files; set MEDIA_BUCKET "
                        "(a private Supabase Storage bucket) with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
            return "MEDIA_STORAGE is off"
        if self.MEDIA_STORAGE == "supabase" and not (self.MEDIA_BUCKET and self.photo_storage_configured):
            return "MEDIA_STORAGE=supabase needs MEDIA_BUCKET, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
        return None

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
                f"media_storage={self.MEDIA_STORAGE!r}, "
                f"bkash_configured={self.bkash_configured}, bkash_mode={self.BKASH_MODE!r})")


@lru_cache
def get_config() -> Config:
    """Process-wide configuration, read once from the environment."""
    return Config()
