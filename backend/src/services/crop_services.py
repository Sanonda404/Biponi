from typing import Optional
from sqlalchemy import asc, or_, select
from sqlalchemy.orm import Session

from src.models.models import Crop
from src.schemas.enums import CropCategory


def list_all_crops(
    db: Session,
    *,
    search: Optional[str] = None,
    category: Optional[CropCategory] = None,
) -> list[Crop]:
    """Return all crops ordered alphabetically by English name."""
    stmt = select(Crop)

    if category is not None:
        stmt = stmt.where(Crop.category == category)

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Crop.name_en.ilike(pattern),
                Crop.name_bn.ilike(pattern),
            )
        )

    stmt = stmt.order_by(asc(Crop.name_en), asc(Crop.crop_id))
    return list(db.scalars(stmt).all())