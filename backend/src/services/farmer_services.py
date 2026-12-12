from fastapi import HTTPException
from sqlalchemy.orm import Session
from typing import List
from src.schemas.user import FarmerProfileCreate, FarmerProfile
from src.models.models import FarmerProfile as FarmerProfileModel, Listing as ListingModel
from src.schemas.listing import ListingCreate, Listing

def create_farmer_profile(payload: FarmerProfileCreate, db : Session)->FarmerProfile:
    # check existing profile
    existing = db.get(FarmerProfileModel, payload.user_id)
    # update
    if existing:
        # 2. Extract only the fields provided in the request
        update_data = payload.model_dump(exclude_unset=True)

        # 3. Update the SQLAlchemy model attributes dynamically
        for key, value in update_data.items():
            setattr(existing, key, value)

        # 4. Commit and refresh to get updated DB state
        db.commit()
        db.refresh(existing)
        return FarmerProfile.model_validate(existing)
    
    #create new profile
    new_profile = FarmerProfileModel(
        **payload.model_dump()
    )
        
    db.add(new_profile)
    db.commit()
    db.refresh(new_profile)
        
    return FarmerProfile.model_validate(new_profile)


def create_new_listing(payload: ListingCreate, db : Session)->Listing:
    #create new listing
    new_listing = ListingModel(
        **payload.model_dump()
    )

    db.add(new_listing)
    db.commit()
    db.refresh(new_listing)

    return Listing.model_validate(new_listing)


def get_listings_by_farmer(farmer_id: str, db: Session) -> List[Listing]:
    listings = db.query(ListingModel).filter(ListingModel.farmer_id == farmer_id).all()
    return [Listing.model_validate(listing) for listing in listings]

def update_existing_listing(farmer_id: str, listing_id: str, payload: ListingCreate, db: Session) -> Listing:
    # Fetch the existing listing
    existing_listing = db.query(ListingModel).filter(
        ListingModel.farmer_id == farmer_id,
        ListingModel.listing_id == listing_id
    ).first()

    if not existing_listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    # Update the fields provided in the payload
    update_data = payload.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(existing_listing, key, value)

    db.commit()
    db.refresh(existing_listing)

    return Listing.model_validate(existing_listing)