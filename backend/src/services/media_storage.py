"""Object storage for photos, videos and voice messages (migration 013), and signed links.

Two backends, chosen by MEDIA_STORAGE (src/core/config.py):

  supabase  a PRIVATE Supabase Storage bucket (MEDIA_BUCKET). Unlike the public listing-photo
            bucket, nothing in it can be read without the service-role key, so chat files are
            never reachable by URL guessing. The bucket must be created by an operator, private,
            with no storage policies; this code never creates or reconfigures buckets.
  local     files under MEDIA_LOCAL_DIR on this server (development and demos).

Every file is served by GET /api/media/{asset_id}/{variant}, which needs a link signed with
HMAC-SHA256 (asset, variant, expiry). The API hands out signed links only to people allowed to
see the post or conversation, at the moment they ask for it; a link works for SIGNED_URL_SECONDS
and cannot be changed to point at another file. Links are used because <img>, <video> and
<audio> cannot send the Firebase token, and they let the browser stream videos with Range
requests instead of downloading them whole.

Storage keys are server-made: media/{yyyy}/{mm}/{random uuid}.{ext}. A key is checked against
KEY_PATTERN before any use, so no path can leave the storage root.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Protocol
from urllib.parse import quote

import httpx

from src.core.config import get_config

logger = logging.getLogger(__name__)

KEY_PATTERN = re.compile(r"^media/\d{4}/\d{2}/[0-9a-f]{32}(-poster)?\.(jpg|png|webp|mp4|mov|webm|ogg|m4a|mp3)$")
# Migration 017: verification documents (certificates, farm photos), in the same private store
# under their own prefix. Served only by /api/verification/documents (signed, see below).
DOCUMENT_KEY_PATTERN = re.compile(r"^verification/\d{4}/\d{2}/[0-9a-f]{32}\.(jpg|png|webp|pdf)$")
DOCUMENT_VARIANT = "verification-document"
SIGNED_URL_SECONDS = 2 * 60 * 60
VARIANTS = ("file", "poster")
TIMEOUT = httpx.Timeout(60.0, connect=5.0)
CHUNK = 256 * 1024


class MediaStorageError(RuntimeError):
    """Storage did not do what was asked. The message never contains a key or secret."""


def new_key(extension: str, *, poster_of: str | None = None) -> str:
    """A fresh storage key (or the poster key that goes with a video key)."""
    if poster_of is not None:
        return poster_of.rsplit(".", 1)[0] + "-poster." + extension
    now = datetime.now(timezone.utc)
    return f"media/{now:%Y}/{now:%m}/{uuid.uuid4().hex}.{extension}"


def new_document_key(extension: str) -> str:
    """A fresh storage key for a verification document."""
    now = datetime.now(timezone.utc)
    return f"verification/{now:%Y}/{now:%m}/{uuid.uuid4().hex}.{extension}"


def safe_key(key: str) -> str:
    if not (KEY_PATTERN.match(key) or DOCUMENT_KEY_PATTERN.match(key)):
        raise MediaStorageError("Invalid storage key.")
    return key


class Download(Protocol):
    status: int
    headers: dict[str, str]

    def chunks(self) -> Iterator[bytes]: ...


class MediaStorage(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> None: ...

    def delete(self, keys: list[str]) -> None: ...

    def local_path(self, key: str) -> Path | None:
        """A file the API can stream itself (local storage), or None."""
        ...

    def open(self, key: str, range_header: str | None) -> Download:
        """Stream a stored file from remote storage, passing a Range request through."""
        ...


# ---------------------------------------------------------------------------
# local folder
# ---------------------------------------------------------------------------
def write_file(path: Path, data: bytes) -> None:
    """Write a new file in one step: never a half-written file under the real name, and
    never over an existing file. Raises OSError (FileExistsError when the name is taken)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + f".{secrets.token_hex(4)}.part")
    with open(temp, "xb") as handle:
        handle.write(data)
    try:
        if path.exists():
            raise FileExistsError(path.name)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


class LocalMediaStorage:
    def __init__(self, root: str):
        self._root = Path(root).resolve()

    def __repr__(self) -> str:
        return "LocalMediaStorage()"

    def _path(self, key: str) -> Path:
        path = (self._root / safe_key(key)).resolve()
        if self._root not in path.parents:
            raise MediaStorageError("Invalid storage key.")
        return path

    def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)
        try:
            write_file(path, data)
        except OSError as exc:
            logger.warning("Local media storage write failed: %s", type(exc).__name__)
            raise MediaStorageError("The file could not be stored.") from None

    def delete(self, keys: list[str]) -> None:
        for key in keys:
            try:
                self._path(key).unlink(missing_ok=True)
            except OSError as exc:
                logger.warning("Local media storage delete failed: %s", type(exc).__name__)

    def local_path(self, key: str) -> Path | None:
        path = self._path(key)
        return path if path.is_file() else None

    def open(self, key: str, range_header: str | None) -> Download:
        raise MediaStorageError("Local files are streamed directly.")


# ---------------------------------------------------------------------------
# private Supabase Storage bucket
# ---------------------------------------------------------------------------
class _RemoteDownload:
    def __init__(self, response: httpx.Response):
        self._response = response
        self.status = response.status_code
        self.headers = {name: response.headers[name] for name in
                        ("content-length", "content-range", "accept-ranges") if name in response.headers}

    def chunks(self) -> Iterator[bytes]:
        try:
            yield from self._response.iter_bytes(CHUNK)
        finally:
            self._response.close()


class SupabaseMediaStorage:
    def __init__(self, base_url: str, service_key: str, bucket: str, *, client: httpx.Client | None = None):
        if not base_url.startswith("https://") and not base_url.startswith("http://127.0.0.1"):
            raise ValueError("SUPABASE_URL must be an https:// URL.")
        if not re.match(r"^[a-z0-9][a-z0-9_-]{1,62}$", bucket):
            raise ValueError("MEDIA_BUCKET is not a valid bucket name.")
        self._base = base_url.rstrip("/")
        self._bucket = bucket
        self._headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}
        self._client = client or httpx.Client(timeout=TIMEOUT)

    def __repr__(self) -> str:  # never print the key
        return f"SupabaseMediaStorage(bucket={self._bucket!r})"

    def _url(self, key: str) -> str:
        return f"{self._base}/storage/v1/object/{self._bucket}/{quote(safe_key(key))}"

    def put(self, key: str, data: bytes, content_type: str) -> None:
        try:
            response = self._client.post(self._url(key), content=data, headers={
                **self._headers, "Content-Type": content_type, "x-upsert": "false",
                "cache-control": "private, max-age=31536000"})
        except httpx.HTTPError as exc:
            logger.warning("Media storage upload failed: %s", type(exc).__name__)
            raise MediaStorageError("Media storage could not be reached.") from None
        if response.status_code >= 300:
            # Supabase says why (e.g. "Bucket not found", a size or MIME-type limit on the bucket,
            # a wrong key): log that short reason, never the key or the request.
            logger.warning("Media storage upload failed with HTTP %s: %s", response.status_code,
                           _storage_reason(response))
            raise MediaStorageError("The file could not be stored.")

    def delete(self, keys: list[str]) -> None:
        if not keys:
            return
        try:
            response = self._client.request("DELETE", f"{self._base}/storage/v1/object/{self._bucket}",
                                             json={"prefixes": [safe_key(k) for k in keys]}, headers=self._headers)
        except httpx.HTTPError as exc:
            logger.warning("Media storage delete failed: %s", type(exc).__name__)
            return
        if response.status_code >= 300:
            logger.warning("Media storage delete failed with HTTP %s", response.status_code)

    def local_path(self, key: str) -> Path | None:
        return None

    def open(self, key: str, range_header: str | None) -> Download:
        headers = dict(self._headers)
        if range_header and re.fullmatch(r"bytes=\d*-\d*", range_header.strip()):
            headers["Range"] = range_header.strip()
        try:
            request = self._client.build_request(
                "GET", f"{self._base}/storage/v1/object/authenticated/{self._bucket}/{quote(safe_key(key))}",
                headers=headers)
            response = self._client.send(request, stream=True)
        except httpx.HTTPError as exc:
            logger.warning("Media storage read failed: %s", type(exc).__name__)
            raise MediaStorageError("Media storage could not be reached.") from None
        if response.status_code not in (200, 206):
            response.close()
            logger.warning("Media storage read failed with HTTP %s", response.status_code)
            raise MediaStorageError("The file could not be read.")
        return _RemoteDownload(response)


def _storage_reason(response: httpx.Response) -> str:
    """Supabase Storage's own short error text ("Bucket not found", ...), without secrets."""
    try:
        body = response.json()
    except ValueError:
        return "no details"
    if not isinstance(body, dict):
        return "no details"
    parts = [str(body.get(name)) for name in ("error", "message", "statusCode") if body.get(name)]
    return re.sub(r"\s+", " ", " / ".join(parts))[:200] or "no details"


_storage: MediaStorage | None = None
_reported_off = False


def get_media_storage() -> MediaStorage | None:
    """FastAPI dependency: the configured storage, or None (uploads answer 503)."""
    global _storage, _reported_off
    if _storage is None:
        config = get_config()
        if config.MEDIA_STORAGE == "off":
            if not _reported_off and config.media_unavailable_reason:
                _reported_off = True
                logger.warning("Media uploads are off: %s.", config.media_unavailable_reason)
            return None
        if config.MEDIA_STORAGE == "supabase":
            if not (config.MEDIA_BUCKET and config.photo_storage_configured):
                logger.warning("MEDIA_STORAGE=supabase needs MEDIA_BUCKET, SUPABASE_URL and the service key.")
                return None
            _storage = SupabaseMediaStorage(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, config.MEDIA_BUCKET)
        else:
            _storage = LocalMediaStorage(config.MEDIA_LOCAL_DIR)
    return _storage


# ---------------------------------------------------------------------------
# signed links
# ---------------------------------------------------------------------------
_process_secret = secrets.token_bytes(32)


def _secret() -> bytes:
    config = get_config()
    if config.media_url_secret:
        return config.media_url_secret.encode()
    if config.SUPABASE_SERVICE_ROLE_KEY:
        # No MEDIA_URL_SECRET: derive a link key from the service-role key (a server-only secret),
        # so every instance of a serverless deployment signs and checks links the same way and
        # links keep working after a restart. HMAC with a fixed label: the service key itself can
        # never be recovered from a signature.
        return hmac.new(config.SUPABASE_SERVICE_ROLE_KEY.encode(), b"biponi-media-links-v1", hashlib.sha256).digest()
    return _process_secret


def _signature(asset_id: str, variant: str, expires: int, download: bool) -> str:
    message = f"{asset_id}:{variant}:{expires}:{int(download)}".encode()
    return hmac.new(_secret(), message, hashlib.sha256).hexdigest()[:40]


def signed_path(asset_id: uuid.UUID | str, variant: str = "file", *, download: bool = False,
                now: float | None = None) -> str:
    """The API path (no host) that serves this file for SIGNED_URL_SECONDS.

    The expiry is rounded up to the next 10 minutes so a list fetched twice gives the same
    links and the browser can reuse what it already downloaded."""
    issued = int(now if now is not None else time.time())
    expires = ((issued + SIGNED_URL_SECONDS) // 600 + 1) * 600
    sig = _signature(str(asset_id), variant, expires, download)
    suffix = "&download=1" if download else ""
    return f"/api/media/{asset_id}/{variant}?exp={expires}&sig={sig}{suffix}"


def signed_document_path(document_id: uuid.UUID | str, *, download: bool = False, now: float | None = None) -> str:
    """The API path that serves one verification document for SIGNED_URL_SECONDS. Signed with
    its own variant, so a document link can never open media and a media link never a document."""
    issued = int(now if now is not None else time.time())
    expires = ((issued + SIGNED_URL_SECONDS) // 600 + 1) * 600
    sig = _signature(str(document_id), DOCUMENT_VARIANT, expires, download)
    suffix = "&download=1" if download else ""
    return f"/api/verification/documents/{document_id}?exp={expires}&sig={sig}{suffix}"


def verify_document(document_id: uuid.UUID | str, expires: int, sig: str, download: bool,
                    *, now: float | None = None) -> bool:
    current = int(now if now is not None else time.time())
    if expires < current or expires > current + SIGNED_URL_SECONDS + 1200:
        return False
    return hmac.compare_digest(_signature(str(document_id), DOCUMENT_VARIANT, expires, download), sig)


def verify(asset_id: uuid.UUID | str, variant: str, expires: int, sig: str, download: bool,
           *, now: float | None = None) -> bool:
    if variant not in VARIANTS:
        return False
    current = int(now if now is not None else time.time())
    if expires < current or expires > current + SIGNED_URL_SECONDS + 1200:
        return False
    return hmac.compare_digest(_signature(str(asset_id), variant, expires, download), sig)
