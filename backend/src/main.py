from fastapi import FastAPI, APIRouter
from src.routers.auth_router import router as auth_router

app = FastAPI(
    title="Biponi Backend API",
)

router = APIRouter()


@router.get("/health", tags=["Health Check"])
def health_check():
    return {"status": "ok"}


app.include_router(router)
app.include_router(auth_router)