"""The signed-in user's own home location (Milestone 4)."""

from pydantic import BaseModel, ConfigDict, Field

from src.schemas.marketplace import ListingLocation

_ID = Field(gt=0, le=2_147_483_647)


class MyLocationIn(BaseModel):
    """district -> upazila -> union; all three are required and must belong together."""

    model_config = ConfigDict(extra="forbid")

    district_id: int = _ID
    upazila_id: int = _ID
    union_id: int = _ID


class MyLocation(BaseModel):
    """null location: not set yet."""

    location: ListingLocation | None = None
