"""Location choices for registration: division -> district -> upazila -> union.

GET /api/geography/hierarchy answers in one small response, from the real geography tables:
  divisions  all of them
  districts  all of them, each with its division_id (so the form can find a district's
             division, and the division list filters districts)
  upazilas   only those of `district_id`, when given
  unions     only those of `upazila_id`, when given (it must be in `district_id`)

The cascading GET /divisions, /districts?division_id=, /upazilas?district_id= and
/unions?upazila_id= (one level per request, as {id, <parent>_id, en, bn}) answer from the same
tables, for clients that load one level at a time.

Ids are the database ids the registration API stores. Only id and name columns are read
(never the boundary polygons), so the answer stays small and fast. Any verified Firebase
sign-in may ask, registered or not: registration needs it before the account exists.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import FirebaseIdentity, verify_firebase_token
from src.models.models import District, Division, Union, Upazila

router = APIRouter(prefix="/api/geography", tags=["geography"])

PositiveId = Annotated[int | None, Query(gt=0, le=2_147_483_647)]


class GeoPlace(BaseModel):
    id: int
    name_en: str
    name_bn: str


class GeoDistrict(GeoPlace):
    division_id: int


class GeoUpazila(GeoPlace):
    district_id: int


class GeoUnion(GeoPlace):
    upazila_id: int


class GeographyHierarchyOut(BaseModel):
    divisions: list[GeoPlace]
    districts: list[GeoDistrict]
    upazilas: list[GeoUpazila] = []
    unions: list[GeoUnion] = []


@router.get("/hierarchy", response_model=GeographyHierarchyOut)
def get_geography_hierarchy(
    response: Response,
    district_id: PositiveId = None,
    upazila_id: PositiveId = None,
    _identity: FirebaseIdentity = Depends(verify_firebase_token),
    db: Session = Depends(get_db),
) -> GeographyHierarchyOut:
    divisions = db.execute(
        select(Division.division_id, Division.name_en, Division.name_bn).order_by(Division.name_en)
    ).all()
    districts = db.execute(
        select(District.district_id, District.division_id, District.name_en, District.name_bn)
        .order_by(District.name_en)
    ).all()
    upazilas = []
    if district_id is not None:
        upazilas = db.execute(
            select(Upazila.upazila_id, Upazila.district_id, Upazila.name_en, Upazila.name_bn)
            .where(Upazila.district_id == district_id)
            .order_by(Upazila.name_en)
        ).all()
    unions = []
    if upazila_id is not None and any(u.upazila_id == upazila_id for u in upazilas):
        unions = db.execute(
            select(Union.union_id, Union.upazila_id, Union.name_en, Union.name_bn)
            .where(Union.upazila_id == upazila_id)
            .order_by(Union.name_en)
        ).all()
    # Reference data that changes only when the geography tables are reloaded.
    response.headers["Cache-Control"] = "private, max-age=3600"
    return GeographyHierarchyOut(
        divisions=[GeoPlace(id=d.division_id, name_en=d.name_en, name_bn=d.name_bn) for d in divisions],
        districts=[GeoDistrict(id=d.district_id, division_id=d.division_id, name_en=d.name_en, name_bn=d.name_bn)
                   for d in districts],
        upazilas=[GeoUpazila(id=u.upazila_id, district_id=u.district_id, name_en=u.name_en, name_bn=u.name_bn)
                  for u in upazilas],
        unions=[GeoUnion(id=u.union_id, upazila_id=u.upazila_id, name_en=u.name_en, name_bn=u.name_bn)
                for u in unions],
    )


# ---------------------------------------------------------------------------
# One level at a time ({id, en, bn} and the parent's id), same rules as /hierarchy
# ---------------------------------------------------------------------------
RequiredId = Annotated[int, Query(gt=0, le=2_147_483_647)]
Identity = Annotated[FirebaseIdentity, Depends(verify_firebase_token)]


class PlaceItem(BaseModel):
    id: int
    en: str
    bn: str


class DistrictItem(PlaceItem):
    division_id: int


class UpazilaItem(PlaceItem):
    district_id: int


class UnionItem(PlaceItem):
    upazila_id: int


@router.get("/divisions", response_model=list[PlaceItem])
def get_divisions(response: Response, _identity: Identity, db: Session = Depends(get_db)) -> list[PlaceItem]:
    rows = db.execute(select(Division.division_id, Division.name_en, Division.name_bn).order_by(Division.name_en)).all()
    response.headers["Cache-Control"] = "private, max-age=3600"
    return [PlaceItem(id=r.division_id, en=r.name_en, bn=r.name_bn) for r in rows]


@router.get("/districts", response_model=list[DistrictItem])
def get_districts(response: Response, division_id: RequiredId, _identity: Identity,
                  db: Session = Depends(get_db)) -> list[DistrictItem]:
    rows = db.execute(
        select(District.district_id, District.division_id, District.name_en, District.name_bn)
        .where(District.division_id == division_id).order_by(District.name_en)
    ).all()
    response.headers["Cache-Control"] = "private, max-age=3600"
    return [DistrictItem(id=r.district_id, division_id=r.division_id, en=r.name_en, bn=r.name_bn) for r in rows]


@router.get("/upazilas", response_model=list[UpazilaItem])
def get_upazilas(response: Response, district_id: RequiredId, _identity: Identity,
                 db: Session = Depends(get_db)) -> list[UpazilaItem]:
    rows = db.execute(
        select(Upazila.upazila_id, Upazila.district_id, Upazila.name_en, Upazila.name_bn)
        .where(Upazila.district_id == district_id).order_by(Upazila.name_en)
    ).all()
    response.headers["Cache-Control"] = "private, max-age=3600"
    return [UpazilaItem(id=r.upazila_id, district_id=r.district_id, en=r.name_en, bn=r.name_bn) for r in rows]


@router.get("/unions", response_model=list[UnionItem])
def get_unions(response: Response, upazila_id: RequiredId, _identity: Identity,
               db: Session = Depends(get_db)) -> list[UnionItem]:
    rows = db.execute(
        select(Union.union_id, Union.upazila_id, Union.name_en, Union.name_bn)
        .where(Union.upazila_id == upazila_id).order_by(Union.name_en)
    ).all()
    response.headers["Cache-Control"] = "private, max-age=3600"
    return [UnionItem(id=r.union_id, upazila_id=r.upazila_id, en=r.name_en, bn=r.name_bn) for r in rows]
