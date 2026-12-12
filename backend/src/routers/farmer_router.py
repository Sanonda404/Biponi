from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List
from src.core.database import get_db
from src.schemas.user import FarmerProfileCreate, FarmerProfile
from src.schemas.listing import ListingCreate, Listing
from src.services.farmer_services import (
    create_farmer_profile, 
    create_new_listing,
    get_listings_by_farmer,
    update_existing_listing
)

router = APIRouter(tags=["farmers"], prefix="/api/farmers")

@router.post("/profile", response_model=FarmerProfile)
def create_profile(payload: FarmerProfileCreate, db: Session = Depends(get_db)):
    return create_farmer_profile(payload, db)


@router.post("/listings", response_model=Listing)
def create_listing(payload: ListingCreate, db: Session = Depends(get_db)):
    return create_new_listing(payload, db)

@router.get("/{farmer_id}/listings", response_model=List[Listing])
def get_listings(farmer_id: str, db: Session = Depends(get_db)):
    return get_listings_by_farmer(farmer_id, db)

@router.patch("/{farmer_id}/listings/{listing_id}", response_model=Listing)
def update_listing(farmer_id: str, listing_id: str, payload: ListingCreate, db: Session = Depends(get_db)):
    return update_existing_listing(farmer_id, listing_id, payload, db)