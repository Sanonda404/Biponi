"""Optional photos and videos on posts (migration 013): listing videos and buy-request media.

Media is never required: a listing or request is published without any, and files are added
(or removed) afterwards by the post's owner. Listing PHOTOS keep their own flow
(listing_photo_services, migration 003); here a listing takes videos, a buy request photos and
videos.

Who can do what (checked here, whatever the app shows):
  * see    the post's own visibility: a listing's owner always, others once it is published
           (active / reserved / sold), administrators always, and the active district agent of
           the farmer's district (who reviews it before it is published); a buy request: any
           signed-in user, like the request itself.
  * add, remove, reorder   only the post's owner, while the post is still live.

An upload is checked (type from the file's bytes, size, length), stored in object storage
OUTSIDE any transaction, then recorded in one transaction that locks the post row and checks
the limits again, so two uploads at once cannot pass a limit. If recording fails, the stored
files are deleted again: no row ever points at a missing file, and a failed upload leaves
nothing behind.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.orm import Session

from src.core.config import get_config
from src.models.buy_requests import BuyRequest
from src.models.models import BuyRequestMedia, Listing, ListingMediaAsset, MediaAsset
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.media import MediaOut, MediaRules, PostMediaOut
from src.services import media_storage
from src.services.media_files import CheckedFile, MediaRejected
from src.services.media_storage import MediaStorage, MediaStorageError
from src.services.trade_common import conflict, forbidden, invalid, not_found, write_transaction

logger = logging.getLogger(__name__)

# Said when the server has no file storage (e.g. a serverless deployment without MEDIA_BUCKET):
# what does not work, and that text messages still do.
E_STORAGE_OFF = "Photos, videos and voice messages cannot be uploaded right now because file storage is not set up on the server. Text messages still work."
E_STORAGE_FAILED = "The file could not be saved. Please try again."
E_NOT_OWNER = "Only the person who posted this can change its photos and videos."
E_CLOSED = "This post is closed, so its photos and videos can no longer be changed."
E_PHOTO_LIMIT = "This post already has the most photos allowed ({n})."
E_VIDEO_LIMIT = "This post already has the most videos allowed ({n})."
E_KIND = "Photos for a listing are added in the listing's photo step. Add a video here."
E_MEDIA = "This photo or video was not found."
E_ORDER = "List every photo and video of the post exactly once."

LISTING_VISIBLE = ("active", "reserved", "sold")
LISTING_OPEN = ("pending_review", "active", "reserved", "rejected")
REQUEST_OPEN = ("open", "full")


def storage_unavailable() -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_STORAGE_OFF)


def _value(v: Any) -> Any:
    return getattr(v, "value", v)


@dataclass(frozen=True)
class PostType:
    name: str
    link: Any            # the link table model
    parent_column: Any   # its post id column
    kinds: tuple[str, ...]


POSTS = {
    "listing": PostType("listing", ListingMediaAsset, ListingMediaAsset.listing_id, ("video",)),
    "buy_request": PostType("buy_request", BuyRequestMedia, BuyRequestMedia.request_id, ("image", "video")),
}


@dataclass(frozen=True)
class Post:
    owner_id: UUID
    status: str
    visible: bool   # to the caller
    is_owner: bool
    editable: bool  # still live


def _post(db: Session, me: UserModel, kind: str, post_id: UUID, *, lock: bool = False) -> Post:
    if kind == "listing":
        stmt = select(Listing.farmer_id.label("owner"), Listing.status).where(Listing.listing_id == post_id)
        open_statuses = LISTING_OPEN
    else:
        stmt = select(BuyRequest.buyer_id.label("owner"), BuyRequest.status).where(BuyRequest.request_id == post_id)
        open_statuses = REQUEST_OPEN
    if lock:
        stmt = stmt.with_for_update()
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise not_found(E_MEDIA if lock else "This post was not found.")
    state = str(_value(row.status))
    is_owner = row.owner == me.user_id
    is_admin = _value(me.role) == UserRole.ADMIN.value
    visible = is_owner or is_admin or kind == "buy_request" or state in LISTING_VISIBLE
    if not visible and kind == "listing" and _value(me.role) == UserRole.AGENT.value:
        visible = _agent_covers(db, me, row.owner)
    return Post(owner_id=row.owner, status=state, visible=visible, is_owner=is_owner,
                editable=state in open_statuses)


def _agent_covers(db: Session, me: UserModel, farmer_id: UUID) -> bool:
    """True when `me` is the ACTIVE district agent of this farmer's home district (the same rule
    as their listing review: district_agent_services._decide_listing)."""
    from src.models.district_agents import DistrictAgent
    from src.models.models import Upazila

    farmer_district = (
        select(Upazila.district_id)
        .join(UserModel, UserModel.upazila_id == Upazila.upazila_id)
        .where(UserModel.user_id == farmer_id)
        .scalar_subquery()
    )
    return db.execute(
        select(DistrictAgent.agent_id).where(
            DistrictAgent.user_id == me.user_id,
            DistrictAgent.is_active.is_(True),
            DistrictAgent.district_id == farmer_district,
        ).limit(1)
    ).first() is not None


def _owned_post(db: Session, me: UserModel, kind: str, post_id: UUID, *, lock: bool = False) -> Post:
    post = _post(db, me, kind, post_id, lock=lock)
    if not post.visible:
        raise not_found("This post was not found.")
    if not post.is_owner:
        raise forbidden(E_NOT_OWNER)
    if not post.editable:
        raise conflict(E_CLOSED)
    return post


# ---------------------------------------------------------------------------
# views
# ---------------------------------------------------------------------------
def media_out(asset: Any, *, position: int | None = None, can_delete: bool = False) -> MediaOut:
    """Signed links for one asset row (asset_id, kind, mime_type, size_bytes, duration_seconds,
    poster_key, created_at). Call only for someone allowed to see the file."""
    return MediaOut(
        asset_id=asset.asset_id, kind=asset.kind, mime_type=asset.mime_type, size_bytes=asset.size_bytes,
        duration_seconds=float(asset.duration_seconds) if asset.duration_seconds is not None else None,
        url=media_storage.signed_path(asset.asset_id),
        poster_url=media_storage.signed_path(asset.asset_id, "poster") if asset.poster_key else None,
        download_url=media_storage.signed_path(asset.asset_id, download=True),
        position=position, created_at=asset.created_at, can_delete=can_delete,
    )


_ASSET_COLUMNS = (MediaAsset.asset_id, MediaAsset.kind, MediaAsset.mime_type, MediaAsset.size_bytes,
                  MediaAsset.duration_seconds, MediaAsset.poster_key, MediaAsset.created_at)


def _items(db: Session, post: PostType, post_id: UUID) -> list[Any]:
    return db.execute(
        select(*_ASSET_COLUMNS, post.link.position)
        .join(post.link, post.link.asset_id == MediaAsset.asset_id)
        .where(post.parent_column == post_id, MediaAsset.deleted_at.is_(None))
        .order_by(post.link.position, MediaAsset.created_at)
    ).all()


def _rules(post_type: PostType, post: Post, items: list[Any], storage: MediaStorage | None) -> MediaRules:
    limits = get_config().MEDIA_LIMITS
    photos = sum(1 for i in items if i.kind == "image")
    videos = sum(1 for i in items if i.kind == "video")
    max_photos = limits.photos_per_post if "image" in post_type.kinds else 0
    reason = None
    if not post.is_owner:
        reason = E_NOT_OWNER
    elif not post.editable:
        reason = E_CLOSED
    elif storage is None:
        reason = E_STORAGE_OFF
    return MediaRules(
        storage_available=storage is not None, accepts_images="image" in post_type.kinds, accepts_videos=True,
        photos_left=max(0, max_photos - photos), videos_left=max(0, limits.videos_per_post - videos),
        max_photos=max_photos, max_videos=limits.videos_per_post,
        image_max_mb=limits.image_bytes // 2**20, video_max_mb=limits.video_bytes // 2**20,
        audio_max_mb=limits.audio_bytes // 2**20, video_max_seconds=limits.video_seconds,
        voice_max_seconds=limits.voice_seconds, can_edit=reason is None, reason=reason,
    )


def post_media(db: Session, me: UserModel, kind: str, post_id: UUID, storage: MediaStorage | None) -> PostMediaOut:
    post_type = POSTS[kind]
    post = _post(db, me, kind, post_id)
    if not post.visible:
        raise not_found("This post was not found.")
    items = _items(db, post_type, post_id)
    return PostMediaOut(
        items=[media_out(i, position=i.position, can_delete=post.is_owner and post.editable) for i in items],
        rules=_rules(post_type, post, items, storage),
    )


# ---------------------------------------------------------------------------
# storing files
# ---------------------------------------------------------------------------
def store_files(storage: MediaStorage, checked: CheckedFile, poster: CheckedFile | None) -> tuple[str, str | None]:
    """Put the file (and its poster) in storage; on any failure nothing is left behind."""
    key = media_storage.new_key(checked.extension)
    poster_key = media_storage.new_key(poster.extension, poster_of=key) if poster is not None else None
    try:
        storage.put(key, checked.data, checked.mime_type)
        if poster is not None and poster_key is not None:
            storage.put(poster_key, poster.data, poster.mime_type)
    except MediaStorageError:
        remove_files(storage, [key, poster_key])
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=E_STORAGE_FAILED) from None
    return key, poster_key


def remove_files(storage: MediaStorage | None, keys: list[str | None]) -> None:
    """Best effort: a leftover file is harmless (nothing points at it), a lost row is not."""
    wanted = [k for k in keys if k]
    if storage is None or not wanted:
        return
    try:
        storage.delete(wanted)
    except Exception:  # noqa: BLE001 - never let cleanup hide the real outcome
        logger.warning("Could not remove %d stored media file(s).", len(wanted))


def insert_asset(db: Session, owner_id: UUID, checked: CheckedFile, key: str, poster_key: str | None,
                 duration: float | None) -> UUID:
    return db.execute(insert(MediaAsset).values(
        owner_id=owner_id, kind=checked.kind, mime_type=checked.mime_type, size_bytes=len(checked.data),
        duration_seconds=duration, storage_key=key, poster_key=poster_key, created_at=func.clock_timestamp(),
    ).returning(MediaAsset.asset_id)).scalar_one()


def check_room(kind: str, items: list[Any], new_kind: str) -> None:
    limits = get_config().MEDIA_LIMITS
    if new_kind == "image" and sum(1 for i in items if i.kind == "image") >= limits.photos_per_post:
        raise conflict(E_PHOTO_LIMIT.format(n=limits.photos_per_post))
    if new_kind == "video" and sum(1 for i in items if i.kind == "video") >= limits.videos_per_post:
        raise conflict(E_VIDEO_LIMIT.format(n=limits.videos_per_post))


def preflight(db: Session, me: UserModel, kind: str, post_id: UUID, media_kind: str) -> None:
    """Cheap checks before the upload is read: owner, open post, kind and room."""
    post_type = POSTS[kind]
    if media_kind not in post_type.kinds:
        raise invalid(E_KIND)
    _owned_post(db, me, kind, post_id)
    check_room(kind, _items(db, post_type, post_id), media_kind)
    db.rollback()  # end the read-only transaction before the (slow) upload


def add_post_media(db: Session, me: UserModel, kind: str, post_id: UUID, storage: MediaStorage,
                   checked: CheckedFile, poster: CheckedFile | None, duration: float | None) -> PostMediaOut:
    post_type = POSTS[kind]
    if checked.kind not in post_type.kinds:
        raise invalid(E_KIND)
    key, poster_key = store_files(storage, checked, poster)
    try:
        with write_transaction(db):
            _owned_post(db, me, kind, post_id, lock=True)
            items = _items(db, post_type, post_id)
            check_room(kind, items, checked.kind)
            asset_id = insert_asset(db, me.user_id, checked, key, poster_key, duration)
            position = max((i.position for i in items), default=-1) + 1
            db.execute(insert(post_type.link).values(
                **{post_type.parent_column.key: post_id}, asset_id=asset_id, position=min(position, 99)))
    except BaseException:
        remove_files(storage, [key, poster_key])
        raise
    return post_media(db, me, kind, post_id, storage)


def delete_post_media(db: Session, me: UserModel, kind: str, post_id: UUID, asset_id: UUID,
                      storage: MediaStorage | None) -> PostMediaOut:
    post_type = POSTS[kind]
    with write_transaction(db):
        _owned_post(db, me, kind, post_id, lock=True)
        row = db.execute(
            select(MediaAsset.storage_key, MediaAsset.poster_key)
            .join(post_type.link, post_type.link.asset_id == MediaAsset.asset_id)
            .where(post_type.parent_column == post_id, MediaAsset.asset_id == asset_id,
                   MediaAsset.deleted_at.is_(None))
        ).one_or_none()
        if row is None:
            raise not_found(E_MEDIA)
        db.execute(delete(post_type.link).where(post_type.parent_column == post_id, post_type.link.asset_id == asset_id))
        db.execute(update(MediaAsset).where(MediaAsset.asset_id == asset_id)
                   .values(deleted_at=func.clock_timestamp()).execution_options(synchronize_session=False))
        _renumber(db, post_type, post_id, [i.asset_id for i in _items(db, post_type, post_id)])
    remove_files(storage, [row.storage_key, row.poster_key])  # after the commit: the row is gone first
    return post_media(db, me, kind, post_id, storage)


def _renumber(db: Session, post_type: PostType, post_id: UUID, asset_ids: list[UUID]) -> None:
    for position, asset_id in enumerate(asset_ids):
        db.execute(update(post_type.link)
                   .where(post_type.parent_column == post_id, post_type.link.asset_id == asset_id)
                   .values(position=position).execution_options(synchronize_session=False))


def reorder_post_media(db: Session, me: UserModel, kind: str, post_id: UUID, asset_ids: list[UUID],
                       storage: MediaStorage | None) -> PostMediaOut:
    post_type = POSTS[kind]
    with write_transaction(db):
        _owned_post(db, me, kind, post_id, lock=True)
        current = [i.asset_id for i in _items(db, post_type, post_id)]
        if len(asset_ids) != len(set(asset_ids)) or set(asset_ids) != set(current):
            raise invalid(E_ORDER)
        _renumber(db, post_type, post_id, asset_ids)
    return post_media(db, me, kind, post_id, storage)


# ---------------------------------------------------------------------------
# serving files
# ---------------------------------------------------------------------------
def stored_key(db: Session, asset_id: UUID, variant: str) -> tuple[str, str] | None:
    """(storage key, content type) of a live asset's file or poster, or None."""
    row = db.execute(
        select(MediaAsset.storage_key, MediaAsset.poster_key, MediaAsset.mime_type)
        .where(MediaAsset.asset_id == asset_id, MediaAsset.deleted_at.is_(None))
    ).one_or_none()
    if row is None:
        return None
    if variant == "poster":
        if not row.poster_key:
            return None
        ext = row.poster_key.rsplit(".", 1)[-1]
        return row.poster_key, {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}.get(ext, "image/jpeg")
    return row.storage_key, row.mime_type


__all__ = ["MediaRejected"]
