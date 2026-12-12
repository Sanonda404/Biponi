from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import select
from src.schemas.user import UserCreate
from src.models.models import User as UserModel

def create_new_user(db: Session, payload: UserCreate):
    existing = db.scalar(select(UserModel).where(UserModel.phone == payload.phone))
    if existing:
        raise HTTPException(
            status_code=409,
            detail="User already exists with this phone number"
        )
    
    #create new user
    new_user = UserModel(
        **payload.model_dump()
    )
    
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    
    return new_user