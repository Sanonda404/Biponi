"""Storage for listing (and review) photos, used only by the backend.

Two backends:
  Supabase Storage  when SUPABASE_URL and the service-role key are set (as deployed);
  a local folder    otherwise, while MEDIA_STORAGE is "local" (development and demos): the
                    same folder as local videos and voice messages (MEDIA_LOCAL_DIR), under
                    listing-photos/, served publicly by GET /api/listing-photos/... (photos
                    are public in the Supabase bucket too). Most hosts lose local files on
                    redeploy, so a deployment uses Supabase.

Supabase Storage:

The bucket is PUBLIC for reading (photos are shown to every buyer, and a public URL needs
no signing), and has NO storage policies for the anon or authenticated roles, so browsers
cannot upload, overwrite or delete anything. Every write goes through this API with the
service-role key, after the backend has checked who the farmer is and that the listing is
theirs. The key is read from the environment and is never logged, returned or sent anywhere
but Supabase.

Object paths: listings/{listing_id}/{random uuid}.{jpg|png|webp}. A new random name per
upload means an object is never overwritten (x-upsert: false) and URLs can be cached forever.
"""

from __future__ import annotations

import ipaddress
import logging
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol
from urllib.parse import quote

import httpx
from starlette.requests import Request

from src.core.config import get_config
from src.services.media_storage import write_file

logger = logging.getLogger(__name__)

_BUCKET = re.compile(r"^[a-z0-9][a-z0-9_-]{1,62}$")
TIMEOUT = httpx.Timeout(20.0, connect=5.0)


@dataclass(frozen=True)
class StoredObject:
    path: str
    is_folder: bool
    created_at: datetime | None


class StorageError(RuntimeError):
    """Storage did not do what was asked. The message never contains the key."""


class PhotoStorage(Protocol):
    def upload(self, path: str, data: bytes, content_type: str) -> None: ...

    def delete(self, paths: list[str]) -> None: ...

    def list(self, prefix: str) -> list[StoredObject]: ...

    def public_url(self, path: str) -> str: ...


class SupabasePhotoStorage:
    def __init__(self, base_url: str, service_key: str, bucket: str, *, client: httpx.Client | None = None):
        if not base_url.startswith("https://") and not base_url.startswith("http://127.0.0.1"):
            raise ValueError("SUPABASE_URL must be an https:// URL.")
        if not _BUCKET.match(bucket):
            raise ValueError("LISTING_PHOTOS_BUCKET is not a valid bucket name.")
        self._base = base_url.rstrip("/")
        self._bucket = bucket
        self._headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}
        self._client = client or httpx.Client(timeout=TIMEOUT)

    def __repr__(self) -> str:  # never print the key
        return f"SupabasePhotoStorage(bucket={self._bucket!r})"

    def _object_url(self, path: str) -> str:
        return f"{self._base}/storage/v1/object/{self._bucket}/{quote(path)}"

    def _check(self, response: httpx.Response, action: str) -> None:
        if response.status_code >= 300:
            # Log the status only: Supabase error bodies may echo request details.
            logger.warning("Photo storage %s failed with HTTP %s", action, response.status_code)
            raise StorageError(f"Photo storage {action} failed (HTTP {response.status_code}).")

    def upload(self, path: str, data: bytes, content_type: str) -> None:
        try:
            response = self._client.post(
                self._object_url(path),
                content=data,
                headers={**self._headers, "Content-Type": content_type, "x-upsert": "false",
                         "cache-control": "max-age=31536000"},
            )
        except httpx.HTTPError as exc:
            logger.warning("Photo storage upload failed: %s", type(exc).__name__)
            raise StorageError("Photo storage could not be reached.") from None
        self._check(response, "upload")

    def delete(self, paths: list[str]) -> None:
        if not paths:
            return
        try:
            response = self._client.request(
                "DELETE", f"{self._base}/storage/v1/object/{self._bucket}",
                json={"prefixes": paths}, headers=self._headers,
            )
        except httpx.HTTPError as exc:
            logger.warning("Photo storage delete failed: %s", type(exc).__name__)
            raise StorageError("Photo storage could not be reached.") from None
        self._check(response, "delete")

    def list(self, prefix: str) -> list[StoredObject]:
        """Objects and folders directly under prefix (used by the orphan sweep)."""
        names: list[StoredObject] = []
        offset = 0
        while True:
            try:
                response = self._client.post(
                    f"{self._base}/storage/v1/object/list/{self._bucket}",
                    json={"prefix": prefix, "limit": 1000, "offset": offset},
                    headers=self._headers,
                )
            except httpx.HTTPError as exc:
                logger.warning("Photo storage list failed: %s", type(exc).__name__)
                raise StorageError("Photo storage could not be reached.") from None
            self._check(response, "list")
            batch = response.json()
            for item in batch:
                if not item.get("name"):
                    continue
                created = item.get("created_at")
                names.append(StoredObject(
                    path=f"{prefix.rstrip('/')}/{item['name']}",
                    is_folder=item.get("id") is None,
                    created_at=datetime.fromisoformat(created.replace("Z", "+00:00")) if created else None,
                ))
            if len(batch) < 1000:
                return names
            offset += 1000

    def public_url(self, path: str) -> str:
        return f"{self._base}/storage/v1/object/public/{self._bucket}/{quote(path)}"


# ---------------------------------------------------------------------------
# local folder (development)
# ---------------------------------------------------------------------------
LOCAL_FOLDER = "listing-photos"
LOCAL_ROUTE = "/api/listing-photos"
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
# Exactly the paths the photo services make: {listings|reviews}/{owner uuid}/{random uuid}.{ext}
LOCAL_PATH = re.compile(rf"^(listings|reviews)/{_UUID}/{_UUID}\.(jpg|png|webp)$")
_LOCAL_PREFIX = re.compile(rf"^(listings|reviews)(/{_UUID})?/?$")
CONTENT_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


class LocalPhotoStorage:
    """Photos in a folder on this server, with public URLs on this API (development).

    public_url needs this server's own address, taken from the upload request; it is trusted
    only for this machine or a private network address (so a forged Host header cannot make
    the URL point elsewhere), otherwise http://127.0.0.1:{port} is used."""

    def __init__(self, root: str | Path, origin: str):
        self._root = Path(root).resolve()
        self._origin = origin.rstrip("/")

    def __repr__(self) -> str:
        return "LocalPhotoStorage()"

    def _file(self, path: str) -> Path:
        if not LOCAL_PATH.match(path):
            raise StorageError("Invalid photo path.")
        file = (self._root / path).resolve()
        if self._root not in file.parents:
            raise StorageError("Invalid photo path.")
        return file

    def upload(self, path: str, data: bytes, content_type: str) -> None:
        try:
            write_file(self._file(path), data)  # never overwrites (like x-upsert: false)
        except OSError as exc:
            logger.warning("Local photo storage write failed: %s", type(exc).__name__)
            raise StorageError("The photo could not be stored.") from None

    def delete(self, paths: list[str]) -> None:
        for path in paths:
            try:
                self._file(path).unlink(missing_ok=True)
            except OSError as exc:
                logger.warning("Local photo storage delete failed: %s", type(exc).__name__)
                raise StorageError("The photo could not be removed.") from None

    def list(self, prefix: str) -> list[StoredObject]:
        """Files and folders directly under prefix (used by the orphan sweeps)."""
        if not _LOCAL_PREFIX.match(prefix):
            raise StorageError("Invalid photo path.")
        folder = (self._root / prefix.rstrip("/")).resolve()
        if folder != self._root and self._root not in folder.parents:
            raise StorageError("Invalid photo path.")
        if not folder.is_dir():
            return []
        items = []
        for entry in sorted(folder.iterdir()):
            if entry.name.endswith(".part"):
                continue
            created = None if entry.is_dir() else datetime.fromtimestamp(entry.stat().st_mtime, timezone.utc)
            items.append(StoredObject(path=f"{prefix.rstrip('/')}/{entry.name}", is_folder=entry.is_dir(),
                                      created_at=created))
        return items

    def public_url(self, path: str) -> str:
        self._file(path)
        return f"{self._origin}{LOCAL_ROUTE}/{path}"

    def local_file(self, path: str) -> Path | None:
        """The stored file for a public request, or None (bad path or no such file)."""
        try:
            file = self._file(path)
        except StorageError:
            return None
        return file if file.is_file() else None


def _trusted_dev_host(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_loopback or address.is_private


def _local_origin(request: Request | None) -> str:
    port = None
    if request is not None:
        url = request.base_url
        if _trusted_dev_host((url.hostname or "").lower()):
            return str(url).rstrip("/")
        port = url.port
    return f"http://127.0.0.1:{port or 8000}"


def local_photo_root() -> Path:
    return Path(get_config().MEDIA_LOCAL_DIR) / LOCAL_FOLDER


def local_storage_active() -> bool:
    """Photos are kept on this server: no Supabase Storage, and local media storage is on."""
    config = get_config()
    return not config.photo_storage_configured and config.MEDIA_STORAGE == "local"


def local_photo_file(path: str) -> Path | None:
    """A locally stored photo for GET /api/listing-photos/..., or None (also when not local)."""
    if not local_storage_active():
        return None
    return LocalPhotoStorage(local_photo_root(), "http://127.0.0.1").local_file(path)


_storage: PhotoStorage | None = None


def get_photo_storage(request: Request = None) -> PhotoStorage | None:  # type: ignore[assignment]
    """FastAPI dependency: the configured storage, or None (uploads answer 503).

    Supabase Storage when it is configured; otherwise the local folder while MEDIA_STORAGE is
    "local" (the default without Supabase); MEDIA_STORAGE=off turns photo uploads off too."""
    global _storage
    config = get_config()
    if config.photo_storage_configured:
        if _storage is None:
            _storage = SupabasePhotoStorage(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY,
                                            config.LISTING_PHOTOS_BUCKET)
        return _storage
    if config.MEDIA_STORAGE == "local":
        return LocalPhotoStorage(local_photo_root(), _local_origin(request))
    return None
