"""Listing photos (Milestone 4): upload, list, reorder and delete, by the listing's farmer only.

Upload, step by step (POST /api/farmer/listings/{id}/photos, multipart field "file"):
  1. the file is read with a size cap, its real type is taken from its bytes, and private
     metadata (GPS, device, time) is removed (image_files);
  2. quick checks without locks: the listing is the caller's, not cancelled, has room;
     the same picture already on the listing is returned as it is (no duplicate row);
  3. the file goes to Storage under a new random name (no database transaction is open
     while the network call runs);
  4. one transaction locks the listing row, checks ownership, status, the photo limit and
     duplicates again, and inserts the listing_media row at the end of the order;
  5. if step 4 fails for any reason, the file from step 3 is deleted again.
So a failed or abandoned upload leaves no row, and a row always has its file. The one gap
(the server stopping between steps 3 and 5) can leave a file without a row; it is never
shown, and scripts/sweep_orphan_photos.py finds and removes such files.

Delete: the row goes first (in a transaction, order compacted), then the file. If the file
delete fails, the photo is already gone from the listing; the sweep removes the file later.

Photos of cancelled listings are kept as history and can no longer be changed.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.models import Listing, ListingMedia
from src.schemas.enums import ListingMediaMediaType, ListingStatus
from src.schemas.trade import FarmerPhoto, FarmerPhotoList, PhotoOrderIn, UploadPolicy
from src.services.image_files import ACCEPTED_TYPES, MAX_PHOTO_BYTES, CleanImage
from src.services.listing_services import safe_media_url
from src.services.photo_storage import PhotoStorage, StorageError
from src.services.trade_common import (
    E_LISTING,
    E_LISTING_CLOSED,
    _constraint,
    conflict,
    invalid,
    not_found,
    write_transaction,
)

logger = logging.getLogger(__name__)

MAX_PHOTOS = 6
E_STORAGE_OFF = "Photo upload is not available yet."
E_STORAGE_FAILED = "The photo could not be saved. Please try again."
E_TOO_MANY = f"A listing can have at most {MAX_PHOTOS} photos. Remove one first."
E_PHOTO = "This photo was not found."
E_ORDER = "Send every photo of this listing exactly once."


def storage_unavailable() -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_STORAGE_OFF)


def _status(value) -> str | None:
    return getattr(value, "value", value)


def _owned_listing(db: Session, me: UUID, listing_id: UUID, *, lock: bool = False):
    stmt = select(Listing.listing_id, Listing.status).where(Listing.listing_id == listing_id, Listing.farmer_id == me)
    if lock:
        stmt = stmt.with_for_update()
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise not_found(E_LISTING)
    return row


def _photo_rows(db: Session, listing_id: UUID):
    return db.execute(
        select(ListingMedia.media_id, ListingMedia.storage_url, ListingMedia.storage_path, ListingMedia.position,
               ListingMedia.content_type, ListingMedia.byte_size, ListingMedia.content_sha256,
               ListingMedia.created_at)
        .where(ListingMedia.listing_id == listing_id,
               (ListingMedia.media_type.is_(None)) | (ListingMedia.media_type == ListingMediaMediaType.PHOTO))
        .order_by(ListingMedia.position, ListingMedia.created_at, ListingMedia.media_id)
    ).all()


def _photo_out(row) -> FarmerPhoto | None:
    url = safe_media_url(row.storage_url)
    if url is None:
        return None
    return FarmerPhoto(media_id=row.media_id, url=url, position=row.position, content_type=row.content_type,
                       byte_size=row.byte_size, created_at=row.created_at)


def _photo_list(db: Session, listing_id: UUID) -> FarmerPhotoList:
    rows = _photo_rows(db, listing_id)
    items = [photo for photo in map(_photo_out, rows) if photo is not None]
    return FarmerPhotoList(items=items, max_photos=MAX_PHOTOS, remaining=max(0, MAX_PHOTOS - len(rows)))


def list_photos(db: Session, me: UUID, listing_id: UUID) -> FarmerPhotoList:
    _owned_listing(db, me, listing_id)
    return _photo_list(db, listing_id)


def upload_policy(db: Session, me: UUID, listing_id: UUID, storage: PhotoStorage | None) -> UploadPolicy:
    """The upload authorization check, without uploading: may the caller add a photo now?"""
    listing = _owned_listing(db, me, listing_id)
    count = len(_photo_rows(db, listing_id))
    reason = None
    if storage is None:
        reason = E_STORAGE_OFF
    elif _status(listing.status) == ListingStatus.CANCELLED.value:
        reason = E_LISTING_CLOSED
    elif count >= MAX_PHOTOS:
        reason = E_TOO_MANY
    return UploadPolicy(
        enabled=storage is not None,
        can_upload=reason is None,
        max_photos=MAX_PHOTOS,
        remaining=max(0, MAX_PHOTOS - count),
        max_bytes=MAX_PHOTO_BYTES,
        accepted_types=list(ACCEPTED_TYPES),
        upload_url=f"/api/farmer/listings/{listing_id}/photos",
        reason=reason,
    )


def _existing(db: Session, listing_id: UUID, sha256: str):
    return db.execute(
        select(ListingMedia.media_id).where(ListingMedia.listing_id == listing_id,
                                            ListingMedia.content_sha256 == sha256)
    ).scalar_one_or_none()


def _check_room(listing, count: int) -> None:
    if _status(listing.status) == ListingStatus.CANCELLED.value:
        raise conflict(E_LISTING_CLOSED)
    if count >= MAX_PHOTOS:
        raise conflict(E_TOO_MANY)


def _remove_quietly(storage: PhotoStorage, path: str) -> None:
    try:
        storage.delete([path])
    except StorageError:
        logger.warning("Could not remove an unused photo file; the orphan sweep will remove it.")


def add_photo(db: Session, me: UUID, listing_id: UUID, image: CleanImage,
              storage: PhotoStorage | None) -> tuple[FarmerPhotoList, bool]:
    """Returns (the listing's photos, created). created is False when the same picture was
    already on the listing: nothing new is stored."""
    if storage is None:
        raise storage_unavailable()
    sha256 = hashlib.sha256(image.data).hexdigest()

    # 2. quick checks (no locks held during the upload)
    listing = _owned_listing(db, me, listing_id)
    if _existing(db, listing_id, sha256) is not None:
        db.rollback()
        return _photo_list(db, listing_id), False
    _check_room(listing, len(_photo_rows(db, listing_id)))
    db.rollback()  # end the read transaction before the network call

    # 3. the file
    path = f"listings/{listing_id}/{uuid.uuid4()}.{image.extension}"
    try:
        storage.upload(path, image.data, image.content_type)
    except StorageError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=E_STORAGE_FAILED) from None

    # 4. the row, under the listing lock; 5. undo the file on any failure
    duplicate = False
    try:
        with write_transaction(db):
            listing = _owned_listing(db, me, listing_id, lock=True)
            if _existing(db, listing_id, sha256) is not None:
                duplicate = True
            else:
                rows = _photo_rows(db, listing_id)
                _check_room(listing, len(rows))
                db.execute(ListingMedia.__table__.insert().values(
                    listing_id=listing_id,
                    storage_url=storage.public_url(path),
                    storage_path=path,
                    media_type=ListingMediaMediaType.PHOTO.value,
                    content_type=image.content_type,
                    byte_size=len(image.data),
                    content_sha256=sha256,
                    position=(max(row.position for row in rows) + 1) if rows else 0,
                    created_at=func.clock_timestamp(),
                ))
    except IntegrityError as exc:
        if _constraint(exc) != "ux_listing_media_listing_sha256":
            _remove_quietly(storage, path)
            raise
        duplicate = True  # a concurrent upload of the same picture won
    except BaseException:
        _remove_quietly(storage, path)
        raise
    if duplicate:
        _remove_quietly(storage, path)
        return _photo_list(db, listing_id), False
    return _photo_list(db, listing_id), True


def delete_photo(db: Session, me: UUID, listing_id: UUID, media_id: UUID,
                 storage: PhotoStorage | None) -> FarmerPhotoList:
    with write_transaction(db):
        listing = _owned_listing(db, me, listing_id, lock=True)
        if _status(listing.status) == ListingStatus.CANCELLED.value:
            raise conflict(E_LISTING_CLOSED)
        removed = db.execute(
            ListingMedia.__table__.delete()
            .where(ListingMedia.media_id == media_id, ListingMedia.listing_id == listing_id)
            .returning(ListingMedia.storage_path)
        ).first()
        if removed is None:
            raise not_found(E_PHOTO)
        _renumber(db, [row.media_id for row in _photo_rows(db, listing_id)])
    if removed.storage_path:
        if storage is None:
            logger.warning("Photo row removed while storage is not configured; the file stays until the sweep.")
        else:
            _remove_quietly(storage, removed.storage_path)
    return _photo_list(db, listing_id)


def _renumber(db: Session, media_ids: list[UUID]) -> None:
    for position, media_id in enumerate(media_ids):
        db.execute(
            update(ListingMedia).where(ListingMedia.media_id == media_id, ListingMedia.position != position)
            .values(position=position).execution_options(synchronize_session=False)
        )


def reorder_photos(db: Session, me: UUID, listing_id: UUID, body: PhotoOrderIn) -> FarmerPhotoList:
    """Set the display order; the first photo is the cover on marketplace cards."""
    with write_transaction(db):
        listing = _owned_listing(db, me, listing_id, lock=True)
        if _status(listing.status) == ListingStatus.CANCELLED.value:
            raise conflict(E_LISTING_CLOSED)
        current = [row.media_id for row in _photo_rows(db, listing_id)]
        if len(body.media_ids) != len(set(body.media_ids)) or set(body.media_ids) != set(current):
            raise invalid(E_ORDER)
        _renumber(db, body.media_ids)
    return _photo_list(db, listing_id)
