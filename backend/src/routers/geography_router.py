from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.models.models import District, Division, Union, Upazila  # adjust import path if needed

router = APIRouter(prefix="/api/geography", tags=["geography"])


class DivisionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    bn: str


class DistrictOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    division_id: str
    name: str
    bn: str


class UpazilaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    code: str
    district_id: str
    name: str
    bn: str


class UnionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | str
    upazila_code: str
    name: str
    bn: str


class GeographyHierarchyOut(BaseModel):
    divisions: list[DivisionOut]
    districts: list[DistrictOut]
    upazilas: list[UpazilaOut]
    unions: list[UnionOut]


def _pick_attr(obj: Any, *names: str, default: Any = "") -> Any:
    for name in names:
        val = getattr(obj, name, None)
        if val is not None:
            return val
    return default


def _to_division_out(row: Any) -> DivisionOut:
    return DivisionOut(
        id=str(_pick_attr(row, "id", "division_id")),
        name=str(_pick_attr(row, "name", "name_en")),
        bn=str(_pick_attr(row, "bn", "name_bn")),
    )


def _to_district_out(row: Any) -> DistrictOut:
    return DistrictOut(
        id=str(_pick_attr(row, "id", "district_id")),
        division_id=str(_pick_attr(row, "division_id")),
        name=str(_pick_attr(row, "name", "name_en")),
        bn=str(_pick_attr(row, "bn", "name_bn")),
    )


def _to_upazila_out(row: Any) -> UpazilaOut:
    raw_id = str(_pick_attr(row, "id", "upazila_id"))
    raw_code = str(_pick_attr(row, "code", "upazila_code", default=raw_id))
    return UpazilaOut(
        id=raw_id,
        code=raw_code,
        district_id=str(_pick_attr(row, "district_id")),
        name=str(_pick_attr(row, "name", "name_en")),
        bn=str(_pick_attr(row, "bn", "name_bn")),
    )


def _to_union_out(row: Any) -> UnionOut:
    raw_id = _pick_attr(row, "id", "union_id")
    upazila_key = str(_pick_attr(row, "upazila_code", "upazila_id"))
    return UnionOut(
        id=raw_id if isinstance(raw_id, (int, str)) else str(raw_id),
        upazila_code=upazila_key,
        name=str(_pick_attr(row, "name", "name_en")),
        bn=str(_pick_attr(row, "bn", "name_bn")),
    )


@router.get("/hierarchy", response_model=GeographyHierarchyOut)
def get_geography_hierarchy(
    division_id: str | None = Query(default=None),
    district_id: str | None = Query(default=None),
    upazila_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> GeographyHierarchyOut:
    all_divisions = db.scalars(select(Division)).all()
    divisions = [_to_division_out(d) for d in all_divisions]

    all_districts = db.scalars(select(District)).all()
    districts = [
        _to_district_out(d)
        for d in all_districts
        if not division_id or str(_pick_attr(d, "division_id")) == division_id
    ]
    allowed_district_ids = {d.id for d in districts}

    all_upazilas = db.scalars(select(Upazila)).all()
    upazilas = [
        _to_upazila_out(u)
        for u in all_upazilas
        if str(_pick_attr(u, "district_id")) in allowed_district_ids
        and (not district_id or str(_pick_attr(u, "district_id")) == district_id)
    ]

    if upazila_id:
        selected = next((u for u in upazilas if u.id == upazila_id or u.code == upazila_id), None)
        allowed_upazila_keys = {selected.code, selected.id} if selected else set()
    else:
        allowed_upazila_keys = {u.code for u in upazilas} | {u.id for u in upazilas}

    all_unions = db.scalars(select(Union)).all()
    unions = [
        _to_union_out(un)
        for un in all_unions
        if str(_pick_attr(un, "upazila_code", "upazila_id")) in allowed_upazila_keys
    ]

    return GeographyHierarchyOut(
        divisions=divisions,
        districts=districts,
        upazilas=upazilas,
        unions=unions,
    )