"""Review photos (Milestone 7): up to 3 per review, added or removed by the reviewer only.

Reuses the listing-photo machinery: image_files.clean_image decides the real type from the
file's bytes and strips metadata (GPS, device, time); photo_storage writes to the same
Supabase bucket with the service-role key, which never leaves the backend. Files live at
reviews/{review_id}/{random uuid}.{jpg|png|webp}: a new random name per upload and
x-upsert: false, so nothing is ever overwritten.

Upload, step by step (same shape as listing_photo_services.add_photo):
  1. quick checks without locks: the review is the caller's and can still be changed
     (published, no response, within 24 hours, order not disputed), it has room, and the
     same picture is not already on it (then it is returned as it is: no duplicate);
  2. the file goes to Storage (no database transaction open during the network call);
  3. one transaction locks the review row and checks everything again, then inserts the
     review_media row at the first free position (0-2);
  4. if step 3 fails for any reason, the file from step 2 is deleted again.
So a row always has its file, and a failed upload leaves no row. The one gap (the server
stopping between steps 2 and 4) can leave an unreferenced file under reviews/; it is never
shown to anyone.

Delete: the row goes first (in a transaction), then the file, quietly.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, insert, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.models import ReviewMedia
from src.models.models import User as UserModel
from src.schemas.review import MAX_REVIEW_PHOTOS, ReviewOut
from src.services import review_eligibility as eligibility
from src.services.image_files import CleanImage
from src.services.listing_photo_services import E_STORAGE_FAILED, storage_unavailable
from src.services.photo_storage import PhotoStorage, StorageError
from src.services.review_services import lock_review, check_editable, owned_review
from src.services.review_views import build_one
from src.services.trade_common import _constraint, conflict, not_found, write_transaction

logger = logging.getLogger(__name__)

E_TOO_MANY = f"A review can have at most {MAX_REVIEW_PHOTOS} photos. Remove one first."
E_PHOTO = "This photo was not found."


def _remove_quietly(storage: PhotoStorage, path: str) -> None:
    try:
        storage.delete([path])
    except StorageError:
        logger.warning("Could not remove an unused review photo file.")


def _positions(db: Session, rating_id: UUID) -> list[int]:
    return list(db.execute(
        select(ReviewMedia.position).where(ReviewMedia.rating_id == rating_id).order_by(ReviewMedia.position)
    ).scalars())


def _existing(db: Session, rating_id: UUID, sha256: str) -> UUID | None:
    return db.execute(
        select(ReviewMedia.media_id).where(ReviewMedia.rating_id == rating_id, ReviewMedia.content_sha256 == sha256)
    ).scalar_one_or_none()


def _check_room(db: Session, row) -> list[int]:
    check_editable(row)
    eligibility.check_still_open(db, row.order_id)
    taken = _positions(db, row.rating_id)
    if len(taken) >= MAX_REVIEW_PHOTOS:
        raise conflict(E_TOO_MANY)
    return taken


def add_photo(db: Session, me: UserModel, rating_id: UUID, image: CleanImage,
              storage: PhotoStorage | None) -> tuple[ReviewOut, bool]:
    """Returns (the review, created). created is False when this exact picture was already
    on the review: nothing new is stored."""
    if storage is None:
        raise storage_unavailable()
    sha256 = hashlib.sha256(image.data).hexdigest()

    # 1. quick checks (no locks held during the upload)
    row = owned_review(db, me, rating_id)
    if _existing(db, rating_id, sha256) is not None:
        db.rollback()
        return build_one(db, rating_id, me), False
    _check_room(db, row)
    db.rollback()  # end the read transaction before the network call

    # 2. the file, under a new random name
    path = f"reviews/{rating_id}/{uuid.uuid4()}.{image.extension}"
    try:
        storage.upload(path, image.data, image.content_type)
    except StorageError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=E_STORAGE_FAILED) from None

    # 3. the row, under the review lock; 4. undo the file on any failure
    duplicate = False
    try:
        with write_transaction(db):
            owned_review(db, me, rating_id)
            row = lock_review(db, rating_id)
            if _existing(db, rating_id, sha256) is not None:
                duplicate = True
            else:
                taken = _check_room(db, row)
                db.execute(insert(ReviewMedia).values(
                    rating_id=rating_id,
                    uploaded_by=me.user_id,
                    storage_path=path,
                    storage_url=storage.public_url(path),
                    content_type=image.content_type,
                    byte_size=len(image.data),
                    content_sha256=sha256,
                    position=min(set(range(MAX_REVIEW_PHOTOS)) - set(taken)),
                    created_at=func.clock_timestamp(),
                ))
    except IntegrityError as exc:
        if _constraint(exc) != "uq_review_media_sha256":
            _remove_quietly(storage, path)
            raise
        duplicate = True  # a concurrent upload of the same picture won
    except BaseException:
        _remove_quietly(storage, path)
        raise
    if duplicate:
        _remove_quietly(storage, path)
        return build_one(db, rating_id, me), False
    return build_one(db, rating_id, me), True


def delete_photo(db: Session, me: UserModel, rating_id: UUID, media_id: UUID,
                 storage: PhotoStorage | None) -> ReviewOut:
    with write_transaction(db):
        owned_review(db, me, rating_id)
        row = lock_review(db, rating_id)
        check_editable(row)
        removed = db.execute(
            delete(ReviewMedia).where(ReviewMedia.media_id == media_id, ReviewMedia.rating_id == rating_id)
            .returning(ReviewMedia.storage_path)
        ).first()
        if removed is None:
            raise not_found(E_PHOTO)
    if storage is None:
        logger.warning("Review photo row removed while storage is not configured; the file stays.")
    else:
        _remove_quietly(storage, removed.storage_path)
    return build_one(db, rating_id, me)
