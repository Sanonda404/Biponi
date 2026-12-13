from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user
from src.models.models import User
from src.schemas.farmer_dashboard import FarmerDashboardResponse
from src.services.farmer_services import _enum_val, get_dashboard_summary

# The farmer dashboard summary. Listing management (GET/POST /api/farmer/listings,
# PATCH/DELETE /api/farmer/listings/{id}, cancel and photos) lives in farmer_listing_router,
# the single implementation shared with the Milestone 4 listing components.
router = APIRouter(tags=["farmers"], prefix="/api/farmer")


@router.get("/dashboard", response_model=FarmerDashboardResponse)
def get_farmer_dashboard(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FarmerDashboardResponse:
    if _enum_val(current_user.role) != "farmer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only farmers can access the farmer dashboard.",
        )

    farmer_id = current_user.user_id
    return get_dashboard_summary(farmer_id, current_user, db)
