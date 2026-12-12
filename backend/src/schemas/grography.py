from pydantic import BaseModel, Field
from typing import Any

class DivisionCreate(BaseModel):
    """Payload to insert into `divisions`."""
    division_id: int
    name_en: str = Field(max_length=80)
    name_bn: str = Field(max_length=80)
    geom: dict[str, Any] | None = None


class Division(BaseModel):
    """Row of `divisions` (PK: division_id)."""
    division_id: int
    name_en: str
    name_bn: str
    geom: dict[str, Any] | None = None

class DistrictCreate(BaseModel):
    """Payload to insert into `districts`."""
    district_id: int
    division_id: int
    name_en: str = Field(max_length=80)
    name_bn: str = Field(max_length=80)
    geom: dict[str, Any] | None = None

class District(BaseModel):
    """Row of `districts` (PK: district_id)."""
    district_id: int
    division_id: int
    name_en: str
    name_bn: str
    geom: dict[str, Any] | None = None

class UpazilaCreate(BaseModel):
    """Payload to insert into `upazilas`."""
    upazila_id: int
    district_id: int
    name_en: str = Field(max_length=80)
    name_bn: str = Field(max_length=80)
    geom: dict[str, Any] | None = None

class Upazila(BaseModel):
    """Row of `upazilas` (PK: upazila_id)."""
    upazila_id: int
    district_id: int
    name_en: str
    name_bn: str
    geom: dict[str, Any] | None = None

class UnionCreate(BaseModel):
    """Payload to insert into `unions`."""
    union_id: int
    upazila_id: int
    name_en: str = Field(max_length=80)
    name_bn: str = Field(max_length=80)
    geom: dict[str, Any] | None = None

class Union(BaseModel):
    """Row of `unions` (PK: union_id)."""
    union_id: int
    upazila_id: int
    name_en: str
    name_bn: str
    geom: dict[str, Any] | None = None

class GeoPoint(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)

    def to_wkt(self) -> str:
        """For INSERT ... ST_GeogFromText(%s)."""
        return f"SRID=4326;POINT({self.lng} {self.lat})"
