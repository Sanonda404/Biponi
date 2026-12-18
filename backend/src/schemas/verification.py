"""Individual farmers and registered farms, and their district-agent verification (migration 017).

Two things are kept apart everywhere:
  * Biponi verification: a district agent reviewed the account (verification_status, and the
    users.is_verified badge flag that follows it);
  * registration numbers a farm gives (DLS, DoF, trade licence, ...): recorded as given.
    Biponi cannot check them with the issuing office, so the API never calls them
    "government verified".
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

SellerType = Literal["individual", "farm"]
FarmType = Literal["crop", "poultry", "dairy", "livestock", "fish", "mixed", "other"]
VerificationStatus = Literal["pending", "under_review", "info_required", "verified", "rejected", "suspended"]
RegistrationKind = Literal[
    "dls_farm", "dof_hatchery", "dof_fish_farm", "trade_licence", "tin", "bin",
    "rjsc", "cooperative", "farmer_card", "other",
]
DocumentKind = Literal["certificate", "trade_licence", "farm_photo", "other"]

SELLER_TYPES: tuple[str, ...] = ("individual", "farm")
FARM_TYPES: tuple[str, ...] = ("crop", "poultry", "dairy", "livestock", "fish", "mixed", "other")
STATUSES: tuple[str, ...] = ("pending", "under_review", "info_required", "verified", "rejected", "suspended")

# Which registrations apply to whom. Bangladesh has no single farm number:
#   DLS (Department of Livestock Services) registers poultry, dairy, cattle, goat and sheep farms;
#   DoF (Department of Fisheries) registers hatcheries (Fish Hatchery Act 2010) and fish farms;
#   crop farms have no general DAE farm registration; the DAE Farmer Card is for individuals.
#   Trade licence, TIN, BIN, RJSC and cooperative registration are business registrations any
#   farm may hold. None is compulsory to open a Biponi account.
BUSINESS_KINDS: tuple[str, ...] = ("trade_licence", "tin", "bin", "rjsc", "cooperative", "other")
FARM_KINDS: dict[str, tuple[str, ...]] = {
    "crop": BUSINESS_KINDS,
    "poultry": ("dls_farm", *BUSINESS_KINDS),
    "dairy": ("dls_farm", *BUSINESS_KINDS),
    "livestock": ("dls_farm", *BUSINESS_KINDS),
    "fish": ("dof_hatchery", "dof_fish_farm", *BUSINESS_KINDS),
    "mixed": ("dls_farm", "dof_hatchery", "dof_fish_farm", *BUSINESS_KINDS),
    "other": ("dls_farm", "dof_hatchery", "dof_fish_farm", *BUSINESS_KINDS),
}
INDIVIDUAL_KINDS: tuple[str, ...] = ("farmer_card", "trade_licence", "other")

Text = Annotated[str, StringConstraints(strip_whitespace=True)]


def allowed_kinds(seller_type: str, farm_type: str | None) -> tuple[str, ...]:
    if seller_type == "farm":
        return FARM_KINDS.get(farm_type or "other", FARM_KINDS["other"])
    return INDIVIDUAL_KINDS


class RegistrationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: RegistrationKind
    number: Text = Field(min_length=1, max_length=60)
    issuing_authority: Text | None = Field(None, max_length=150)
    issued_on: date | None = None
    expires_on: date | None = None

    @model_validator(mode="after")
    def _dates(self) -> "RegistrationIn":
        if self.issued_on and self.expires_on and self.expires_on < self.issued_on:
            raise ValueError("The expiry date cannot be before the issue date.")
        if self.issuing_authority == "":
            self.issuing_authority = None
        return self


class FarmDetailsIn(BaseModel):
    """What a registered farm tells Biponi about itself."""

    model_config = ConfigDict(extra="forbid")

    farm_name: Text = Field(min_length=2, max_length=150)
    farm_type: FarmType
    farm_type_other: Text | None = Field(None, max_length=80)
    farm_address: Text = Field(min_length=3, max_length=500)
    representative_title: Text | None = Field(None, max_length=80)

    @model_validator(mode="after")
    def _other(self) -> "FarmDetailsIn":
        if self.farm_type == "other" and not self.farm_type_other:
            raise ValueError("Describe the type of farm.")
        if self.farm_type != "other":
            self.farm_type_other = None
        return self


class SellerApplicationIn(BaseModel):
    """The seller part of a farmer's registration, and of later corrections."""

    model_config = ConfigDict(extra="forbid")

    seller_type: SellerType = "individual"
    farm: FarmDetailsIn | None = None
    registrations: list[RegistrationIn] = Field(default_factory=list, max_length=10)
    farming_notes: Text | None = Field(None, max_length=2000)

    @model_validator(mode="after")
    def _consistent(self) -> "SellerApplicationIn":
        if self.seller_type == "farm" and self.farm is None:
            raise ValueError("A registered farm needs its farm details.")
        if self.seller_type == "individual" and self.farm is not None:
            raise ValueError("Farm details are only for registered farms.")
        allowed = allowed_kinds(self.seller_type, self.farm.farm_type if self.farm else None)
        seen: set[tuple[str, str]] = set()
        for reg in self.registrations:
            if reg.kind not in allowed:
                raise ValueError(f"This registration ({reg.kind}) does not apply to this account type.")
            key = (reg.kind, reg.number.lower())
            if key in seen:
                raise ValueError("The same registration number is listed twice.")
            seen.add(key)
        if self.farming_notes == "":
            self.farming_notes = None
        return self


class UpgradeToFarmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    farm: FarmDetailsIn
    registrations: list[RegistrationIn] = Field(default_factory=list, max_length=10)

    @field_validator("registrations")
    @classmethod
    def _unique(cls, value: list[RegistrationIn]) -> list[RegistrationIn]:
        keys = [(r.kind, r.number.lower()) for r in value]
        if len(keys) != len(set(keys)):
            raise ValueError("The same registration number is listed twice.")
        return value


# ---------------------------------------------------------------------------
# decisions
# ---------------------------------------------------------------------------
AgentAction = Literal["start_review", "request_info", "approve", "reject"]
AdminAction = Literal["start_review", "request_info", "approve", "reject", "suspend", "reinstate"]


class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: AdminAction
    # shown to the applicant (required to reject, ask for information or suspend)
    message: Text | None = Field(None, max_length=1000)
    # internal: other agents and admins only
    note: Text | None = Field(None, max_length=2000)


class NoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: Text = Field(min_length=1, max_length=2000)


class ReassignIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # None hands the review back to the account's own district
    district_id: int | None = Field(None, gt=0)
    reason: Text = Field(min_length=3, max_length=500)


# ---------------------------------------------------------------------------
# responses
# ---------------------------------------------------------------------------
class RegistrationOut(BaseModel):
    registration_id: UUID
    kind: str
    number: str
    issuing_authority: str | None = None
    issued_on: date | None = None
    expires_on: date | None = None
    expired: bool = False
    # Always False: Biponi cannot confirm numbers with the issuing office (see module docstring).
    confirmed_by_issuer: bool = False


class DocumentOut(BaseModel):
    document_id: UUID
    kind: str
    label: str | None = None
    mime_type: str
    size_bytes: int
    registration_id: UUID | None = None
    created_at: datetime
    # short-lived signed API path; PDFs download, photos open inline
    url: str
    download_url: str


class EventOut(BaseModel):
    action: str
    from_status: str | None = None
    to_status: str | None = None
    actor_role: str
    actor_name: str | None = None
    message: str | None = None
    # only in agent and admin views
    note: str | None = None
    created_at: datetime


class PlaceOut(BaseModel):
    district_id: int | None = None
    district_en: str | None = None
    district_bn: str | None = None
    upazila_en: str | None = None
    upazila_bn: str | None = None
    union_en: str | None = None
    union_bn: str | None = None


class ApplicationSummary(BaseModel):
    user_id: UUID
    full_name: str
    phone: str
    seller_type: SellerType
    farm_name: str | None = None
    farm_type: str | None = None
    status: VerificationStatus
    is_verified: bool
    place: PlaceOut
    review_district_id: int | None = None
    reviewing_district_en: str | None = None
    submitted_at: datetime | None = None
    updated_at: datetime | None = None
    documents: int = 0
    expired_registrations: int = 0


class ApplicationDetail(ApplicationSummary):
    preferred_language: str | None = None
    land_size_decimal: float | None = None
    main_crops: list[str] = []
    farming_notes: str | None = None
    farm_type_other: str | None = None
    farm_address: str | None = None
    representative_title: str | None = None
    message: str | None = None
    registrations: list[RegistrationOut] = []
    documents_list: list[DocumentOut] = []
    history: list[EventOut] = []
    member_since: datetime | None = None
    listings_total: int = 0
    orders_total: int = 0
    # what the viewer may do now
    actions: list[str] = []


class MyVerification(BaseModel):
    seller_type: SellerType
    status: VerificationStatus
    is_verified: bool
    message: str | None = None
    farm_name: str | None = None
    farm_type: str | None = None
    farm_type_other: str | None = None
    farm_address: str | None = None
    representative_title: str | None = None
    farming_notes: str | None = None
    registrations: list[RegistrationOut] = []
    documents: list[DocumentOut] = []
    history: list[EventOut] = []
    can_edit: bool
    can_resubmit: bool
    can_upgrade: bool
    max_documents: int


class ApplicationPage(BaseModel):
    items: list[ApplicationSummary]
    total: int
    page: int
    page_size: int


class DistrictStat(BaseModel):
    district_id: int
    district_en: str
    district_bn: str
    pending: int
    verified: int
    rejected: int
    has_agent: bool


class VerificationStats(BaseModel):
    individual_total: int
    farm_total: int
    by_status: dict[str, int]
    verified_individuals: int
    verified_farms: int
    districts: list[DistrictStat]
