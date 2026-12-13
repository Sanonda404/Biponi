"""Ratings, reviews and community trust (Milestone 7, migration 006).

Request bodies forbid unknown fields: a client can never send rater_id, ratee_id, status,
avg_rating or similar. Who writes a review, about whom and for which transaction is always
worked out by the server from the verified token and the database.

Responses never contain a phone number, Firebase UID or user_id (the rule of every public
profile in Biponi). People appear as name, role and identity-verification flag only.
Community badges are reputation earned from reviews and are reported separately from
`is_verified`, which is identity verification and is never changed by reviews.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from src.schemas.trade import Dec, Page

# Limits, mirrored by the CHECK constraints of migration 006.
MAX_TITLE = 80
MAX_COMMENT = 2000
MAX_RESPONSE = 1000
MAX_REPORT_DETAILS = 1000
MAX_HIDE_REASON = 500
MAX_REVIEW_PHOTOS = 3
EDIT_WINDOW_HOURS = 24

ReviewRole = Literal["farmer", "buyer", "driver"]
Category = Literal[
    "crop_quality", "product_freshness", "quantity_accuracy", "packaging", "communication",
    "payment_reliability", "order_coordination", "professionalism",
    "punctuality", "product_handling", "delivery_reliability",
]
ReportReason = Literal["fake", "abusive", "spam", "irrelevant", "misleading_photographs", "other"]
ModerationAction = Literal["hide", "restore"]
ReportStatus = Literal["open", "dismissed", "actioned"]
BadgeType = Literal["trusted_farmer", "trusted_buyer", "reliable_driver"]
ReviewSort = Literal["newest", "highest", "lowest"]

BADGE_EXPLANATION = (
    "This badge is earned through successful transactions and positive reviews from other Biponi users. "
    "It represents community trust, not identity or document verification."
)


def _clean(value: str | None) -> str | None:
    """Trim; an empty or blank optional text is treated as absent."""
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def _required(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("This field cannot be empty.")
    return cleaned


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=5000)


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# requests
# ---------------------------------------------------------------------------
class ReviewContentIn(_In):
    """What the reviewer writes. Sent whole when creating and when editing (every field is
    validated again on an edit)."""

    score: int = Field(ge=1, le=5)
    title: str | None = Field(default=None, max_length=MAX_TITLE * 2)
    comment: str | None = Field(default=None, max_length=MAX_COMMENT * 2)
    # Stars per category, e.g. {"crop_quality": 5}. Which categories fit depends on who is
    # reviewing whom; the server rejects the others. Omit a category to leave it unrated.
    categories: dict[Category, int] = Field(default_factory=dict, max_length=11)

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        value = _clean(value)
        if value is not None and len(value) > MAX_TITLE:
            raise ValueError(f"The title can be at most {MAX_TITLE} characters.")
        return value

    @field_validator("comment")
    @classmethod
    def _comment(cls, value: str | None) -> str | None:
        value = _clean(value)
        if value is not None and len(value) > MAX_COMMENT:
            raise ValueError(f"The review can be at most {MAX_COMMENT} characters.")
        return value

    @field_validator("categories")
    @classmethod
    def _scores(cls, value: dict[str, int]) -> dict[str, int]:
        for score in value.values():
            if not isinstance(score, int) or isinstance(score, bool) or not 1 <= score <= 5:
                raise ValueError("Each category is rated with 1 to 5 stars.")
        return value


class CreateReviewIn(ReviewContentIn):
    """The transaction and the person to review. order_id names a transaction the caller
    took part in; ratee_role says which other participant is reviewed. job_id is required
    when the driver is involved (either side) and must be the completed delivery that
    carried the order. The server checks every part against the database."""

    order_id: UUID
    ratee_role: ReviewRole
    job_id: UUID | None = None


class ResponseIn(_In):
    text: str = Field(min_length=1, max_length=MAX_RESPONSE * 2)

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        value = _required(value)
        if len(value) > MAX_RESPONSE:
            raise ValueError(f"A response can be at most {MAX_RESPONSE} characters.")
        return value


class ReportIn(_In):
    reason: ReportReason
    details: str | None = Field(default=None, max_length=MAX_REPORT_DETAILS * 2)

    @field_validator("details")
    @classmethod
    def _details(cls, value: str | None) -> str | None:
        value = _clean(value)
        if value is not None and len(value) > MAX_REPORT_DETAILS:
            raise ValueError(f"Details can be at most {MAX_REPORT_DETAILS} characters.")
        return value


class HideReviewIn(_In):
    reason: str = Field(min_length=1, max_length=MAX_HIDE_REASON * 2)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        value = _required(value)
        if len(value) > MAX_HIDE_REASON:
            raise ValueError(f"The reason can be at most {MAX_HIDE_REASON} characters.")
        return value


class RestoreReviewIn(_In):
    """Optional note for the moderation history when a review is published again."""

    reason: str | None = Field(default=None, max_length=MAX_HIDE_REASON * 2)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str | None) -> str | None:
        value = _clean(value)
        if value is not None and len(value) > MAX_HIDE_REASON:
            raise ValueError(f"The reason can be at most {MAX_HIDE_REASON} characters.")
        return value


# ---------------------------------------------------------------------------
# responses
# ---------------------------------------------------------------------------
class Reviewer(_Out):
    """Public identity of a participant: never phone, Firebase UID or user_id."""

    full_name: str
    role: ReviewRole | None
    is_verified: bool  # identity verification (staff), not community reputation


class CategoryScoreOut(_Out):
    category: Category
    score: int


class ReviewPhotoOut(_Out):
    media_id: UUID
    url: str
    position: int
    content_type: str
    byte_size: int


class ReviewResponseOut(_Out):
    text: str
    responded_at: datetime


class ReviewPermissions(_Out):
    can_edit: bool = False
    can_add_photos: bool = False
    can_respond: bool = False
    can_report: bool = False
    edit_deadline: datetime | None = None  # only for the reviewer


class ReviewOut(_Out):
    review_id: UUID
    score: int
    title: str | None
    comment: str | None
    categories: list[CategoryScoreOut]
    photos: list[ReviewPhotoOut]
    reviewer: Reviewer
    reviewee: Reviewer
    # Every review is written by a participant of a delivered transaction the server checked.
    verified_transaction: bool
    created_at: datetime
    edited_at: datetime | None
    response: ReviewResponseOut | None
    # Only for the reviewer, the reviewed person and moderators:
    order_id: UUID | None = None
    job_id: UUID | None = None
    status: Literal["published", "hidden"] | None = None
    is_mine: bool = False
    is_about_me: bool = False
    permissions: ReviewPermissions = Field(default_factory=ReviewPermissions)


class ModerationEventOut(_Out):
    action: ModerationAction
    reason: str | None
    moderator: str  # moderator's name
    created_at: datetime


class ModerationInfo(_Out):
    hidden_at: datetime | None
    hidden_reason: str | None
    hidden_by: str | None  # moderator's name
    history: list[ModerationEventOut] = Field(default_factory=list)  # oldest first, append-only


class ModeratorReviewOut(ReviewOut):
    moderation: ModerationInfo


class ParticipantOut(_Out):
    """One person the caller can (or could) review for an order."""

    role: ReviewRole
    full_name: str
    is_verified: bool
    avg_rating: Dec | None = None
    job_id: UUID | None = None
    state: Literal["can_review", "reviewed", "not_yet", "closed"]
    reason: str | None = None  # why not, in plain words
    my_review_id: UUID | None = None


class OrderReviewsOut(_Out):
    """Review status of one order for the caller (buyer, farmer or delivering driver)."""

    order_id: UUID
    order_status: str
    my_role: ReviewRole
    reviewable: bool
    reason: str | None = None
    participants: list[ParticipantOut]
    reviews_written: int
    reviews_possible: int
    categories: dict[ReviewRole, list[Category]]  # what fits when reviewing each role


class BadgeOut(_Out):
    badge_type: BadgeType
    earned_at: datetime
    review_count: int
    average_rating: Dec
    counterparty_count: int
    explanation: str = BADGE_EXPLANATION


class ReputationOut(_Out):
    full_name: str
    role: ReviewRole | None
    is_verified: bool  # identity verification, shown apart from community badges
    member_since: datetime | None
    average_rating: Dec | None
    review_count: int
    distribution: dict[int, int]  # stars -> number of reviews, always keys 1..5
    category_averages: dict[str, Dec]
    photo_review_count: int
    completed_transactions: int
    badges: list[BadgeOut]
    is_me: bool


class ReviewPage(Page[ReviewOut]):
    pass


class ReportOut(_Out):
    report_id: UUID
    reason: ReportReason
    details: str | None
    status: ReportStatus
    created_at: datetime
    resolved_at: datetime | None
    reporter: Reviewer
    review: ModeratorReviewOut


class ReportPage(Page[ReportOut]):
    pass


class ReportSummary(_Out):
    total: int
    open: int
    actioned: int
    dismissed: int
    hidden_reviews: int


class ReportReceipt(_Out):
    report_id: UUID
    status: ReportStatus
    created_at: datetime
