"""The signed-in user's own settings that Milestone 4 needs: home location.

Options for the three dropdowns come from GET /api/locations (listing_router).
"""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user
from src.models.models import User as UserModel
from src.schemas.location import MyLocation, MyLocationIn
from src.services import location_services

router = APIRouter(prefix="/api/me", tags=["me"])


@router.get("/location", response_model=MyLocation)
def read_my_location(user: UserModel = Depends(get_current_user), db: Session = Depends(get_db)) -> MyLocation:
    """The caller's union, upazila and district (null until set)."""
    return location_services.get_my_location(db, user)


@router.put("/location", response_model=MyLocation)
def update_my_location(body: MyLocationIn, user: UserModel = Depends(get_current_user),
                       db: Session = Depends(get_db)) -> MyLocation:
    """Set the caller's own home union; the district and upazila must contain it (else 422)."""
    return location_services.set_my_location(db, user, body)
