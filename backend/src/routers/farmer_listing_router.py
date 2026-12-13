"""Farmer listing management: the one router for /api/farmer/listings (Milestone 4).

It serves both the farmer dashboard (the contract of the former farmer_router listing
endpoints: GET list, POST, PATCH, DELETE) and the Milestone 4 listing components.
The crop list is GET /api/crops (crop_router); the dashboard summary is GET
/api/farmer/dashboard (farmer_router).

The farmer is always the authenticated user (role from the database); farmer_id is never
accepted from the client, and another farmer's listing answers 404. Nothing here deletes a
listing: DELETE is the same soft cancellation as POST .../cancel.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import ListingStatus, UserRole
from src.schemas.marketplace import MAX_SEARCH_LENGTH
from src.schemas.trade import (
    FarmerListing,
    FarmerPhotoList,
    ListingCreateIn,
    ListingUpdateIn,
    Page,
    PhotoOrderIn,
    ReasonIn,
    UploadPolicy,
)
from src.services import farmer_listing_services, listing_photo_services
from src.services.image_files import E_TOO_LARGE, E_TYPE, MAX_PHOTO_BYTES, ImageRejected, clean_image
from src.services.photo_storage import PhotoStorage, get_photo_storage

router = APIRouter(prefix="/api", tags=["farmer listings"])

farmer_only = require_roles(UserRole.FARMER)

# The farmer dashboard loads a farmer's listings in one request and filters them itself, so
# one page holds up to 100 (newest first); larger accounts page with page / page_size.
FARMER_PAGE_SIZE = 100


@router.get("/farmer/listings", response_model=Page[FarmerListing])
def list_my_listings(
    status: ListingStatus | None = None,
    crop_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    union_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    search: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=FARMER_PAGE_SIZE)] = FARMER_PAGE_SIZE,
    user: UserModel = Depends(farmer_only),
    db: Session = Depends(get_db),
) -> Page[FarmerListing]:
    """The caller's own listings, newest first, in {items, total, page, page_size, pages}.

    status=expired includes listings past their end date; search matches the crop's English or
    Bangla name. Every item has photos, description, selling unit, location and counts.
    """
    return farmer_listing_services.list_my_listings(
        db, user.user_id, status=status, page=page, page_size=page_size,
        crop_id=crop_id, union_id=union_id, search=search,
    )


@router.post("/farmer/listings", response_model=FarmerListing, status_code=status.HTTP_201_CREATED)
def create_listing(body: ListingCreateIn, user: UserModel = Depends(farmer_only),
                   db: Session = Depends(get_db)) -> FarmerListing:
    """New listing owned by the caller; union defaults to the caller's own.

    Accepts the farmer dashboard's body too (available_qty_kg equal to quantity_kg,
    collection_point_id); unknown fields such as farmer_id or status are refused (422).
    """
    return farmer_listing_services.create_listing(db, user, body)


@router.get("/farmer/listings/{listing_id}", response_model=FarmerListing)
def read_my_listing(listing_id: UUID, user: UserModel = Depends(farmer_only),
                    db: Session = Depends(get_db)) -> FarmerListing:
    return farmer_listing_services.get_my_listing(db, user.user_id, listing_id)


@router.patch("/farmer/listings/{listing_id}", response_model=FarmerListing)
def update_listing(listing_id: UUID, body: ListingUpdateIn, user: UserModel = Depends(farmer_only),
                   db: Session = Depends(get_db)) -> FarmerListing:
    """Edit description, price, grade, dates, union, or the quantity still for sale.

    crop_id and selling_unit cannot be changed; photos are kept (they have their own endpoints).
    """
    return farmer_listing_services.update_listing(db, user, listing_id, body)


@router.post("/farmer/listings/{listing_id}/cancel", response_model=FarmerListing)
def cancel_listing(listing_id: UUID, body: Annotated[ReasonIn | None, Body()] = None,
                   user: UserModel = Depends(farmer_only), db: Session = Depends(get_db)) -> FarmerListing:
    """Soft-cancel: closes open negotiations, cancels pending offers and open sample requests."""
    return farmer_listing_services.cancel_listing(db, user, listing_id, body)


@router.delete("/farmer/listings/{listing_id}", response_model=FarmerListing)
def delete_listing(listing_id: UUID, user: UserModel = Depends(farmer_only),
                   db: Session = Depends(get_db)) -> FarmerListing:
    """The farmer dashboard's "delete": the same soft cancellation as POST .../cancel.

    The listing row, its photos, negotiations, offers, sample requests and orders are all kept;
    the listing leaves the marketplace and answers with status "cancelled".
    """
    return farmer_listing_services.cancel_listing(db, user, listing_id, None)


# ---------------------------------------------------------------------------
# photos (Milestone 4). Files are sent to the backend, which checks them and stores them in
# Supabase Storage with its own key; the browser never gets write access to Storage.
# ---------------------------------------------------------------------------
MAX_UPLOAD_REQUEST = MAX_PHOTO_BYTES + 64 * 1024  # the photo plus multipart overhead
E_NO_FILE = "Choose a photo to upload."
E_LENGTH = "The upload size is unknown. Please try again."

_UPLOAD_DOC = {
    "requestBody": {
        "required": True,
        "content": {"multipart/form-data": {"schema": {
            "type": "object", "required": ["file"],
            "properties": {"file": {"type": "string", "format": "binary"}},
        }}},
    }
}


@router.get("/farmer/listings/{listing_id}/photos", response_model=FarmerPhotoList)
def list_photos(listing_id: UUID, user: UserModel = Depends(farmer_only),
                db: Session = Depends(get_db)) -> FarmerPhotoList:
    """The listing's photos in display order (the first is the cover)."""
    return listing_photo_services.list_photos(db, user.user_id, listing_id)


@router.get("/farmer/listings/{listing_id}/photos/upload-policy", response_model=UploadPolicy)
def photo_upload_policy(listing_id: UUID, user: UserModel = Depends(farmer_only), db: Session = Depends(get_db),
                        storage: PhotoStorage | None = Depends(get_photo_storage)) -> UploadPolicy:
    """Upload authorization: may the caller add a photo to this listing now, and what is accepted."""
    return listing_photo_services.upload_policy(db, user.user_id, listing_id, storage)


@router.post("/farmer/listings/{listing_id}/photos", response_model=FarmerPhotoList,
             status_code=status.HTTP_201_CREATED, openapi_extra=_UPLOAD_DOC,
             responses={200: {"description": "The same picture was already on the listing; nothing new stored."}})
async def upload_photo(listing_id: UUID, request: Request, response: Response,
                       user: UserModel = Depends(farmer_only), db: Session = Depends(get_db),
                       storage: PhotoStorage | None = Depends(get_photo_storage)) -> FarmerPhotoList:
    """Add one photo (multipart field "file": JPEG, PNG or WebP, at most 5 MB, 6 per listing).

    201 with the listing's photos; 200 if this exact picture was already there.
    """
    if storage is None:
        raise listing_photo_services.storage_unavailable()
    length = request.headers.get("content-length", "")
    if not length.isdigit():
        raise HTTPException(status_code=status.HTTP_411_LENGTH_REQUIRED, detail=E_LENGTH)
    if int(length) > MAX_UPLOAD_REQUEST:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=E_TOO_LARGE)
    try:
        form = await request.form(max_files=1, max_fields=1)
    except (MultiPartException, AssertionError, ValueError):
        raise HTTPException(status_code=422, detail=E_NO_FILE) from None
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise HTTPException(status_code=422, detail=E_NO_FILE)
        data = await upload.read(MAX_UPLOAD_REQUEST + 1)
    finally:
        await form.close()
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=E_TOO_LARGE)
    try:
        image = clean_image(data)
    except ImageRejected as exc:
        code = status.HTTP_415_UNSUPPORTED_MEDIA_TYPE if str(exc) == E_TYPE else 422
        raise HTTPException(status_code=code, detail=str(exc)) from None
    photos, created = await run_in_threadpool(
        listing_photo_services.add_photo, db, user.user_id, listing_id, image, storage)
    if not created:
        response.status_code = status.HTTP_200_OK
    return photos


@router.delete("/farmer/listings/{listing_id}/photos/{media_id}", response_model=FarmerPhotoList)
def delete_photo(listing_id: UUID, media_id: UUID, user: UserModel = Depends(farmer_only),
                 db: Session = Depends(get_db),
                 storage: PhotoStorage | None = Depends(get_photo_storage)) -> FarmerPhotoList:
    """Remove one photo (the row, then its file); the remaining photos keep their order."""
    return listing_photo_services.delete_photo(db, user.user_id, listing_id, media_id, storage)


@router.put("/farmer/listings/{listing_id}/photos/order", response_model=FarmerPhotoList)
def reorder_photos(listing_id: UUID, body: PhotoOrderIn, user: UserModel = Depends(farmer_only),
                   db: Session = Depends(get_db)) -> FarmerPhotoList:
    """Set the display order: media_ids lists every photo once; the first becomes the cover."""
    return listing_photo_services.reorder_photos(db, user.user_id, listing_id, body)
