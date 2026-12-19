"""The crop catalogue (read only): GET /api/crops.

The one crop endpoint for every caller: the farmer dashboard (listing form and listings page),
the CropPicker, the intelligence crop selector and the buyer marketplace filters. Crops are
returned exactly as stored in the database (real crop_id, English and Bangla names, category,
unit, season). Nothing here creates, renames or renumbers a crop.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user
from src.models.models import User
from src.schemas.crop import Crop
from src.schemas.enums import CropCategory
from src.schemas.marketplace import MAX_SEARCH_LENGTH
from src.services.crop_services import list_all_crops

router = APIRouter(prefix="/api/crops", tags=["crops"])


@router.get("", response_model=list[Crop])
def get_crops(
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH,
                                   description="Search the English or Bangla name")] = None,
    search: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH,
                                        description="Same as q (the farmer dashboard's name for it)")] = None,
    category: CropCategory | None = None,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[Crop]:
    """Every crop (any registered user), alphabetically by English name.

    q (or search) matches the English or Bangla name: case-insensitive, Unicode-normalised,
    with % and _ taken literally. category narrows to one database category.
    """
    crops = list_all_crops(db, search=q if q is not None else search, category=category)
    return [Crop.model_validate(c) for c in crops]
