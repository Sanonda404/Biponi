"""Firebase Admin SDK initialisation.

The app is created once per process and reused. Credentials are never stored in the
repository. In order of preference:

1. FIREBASE_CREDENTIALS_JSON: service-account JSON provided via environment (e.g. Vercel).
2. FIREBASE_CREDENTIALS_PATH: a service-account file kept outside the repo (local).
3. Application Default Credentials, when the environment provides them.
4. None of the above: a verification-only credential. Checking an ID token's signature
   needs only the project ID and Google's PUBLIC signing keys, so sign-in still works;
   Admin APIs (and FIREBASE_CHECK_REVOKED) need options 1, 2, or 3.

firebase-admin resolves Application Default Credentials eagerly, even for token
verification, so option 4 cannot simply pass "no credential".
"""

import logging
import threading
from pathlib import Path
from typing import Any

import firebase_admin
import google.auth
from firebase_admin import credentials
from google.auth import exceptions as google_auth_exceptions
from google.auth.credentials import AnonymousCredentials

from src.core.config import get_config

logger = logging.getLogger(__name__)

_init_lock = threading.Lock()


class FirebaseConfigurationError(RuntimeError):
    """Firebase Admin cannot be initialised with the current configuration."""


class VerificationOnlyCredential(credentials.Base):
    """No secret at all: lets the SDK fetch Google's public token-signing keys.

    Enough for auth.verify_id_token(); calls that need a Google identity (Admin APIs,
    revocation checks) fail and are reported as a temporary outage (503).
    """

    def get_credential(self):
        return AnonymousCredentials()


def _existing_app() -> firebase_admin.App | None:
    try:
        return firebase_admin.get_app()
    except ValueError:
        return None


def _application_default_available() -> bool:
    try:
        google.auth.default()
    except google_auth_exceptions.DefaultCredentialsError:
        return False
    return True


def _load_credential(
    credentials_dict: dict[str, Any] | None,
    path_value: str | None,
) -> credentials.Base | None:
    if credentials_dict:
        try:
            return credentials.Certificate(credentials_dict)
        except (ValueError, TypeError):
            # Do not chain the original exception: it may quote parts of the credential.
            raise FirebaseConfigurationError(
                "The Firebase service-account JSON could not be loaded."
            ) from None

    if path_value:
        path = Path(path_value).expanduser()
        if not path.is_file():
            raise FirebaseConfigurationError(
                "FIREBASE_CREDENTIALS_PATH does not point to a readable file."
            )
        try:
            return credentials.Certificate(str(path))
        except (ValueError, OSError):
            # Do not chain the original exception: it may quote parts of the key file.
            raise FirebaseConfigurationError(
                "The Firebase service-account file could not be loaded."
            ) from None

    if _application_default_available():
        return None  # the SDK uses Application Default Credentials
    return VerificationOnlyCredential()


def get_firebase_app() -> firebase_admin.App:
    """Return the shared Firebase Admin app, initialising it on first use."""
    app = _existing_app()
    if app is not None:
        return app

    with _init_lock:
        app = _existing_app()
        if app is not None:
            return app

        config = get_config()
        if not config.FIREBASE_PROJECT_ID:
            raise FirebaseConfigurationError("FIREBASE_PROJECT_ID is not set.")

        creds_dict = getattr(config, "firebase_credentials_dict", None)
        credential = _load_credential(creds_dict, config.FIREBASE_CREDENTIALS_PATH)
        try:
            app = firebase_admin.initialize_app(
                credential, {"projectId": config.FIREBASE_PROJECT_ID}
            )
        except ValueError as exc:
            # Raised when another thread or module initialised the default app first.
            app = _existing_app()
            if app is None:
                raise FirebaseConfigurationError(
                    "Firebase Admin could not be initialised."
                ) from exc

        if credential is None:
            mode = "application-default"
        elif isinstance(credential, VerificationOnlyCredential):
            mode = "verification-only"
        else:
            mode = "service-account"
        logger.info(
            "Firebase Admin initialised for project %s (%s credentials).",
            config.FIREBASE_PROJECT_ID,
            mode,
        )
        if mode == "verification-only" and config.FIREBASE_CHECK_REVOKED:
            logger.warning(
                "FIREBASE_CHECK_REVOKED is on but no credentials are configured; "
                "authenticated requests will fail with 503 until credentials are provided."
            )
        return app