"""Supabase Storage for listing photos, used only by the backend.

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

import logging
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from urllib.parse import quote

import httpx

from src.core.config import get_config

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


_storage: PhotoStorage | None = None


def get_photo_storage() -> PhotoStorage | None:
    """FastAPI dependency: the configured storage, or None (uploads answer 503)."""
    global _storage
    if _storage is None:
        config = get_config()
        if not config.photo_storage_configured:
            return None
        _storage = SupabasePhotoStorage(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY,
                                        config.LISTING_PHOTOS_BUCKET)
    return _storage
