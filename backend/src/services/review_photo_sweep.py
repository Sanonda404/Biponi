"""Find review photo files that no review_media row points to (Milestone 7).

Orphans appear only if the server stopped between storing a file and saving its row, or a
file delete failed after its row was removed. find_orphans() never deletes anything; the
script scripts/sweep_orphan_review_photos.py reports by default and deletes only with
--execute. A path that any review_media row references is never proposed, whatever its
age, and files younger than the minimum age are skipped so uploads in progress are safe.
Nothing here runs on startup.
"""

from __future__ import annotations

from datetime import datetime
from typing import Iterable

from src.services.photo_storage import PhotoStorage

PREFIX = "reviews"


def _files(storage: PhotoStorage, prefix: str, depth: int = 0) -> Iterable:
    for item in storage.list(prefix):
        if item.is_folder:
            if depth < 2:
                yield from _files(storage, item.path, depth + 1)
        elif item.path.startswith(PREFIX + "/"):
            yield item


def find_orphans(storage: PhotoStorage, referenced: set[str], cutoff: datetime) -> list[str]:
    """Paths under reviews/ that are unreferenced and were created before the cutoff."""
    orphans = []
    for item in _files(storage, PREFIX):
        if item.path in referenced:
            continue
        if item.created_at is None or item.created_at > cutoff:
            continue
        orphans.append(item.path)
    return sorted(orphans)


def delete_orphans(storage: PhotoStorage, orphans: list[str], referenced: set[str]) -> list[str]:
    """Delete the given paths in batches, re-checking that none is referenced."""
    safe = [path for path in orphans if path not in referenced and path.startswith(PREFIX + "/")]
    for start in range(0, len(safe), 100):
        storage.delete(safe[start:start + 100])
    return safe
