from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from src.core.database import get_db
from src.schemas.user import UserCreate
from src.models.models import User as UserModel
from src.services.user_services import create_new_user

router = APIRouter(tags=["auth"], prefix="/api/auth")

@router.post("/signup")
async def farmer_signup(payload: UserCreate, db: Session = Depends(get_db)):
    return await create_new_user(db, payload)