from typing import Optional

from sqlalchemy import asc, or_, select
from sqlalchemy.orm import Session

from src.models.models import Crop
from src.schemas.enums import CropCategory
from src.services.listing_services import _escape_like, in_group, normalize_search


def list_all_crops(
    db: Session,
    *,
    search: Optional[str] = None,
    category: Optional[CropCategory] = None,
    group: Optional[str] = None,
) -> list[Crop]:
    """Return the crops exactly as stored (read only), ordered alphabetically by English name.

    search matches the English or the Bangla name: case-insensitive, Unicode NFC-normalised
    (Bangla typed with a nukta finds the stored precomposed letter), whitespace collapsed,
    and % / _ are literal characters, not wildcards.
    """
    stmt = select(Crop)

    if category is not None:
        stmt = stmt.where(Crop.category == category)
    if group is not None:
        stmt = stmt.where(in_group(group))

    term = normalize_search(search)
    if term:
        pattern = f"%{_escape_like(term)}%"
        stmt = stmt.where(
            or_(
                Crop.name_en.ilike(pattern, escape="\\"),
                Crop.name_bn.ilike(pattern, escape="\\"),
            )
        )

    stmt = stmt.order_by(asc(Crop.name_en), asc(Crop.crop_id))
    return list(db.scalars(stmt).all())
