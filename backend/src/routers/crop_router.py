from typing import Optional
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.schemas.enums import CropCategory, CropDefaultUnit
from src.schemas.crop import Crop
from src.services.crop_services import list_all_crops

router = APIRouter(prefix="/api/crops", tags=["crops"])


@router.get("", response_model=list[Crop])
def get_crops(
    search: Optional[str] = Query(default=None, description="Search by English or Bangla name"),
    category: Optional[CropCategory] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[Crop]:
    crops = list_all_crops(db, search=search, category=category)
    return [Crop.model_validate(c) for c in crops]