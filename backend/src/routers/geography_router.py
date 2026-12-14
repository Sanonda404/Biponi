from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.models.models import District, Division, Union, Upazila

router = APIRouter(prefix="/api/geography", tags=["geography"])


class DivisionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | str
    en: str
    bn: str


class DistrictOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | str
    division_id: int | str
    en: str
    bn: str


class UpazilaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | str
    district_id: int | str
    en: str
    bn: str


class UnionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | str
    upazila_id: int | str
    en: str
    bn: str


def _pick(obj: Any, *names: str, default: Any = "") -> Any:
    for name in names:
        val = getattr(obj, name, None)
        if val is not None:
            return val
    return default


def _to_id(val: Any) -> int | str:
    return val if isinstance(val, int) and not isinstance(val, bool) else str(val)


def _coerce_param(col: Any, raw: str) -> Any:
    try:
        py_type = col.type.python_type
    except Exception:
        py_type = str
    if py_type is int and raw.isdigit():
        return int(raw)
    return raw


@router.get("/divisions", response_model=list[DivisionOut])
def get_divisions(db: Session = Depends(get_db)) -> list[DivisionOut]:
    rows = db.scalars(select(Division)).all()
    return [
        DivisionOut(
            id=_to_id(_pick(r, "id", "division_id")),
            en=str(_pick(r, "en", "name", "name_en")),
            bn=str(_pick(r, "bn", "name_bn", "name")),
        )
        for r in rows
    ]


@router.get("/districts", response_model=list[DistrictOut])
def get_districts(
    division_id: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
) -> list[DistrictOut]:
    fk_col = getattr(District, "division_id", None) or getattr(District, "division")
    rows = db.scalars(select(District).where(fk_col == _coerce_param(fk_col, division_id))).all()
    return [
        DistrictOut(
            id=_to_id(_pick(r, "id", "district_id")),
            division_id=_to_id(_pick(r, "division_id", "division", default=division_id)),
            en=str(_pick(r, "en", "name", "name_en")),
            bn=str(_pick(r, "bn", "name_bn", "name")),
        )
        for r in rows
    ]


@router.get("/upazilas", response_model=list[UpazilaOut])
def get_upazilas(
    district_id: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
) -> list[UpazilaOut]:
    fk_col = getattr(Upazila, "district_id", None) or getattr(Upazila, "district")
    rows = db.scalars(select(Upazila).where(fk_col == _coerce_param(fk_col, district_id))).all()
    return [
        UpazilaOut(
            id=_to_id(_pick(r, "id", "upazila_id")),
            district_id=_to_id(_pick(r, "district_id", "district", default=district_id)),
            en=str(_pick(r, "en", "name", "name_en")),
            bn=str(_pick(r, "bn", "name_bn", "name")),
        )
        for r in rows
    ]


@router.get("/unions", response_model=list[UnionOut])
def get_unions(
    upazila_id: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
) -> list[UnionOut]:
    fk_col = getattr(Union, "upazila_id", None) or getattr(Union, "upazila")
    rows = db.scalars(select(Union).where(fk_col == _coerce_param(fk_col, upazila_id))).all()
    return [
        UnionOut(
            id=_to_id(_pick(r, "id", "union_id")),
            upazila_id=_to_id(_pick(r, "upazila_id", "upazila", default=upazila_id)),
            en=str(_pick(r, "en", "name", "name_en")),
            bn=str(_pick(r, "bn", "name_bn", "name")),
        )
        for r in rows
    ]