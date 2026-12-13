"""Milestone 7 API: ratings, reviews, reputation and community badges.

Who may call what comes from the database role of the verified Firebase user:
  * writing (create, edit, photos, respond): farmers, buyers and drivers; whether the caller
    may write THIS review is decided by review_eligibility from the database;
  * reading reputation and reviews: any registered user, for people they can reach through
    a record they may see (reputation_query_services);
  * reporting: any registered user who can see the review, except its author;
  * moderation (/api/admin/...): the `admin` role only, which staff assign.
Request bodies forbid unknown fields, so rater, reviewed person, status or ratings can never
be sent. Responses never contain a phone number, Firebase UID or user_id.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from src.core.database import get_db
from src.core.security import get_current_user, require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.review import (
    CreateReviewIn,
    HideReviewIn,
    ModeratorReviewOut,
    OrderReviewsOut,
    ReportIn,
    ReportOut,
    ReportPage,
    ReportReceipt,
    ReportSummary,
    ReportStatus,
    ReputationOut,
    ResponseIn,
    RestoreReviewIn,
    ReviewContentIn,
    ReviewOut,
    ReviewPage,
    ReviewRole,
    ReviewSort,
)
from src.services import (
    reputation_query_services,
    review_media_services,
    review_moderation_services,
    review_services,
)
from src.services.image_files import E_TOO_LARGE, E_TYPE, MAX_PHOTO_BYTES, ImageRejected, clean_image
from src.services.listing_photo_services import storage_unavailable
from src.services.photo_storage import PhotoStorage, get_photo_storage

router = APIRouter(prefix="/api", tags=["reviews"])

reviewer_roles = require_roles(UserRole.FARMER, UserRole.BUYER, UserRole.DRIVER)
moderator = require_roles(UserRole.ADMIN)

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=50)]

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


# --- order review status ---------------------------------------------------
@router.get("/orders/{order_id}/reviews", response_model=OrderReviewsOut)
def order_reviews(order_id: UUID, user: UserModel = Depends(reviewer_roles),
                  db: Session = Depends(get_db)) -> OrderReviewsOut:
    """Who the caller (buyer, farmer or delivering driver of the order) can review, who they
    already reviewed, and why a review is not possible yet."""
    return review_services.order_reviews(db, user, order_id)


# --- reviews ---------------------------------------------------------------
@router.post("/reviews", response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
def create_review(body: CreateReviewIn, user: UserModel = Depends(reviewer_roles),
                  db: Session = Depends(get_db)) -> ReviewOut:
    """Review a participant of a delivered order (photos are added afterwards, one by one)."""
    return review_services.create_review(db, user, body)


@router.get("/reviews/mine", response_model=ReviewPage)
def my_reviews(page: PageNo = 1, page_size: PageSize = 10, user: UserModel = Depends(reviewer_roles),
               db: Session = Depends(get_db)) -> ReviewPage:
    """Reviews the caller wrote, newest first (hidden ones included, marked as hidden)."""
    return review_services.my_reviews(db, user, page=page, page_size=page_size)


@router.get("/reviews/{review_id}", response_model=ReviewOut)
def read_review(review_id: UUID, user: UserModel = Depends(get_current_user),
                db: Session = Depends(get_db)) -> ReviewOut:
    """One published review (a hidden one only for its author)."""
    return review_services.get_review(db, user, review_id)


@router.put("/reviews/{review_id}", response_model=ReviewOut)
def edit_review(review_id: UUID, body: ReviewContentIn, user: UserModel = Depends(reviewer_roles),
                db: Session = Depends(get_db)) -> ReviewOut:
    """The reviewer replaces the stars, title, comment and categories within 24 hours."""
    return review_services.edit_review(db, user, review_id, body)


@router.post("/reviews/{review_id}/response", response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
def respond(review_id: UUID, body: ResponseIn, user: UserModel = Depends(reviewer_roles),
            db: Session = Depends(get_db)) -> ReviewOut:
    """The reviewed person's one public response."""
    return review_services.respond(db, user, review_id, body)


@router.post("/reviews/{review_id}/reports", response_model=ReportReceipt, status_code=status.HTTP_201_CREATED)
def report_review(review_id: UUID, body: ReportIn, user: UserModel = Depends(get_current_user),
                  db: Session = Depends(get_db)) -> ReportReceipt:
    """Report a review to the moderators (once per person and review)."""
    return review_services.report_review(db, user, review_id, body)


@router.post("/reviews/{review_id}/photos", response_model=ReviewOut, status_code=status.HTTP_201_CREATED,
             openapi_extra=_UPLOAD_DOC)
async def upload_photo(review_id: UUID, request: Request, response: Response,
                       user: UserModel = Depends(reviewer_roles), db: Session = Depends(get_db),
                       storage: PhotoStorage | None = Depends(get_photo_storage)) -> ReviewOut:
    """Add one photo to the caller's review (multipart field "file": JPEG, PNG or WebP, at
    most 5 MB, 3 per review). 201 with the review; 200 if this exact picture was already there."""
    if storage is None:
        raise storage_unavailable()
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
    review, created = await run_in_threadpool(
        review_media_services.add_photo, db, user, review_id, image, storage)
    if not created:
        response.status_code = status.HTTP_200_OK
    return review


@router.delete("/reviews/{review_id}/photos/{media_id}", response_model=ReviewOut)
def delete_photo(review_id: UUID, media_id: UUID, user: UserModel = Depends(reviewer_roles),
                 db: Session = Depends(get_db),
                 storage: PhotoStorage | None = Depends(get_photo_storage)) -> ReviewOut:
    """Remove one photo from the caller's review (while it can still be changed)."""
    return review_media_services.delete_photo(db, user, review_id, media_id, storage)


# --- reputation --------------------------------------------------------------
def _subject(
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
    listing_id: UUID | None = None,
    order_id: UUID | None = None,
    role: ReviewRole | None = None,
    job_id: UUID | None = None,
    transport_offer_id: UUID | None = None,
) -> UUID:
    return reputation_query_services.resolve_subject(
        db, user, listing_id=listing_id, order_id=order_id, role=role, job_id=job_id,
        transport_offer_id=transport_offer_id)


@router.get("/reputation", response_model=ReputationOut)
def reputation(subject: UUID = Depends(_subject), user: UserModel = Depends(get_current_user),
               db: Session = Depends(get_db)) -> ReputationOut:
    """Average, count, star distribution, category averages, community badges and completed
    transactions of one person (yourself when nobody is named)."""
    return reputation_query_services.reputation(db, user, subject)


@router.get("/reputation/reviews", response_model=ReviewPage)
def reputation_reviews(
    subject: UUID = Depends(_subject),
    stars: Annotated[int | None, Query(ge=1, le=5)] = None,
    with_photos: bool = False,
    reviewer_role: ReviewRole | None = None,
    sort: ReviewSort = "newest",
    page: PageNo = 1,
    page_size: PageSize = 10,
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ReviewPage:
    """Published reviews about one person, newest first by default."""
    return reputation_query_services.review_list(
        db, user, subject, stars=stars, with_photos=with_photos, reviewer_role=reviewer_role, sort=sort,
        page=page, page_size=page_size)


# --- moderation (admin only) -------------------------------------------------
@router.get("/admin/review-reports", response_model=ReportPage)
def list_reports(
    status_: Annotated[ReportStatus | Literal["all"], Query(alias="status")] = "open",
    page: PageNo = 1,
    page_size: PageSize = 20,
    user: UserModel = Depends(moderator),
    db: Session = Depends(get_db),
) -> ReportPage:
    """Reported reviews, oldest first (status=open by default; status=all for every report)."""
    return review_moderation_services.list_reports(
        db, user, status=None if status_ == "all" else status_, page=page, page_size=page_size)


@router.get("/admin/review-reports/summary", response_model=ReportSummary)
def report_summary(user: UserModel = Depends(moderator), db: Session = Depends(get_db)) -> ReportSummary:
    """Counts for the moderation dashboard."""
    return review_moderation_services.report_summary(db)


@router.get("/admin/reviews/{review_id}", response_model=ModeratorReviewOut)
def moderator_review(review_id: UUID, user: UserModel = Depends(moderator),
                     db: Session = Depends(get_db)) -> ModeratorReviewOut:
    return review_moderation_services.get_review(db, user, review_id)


@router.post("/admin/reviews/{review_id}/hide", response_model=ModeratorReviewOut)
def hide_review(review_id: UUID, body: HideReviewIn, user: UserModel = Depends(moderator),
                db: Session = Depends(get_db)) -> ModeratorReviewOut:
    """Hide a review from every public view; it stops counting immediately."""
    return review_moderation_services.hide_review(db, user, review_id, body.reason)


@router.post("/admin/reviews/{review_id}/restore", response_model=ModeratorReviewOut)
def restore_review(review_id: UUID, body: RestoreReviewIn | None = None, user: UserModel = Depends(moderator),
                   db: Session = Depends(get_db)) -> ModeratorReviewOut:
    """Publish a hidden review again (optional {"reason": ...} for the history); it counts again
    immediately."""
    return review_moderation_services.restore_review(db, user, review_id, body.reason if body else None)


@router.post("/admin/review-reports/{report_id}/dismiss", response_model=ReportOut)
def dismiss_report(report_id: UUID, user: UserModel = Depends(moderator),
                   db: Session = Depends(get_db)) -> ReportOut:
    """Close a report without changing the review."""
    return review_moderation_services.dismiss_report(db, user, report_id)
