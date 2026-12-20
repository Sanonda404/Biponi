from typing import Literal

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.daily_update import DailyUpdateOut
from src.schemas.enums import UserRole
from src.services import daily_update_services

router = APIRouter(prefix="/api/farmer/daily-update", tags=["farmer daily update"])

farmer_only = require_roles(UserRole.FARMER)


@router.get("", response_model=DailyUpdateOut)
def read_daily_update(
    lang: Literal["bn", "en"] = "bn",
    user: UserModel = Depends(farmer_only),
    db: Session = Depends(get_db),
) -> DailyUpdateOut:
    """Offers, messages, notifications, bid answers and new buyer posts since the window start."""
    return daily_update_services.build_update(db, user, lang)
