from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import select, func, cast, String, and_
from src.core.database import get_db
from typing import List
from src.core.database import get_db
from src.schemas.listing import ListingCreate, Listing
from src.core.security import get_current_user
from src.services.farmer_services import (
    create_new_listing,
    get_listings_by_farmer,
    update_existing_listing,
    get_dashboard_summary,
    _enum_val
)
from src.schemas.farmer_dashboard import (
    FarmerDashboardResponse,
)
from src.schemas.user import User

router = APIRouter(tags=["farmers"], prefix="/api/farmers")

@router.get("/dashboard", response_model=FarmerDashboardResponse)
def get_farmer_dashboard(
    current_user: User = Depends(get_current_user),  # replace with your auth dependency
    db: Session = Depends(get_db),
) -> FarmerDashboardResponse:
    # Enforce farmer role (adjust to your UserRole enum if needed)
    if _enum_val(current_user.role) != "farmer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only farmers can access the farmer dashboard.",
        )

    farmer_id = current_user.user_id
    return get_dashboard_summary(farmer_id, current_user, db)

    
@router.post("/listings", response_model=Listing)
def create_listing(payload: ListingCreate, db: Session = Depends(get_db)):
    return create_new_listing(payload, db)

@router.get("/{farmer_id}/listings", response_model=List[Listing])
def get_listings(farmer_id: str, db: Session = Depends(get_db)):
    return get_listings_by_farmer(farmer_id, db)

@router.patch("/{farmer_id}/listings/{listing_id}", response_model=Listing)
def update_listing(farmer_id: str, listing_id: str, payload: ListingCreate, db: Session = Depends(get_db)):
    return update_existing_listing(farmer_id, listing_id, payload, db)