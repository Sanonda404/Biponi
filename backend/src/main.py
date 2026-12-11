from fastapi import FastAPI, APIRouter

app = FastAPI(
    title="Biponi Backend API",
)

router = APIRouter()


@router.get("/health", tags=["Health Check"])
def health_check():
    return {"status": "ok"}


app.include_router(router)