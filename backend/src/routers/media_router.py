"""Photos, videos and voice messages (migration 013).

    GET    /api/media/{asset_id}/{file|poster}?exp=&sig=[&download=1]   a stored file (signed link)
    GET    /api/listings/{listing_id}/media          a listing's videos and what may be added
    POST   /api/listings/{listing_id}/media          add a video (owner farmer)
    DELETE /api/listings/{listing_id}/media/{id}     remove one (owner)
    PUT    /api/listings/{listing_id}/media/order    reorder (owner)
    ...    /api/buy-requests/{request_id}/media      the same for a buyer's request (photos and videos)
    POST   /api/negotiations/{thread_id}/messages/media      send a photo, video or voice message
    DELETE /api/negotiations/{thread_id}/messages/{id}       delete your own message

Uploads are multipart: "file" (required), "kind" (image | video | audio), "poster" (a video's
thumbnail image, optional), "duration" (seconds, from the device), "caption" and
"client_message_id" (chat). Every check is repeated by the services, whatever the app sent.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from src.core.config import get_config
from src.core.database import get_db
from src.core.security import get_current_user, require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.media import MediaOrderIn, PostMediaOut
from src.schemas.trade import MAX_MESSAGE, MessageOut
from src.services import media_services, media_storage, negotiation_services, photo_storage
from src.services.media_files import CheckedFile, MediaRejected, check_duration, check_file
from src.services.media_storage import MediaStorage, MediaStorageError, get_media_storage

router = APIRouter(tags=["Media"])

farmer_only = require_roles(UserRole.FARMER)
buyer_only = require_roles(UserRole.BUYER)
trader = require_roles(UserRole.BUYER, UserRole.FARMER)

E_LENGTH = "The upload size is missing. Please try again."
E_NO_FILE = "Choose a photo, video or voice recording to upload."
E_TOO_LARGE = "This file is larger than allowed."
E_KIND = "Say whether the file is a photo, a video or a voice message."
E_CAPTION = f"A caption can be at most {MAX_MESSAGE} characters."
OVERHEAD = 256 * 1024  # multipart framing and the small fields


@dataclass
class Upload:
    kind: str
    file: CheckedFile
    poster: CheckedFile | None
    duration: float | None
    caption: str | None
    client_message_id: UUID | None


def _limit(kind: str) -> int:
    limits = get_config().MEDIA_LIMITS
    return {"image": limits.image_bytes, "video": limits.video_bytes, "audio": limits.audio_bytes}.get(kind, 0)


def _reject(exc: MediaRejected) -> HTTPException:
    code = (status.HTTP_415_UNSUPPORTED_MEDIA_TYPE if exc.unsupported
            else status.HTTP_413_CONTENT_TOO_LARGE if exc.too_large else 422)
    return HTTPException(status_code=code, detail=str(exc))


def _kind_from_query(kind: str | None) -> str:
    if kind not in ("image", "video", "audio"):
        raise HTTPException(status_code=422, detail=E_KIND)
    return kind


async def read_upload(request: Request, kind: str, *, allowed: tuple[str, ...]) -> Upload:
    """Read and check one multipart upload; never reads more than the kind's limit."""
    if kind not in allowed:
        raise HTTPException(status_code=422, detail=E_KIND)
    limit = _limit(kind)
    poster_limit = _limit("image") if kind == "video" else 0
    length = request.headers.get("content-length", "")
    if not length.isdigit():
        raise HTTPException(status_code=status.HTTP_411_LENGTH_REQUIRED, detail=E_LENGTH)
    if int(length) > limit + poster_limit + OVERHEAD:
        try:
            check_file(kind, b"x" * (limit + 1), max_bytes=limit)
        except MediaRejected as exc:
            raise _reject(exc) from None
    try:
        form = await request.form(max_files=2, max_fields=6)
    except (MultiPartException, AssertionError, ValueError):
        raise HTTPException(status_code=422, detail=E_NO_FILE) from None
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise HTTPException(status_code=422, detail=E_NO_FILE)
        data = await upload.read(limit + 1)
        poster_data = None
        poster = form.get("poster")
        if kind == "video" and isinstance(poster, UploadFile):
            poster_data = await poster.read(poster_limit + 1)
        fields = {name: form.get(name) for name in ("duration", "caption", "client_message_id")}
    finally:
        await form.close()

    try:
        checked = check_file(kind, data, max_bytes=limit)
        checked_poster = check_file("image", poster_data, max_bytes=poster_limit) if poster_data else None
        duration_raw = fields["duration"]
        try:
            duration = float(duration_raw) if isinstance(duration_raw, str) and duration_raw.strip() else None
        except ValueError:
            duration = None
        limits = get_config().MEDIA_LIMITS
        duration = check_duration(kind, duration, limit=limits.voice_seconds if kind == "audio" else limits.video_seconds)
    except MediaRejected as exc:
        raise _reject(exc) from None

    caption = fields["caption"].strip() if isinstance(fields["caption"], str) else None
    if caption and len(caption) > MAX_MESSAGE:
        raise HTTPException(status_code=422, detail=E_CAPTION)
    client_id = None
    if isinstance(fields["client_message_id"], str) and fields["client_message_id"].strip():
        try:
            client_id = UUID(fields["client_message_id"].strip())
        except ValueError:
            raise HTTPException(status_code=422, detail="client_message_id must be a UUID.") from None
    return Upload(kind, checked, checked_poster, duration, caption or None, client_id)


def _storage_or_503(storage: MediaStorage | None) -> MediaStorage:
    if storage is None:
        raise media_services.storage_unavailable()
    return storage


# ---------------------------------------------------------------------------
# serving files
# ---------------------------------------------------------------------------
_FILE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    # A stored file is only ever media: it can never run script, even if opened directly.
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "private, max-age=3600",
}


@router.get("/api/media/{asset_id}/{variant}", include_in_schema=True)
async def serve_media(asset_id: UUID, variant: str, request: Request, exp: int = Query(...),
                      sig: str = Query(..., max_length=80), download: int = Query(0, ge=0, le=1),
                      db: Session = Depends(get_db),
                      storage: MediaStorage | None = Depends(get_media_storage)):
    """A stored file, for a signed link handed out by the API (see media_storage). Supports
    Range requests, so videos and voice messages stream instead of downloading whole."""
    if not media_storage.verify(asset_id, variant, exp, sig, bool(download)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This link has expired. Reload the page.")
    if storage is None:
        raise media_services.storage_unavailable()
    found = await run_in_threadpool(media_services.stored_key, db, asset_id, variant)
    db.close()
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This file is no longer available.")
    key, content_type = found
    extension = key.rsplit(".", 1)[-1]
    name = f"biponi-{str(asset_id)[:8]}.{extension}"
    headers = dict(_FILE_HEADERS)
    headers["Content-Disposition"] = f'{"attachment" if download else "inline"}; filename="{name}"'
    path = storage.local_path(key)
    if path is not None:
        return FileResponse(path, media_type=content_type, headers=headers)
    try:
        remote = await run_in_threadpool(storage.open, key, request.headers.get("range"))
    except MediaStorageError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="The file could not be read.") from None
    headers.update(remote.headers)
    return StreamingResponse(remote.chunks(), status_code=remote.status, media_type=content_type, headers=headers)


@router.get(photo_storage.LOCAL_ROUTE + "/{folder}/{owner_id}/{name}", include_in_schema=True)
def serve_local_photo(folder: str, owner_id: str, name: str) -> FileResponse:
    """A listing or review photo kept on this server (development, when Supabase Storage is not
    configured). Public, like the Supabase photo bucket: these photos are shown to every buyer.
    Only paths the photo services make are served (photo_storage.LOCAL_PATH)."""
    path = f"{folder}/{owner_id}/{name}"
    file = photo_storage.local_photo_file(path)
    if file is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This photo is no longer available.")
    headers = dict(_FILE_HEADERS)
    headers["Cache-Control"] = "public, max-age=31536000, immutable"  # a new name per upload
    return FileResponse(file, media_type=photo_storage.CONTENT_TYPES[name.rsplit(".", 1)[-1]], headers=headers)


# ---------------------------------------------------------------------------
# post media
# ---------------------------------------------------------------------------
def _post_routes(kind: str, prefix: str, owner_role) -> None:
    async def list_media(post_id: UUID, user: UserModel = Depends(get_current_user), db: Session = Depends(get_db),
                         storage: MediaStorage | None = Depends(get_media_storage)) -> PostMediaOut:
        return await run_in_threadpool(media_services.post_media, db, user, kind, post_id, storage)

    async def add_media(post_id: UUID, request: Request, kind_q: str | None = Query(None, alias="kind"),
                        user: UserModel = Depends(owner_role), db: Session = Depends(get_db),
                        storage: MediaStorage | None = Depends(get_media_storage)) -> PostMediaOut:
        store = _storage_or_503(storage)
        media_kind = _kind_from_query(kind_q)
        # Owner, open post, kind and room are checked before the upload is read.
        await run_in_threadpool(media_services.preflight, db, user, kind, post_id, media_kind)
        upload = await read_upload(request, media_kind, allowed=media_services.POSTS[kind].kinds)
        return await run_in_threadpool(media_services.add_post_media, db, user, kind, post_id, store,
                                       upload.file, upload.poster, upload.duration)

    def delete_media(post_id: UUID, asset_id: UUID, user: UserModel = Depends(owner_role),
                     db: Session = Depends(get_db),
                     storage: MediaStorage | None = Depends(get_media_storage)) -> PostMediaOut:
        return media_services.delete_post_media(db, user, kind, post_id, asset_id, storage)

    def reorder_media(post_id: UUID, body: MediaOrderIn, user: UserModel = Depends(owner_role),
                      db: Session = Depends(get_db),
                      storage: MediaStorage | None = Depends(get_media_storage)) -> PostMediaOut:
        return media_services.reorder_post_media(db, user, kind, post_id, body.asset_ids, storage)

    base = f"{prefix}/{{post_id}}/media"
    router.add_api_route(base, list_media, methods=["GET"], response_model=PostMediaOut,
                         summary=f"The {kind.replace('_', ' ')}'s photos and videos")
    router.add_api_route(base, add_media, methods=["POST"], response_model=PostMediaOut,
                         status_code=status.HTTP_201_CREATED, summary=f"Add a photo or video to a {kind.replace('_', ' ')}")
    router.add_api_route(f"{base}/order", reorder_media, methods=["PUT"], response_model=PostMediaOut,
                         summary="Reorder photos and videos")
    router.add_api_route(f"{base}/{{asset_id}}", delete_media, methods=["DELETE"], response_model=PostMediaOut,
                         summary="Remove a photo or video")


_post_routes("listing", "/api/listings", farmer_only)
_post_routes("buy_request", "/api/buy-requests", buyer_only)


# ---------------------------------------------------------------------------
# chat
# ---------------------------------------------------------------------------
@router.post("/api/negotiations/{thread_id}/messages/media", response_model=MessageOut,
             status_code=status.HTTP_201_CREATED)
async def send_media_message(thread_id: UUID, request: Request, kind: str | None = Query(None),
                             client_message_id: UUID | None = Query(None),
                             user: UserModel = Depends(trader), db: Session = Depends(get_db),
                             storage: MediaStorage | None = Depends(get_media_storage)) -> MessageOut:
    """Send a photo (kind=image), video (kind=video) or voice message (kind=audio, with its
    duration). Only the conversation's participants can send; a repeated send with the same
    client_message_id returns the first message without uploading again."""
    store = _storage_or_503(storage)
    media_kind = _kind_from_query(kind)
    earlier = await run_in_threadpool(negotiation_services.check_can_send, db, user, thread_id, client_message_id)
    if earlier is not None:
        return await run_in_threadpool(negotiation_services._one_message, db, user.user_id, earlier)
    upload = await read_upload(request, media_kind, allowed=("image", "video", "audio"))
    return await run_in_threadpool(
        negotiation_services.send_media_message, db, user, thread_id, store, upload.file, upload.poster,
        upload.duration, upload.caption, upload.client_message_id or client_message_id)


@router.delete("/api/negotiations/{thread_id}/messages/{message_id}", response_model=MessageOut)
def delete_message(thread_id: UUID, message_id: UUID, user: UserModel = Depends(trader),
                   db: Session = Depends(get_db),
                   storage: MediaStorage | None = Depends(get_media_storage)) -> MessageOut:
    """Delete one of your own messages (it shows as deleted; its file is removed)."""
    return negotiation_services.delete_message(db, user, thread_id, message_id, storage)

