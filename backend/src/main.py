import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, APIRouter
from fastapi.middleware.cors import CORSMiddleware

from src.core.config import get_config
from src.core.database import Base, engine
from src.core.errors import UnhandledErrorMiddleware
from src.core.schema_check import log_schema_status
from src.core.firebase import FirebaseConfigurationError, get_firebase_app
from src.routers.auth_router import router as auth_router
from src.routers.listing_router import router as listing_router
from src.routers.farmer_router import router as farmer_router
from src.routers.crop_router import router as crop_router
from src.routers.me_router import router as me_router
from src.routers.trade_router import router as trade_router
from src.routers.transport_router import router as transport_router
from src.routers.intelligence_router import router as intelligence_router
from src.routers.tracking_router import router as tracking_router
from src.routers.review_router import router as review_router
from src.routers.group_buy_sell_router import router as group_deals_router
from src.routers.geography_router import router as geography_router
from src.routers.farmer_listing_router import router as farmer_listing_router

from src.routers.farmer_assistant_router import router as farmer_assistant_router


from src.routers.payment_router import router as payment_router
from src.routers.wallet_router import router as wallet_router
from src.routers.finance_admin_router import router as finance_admin_router
from src.routers.buy_requests_router import router as buy_requests_router
from src.routers.district_agents_router import router as agent_router
from src.routers.admin_router import disputes_router, router as admin_router
from src.routers.media_router import router as media_router
from src.routers.verification_router import router as verification_router

logger = logging.getLogger(__name__)
config = get_config()


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        get_firebase_app()
    except FirebaseConfigurationError as exc:
        # Keep the API up (health checks, public routes); authenticated routes answer 503.
        logger.error("Firebase Admin is not configured; authentication is disabled: %s", exc)
    # Read-only: logs any table or column the code uses that the database lacks.
    log_schema_status(engine, Base.metadata)
    # Chat photos and voice messages, post videos and verification documents need storage that
    # outlives a request. Say so at startup instead of failing on every upload.
    if config.media_unavailable_reason:
        logger.error("Media uploads are OFF: %s.", config.media_unavailable_reason)
    elif config.MEDIA_STORAGE == "local":
        logger.info("Media files are stored on this server's disk (development mode).")
    yield


app = FastAPI(
    title="Biponi Backend API",
    lifespan=lifespan,
)

# Added first, so it runs INSIDE CORSMiddleware (the last one added is the outermost):
# an unexpected error still reaches the browser as a readable 500 with CORS headers.
app.add_middleware(UnhandledErrorMiddleware)

# Bearer tokens travel in the Authorization header, not cookies, so credentials are
# not needed; origins are always an explicit list.
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

router = APIRouter()


@router.get("/health", tags=["Health Check"])
def health_check():
    return {"status": "ok"}


app.include_router(router)
app.include_router(auth_router)
app.include_router(listing_router)
# One owner per route (no method + path is registered twice):
#   crop_router            GET /api/crops (read-only catalogue)
#   farmer_router          GET /api/farmer/dashboard
#   farmer_listing_router  /api/farmer/listings... (list, create, edit, cancel/delete, photos)
#   trade_router           negotiations, offers, orders, samples
#   me_router              /api/me/location
#   transport_router       /api/driver/..., /api/transport/..., /api/orders/{id}/transport,
#                          /api/notifications... (Milestone 5)
#   intelligence_router    /api/intelligence/... (Milestone 6, read-only aggregations)
#   tracking_router        /api/transport/jobs/{id}/tracking..., /api/orders/{id}/delivery-location
#                          (Milestone 6 live tracking and delivery point)
#   review_router          /api/reviews..., /api/orders/{id}/reviews, /api/reputation...,
#                          /api/admin/review... (Milestone 7 ratings, reviews, trust)
#   payment_router         /api/payments..., /api/orders/{id}/payment(s)..., /api/orders/{id}/cod...,
#                          /api/orders/{id}/confirm-receipt, /api/orders/{id}/refund-requests
#   wallet_router          /api/wallet... (farmer and driver earnings, payout number, withdrawals)
#   finance_admin_router   /api/admin/finance... (migration 009 payments, COD, refunds, payouts)
#   buy_requests_router    /api/buy-requests... (buyer crop requests, farmer crops and bids)
app.include_router(farmer_router)
app.include_router(crop_router)
app.include_router(trade_router)
app.include_router(me_router)
app.include_router(transport_router)
app.include_router(intelligence_router)
app.include_router(tracking_router)
app.include_router(review_router)
app.include_router(group_deals_router)
app.include_router(geography_router)
app.include_router(farmer_listing_router)

app.include_router(farmer_assistant_router)


app.include_router(payment_router)
app.include_router(wallet_router)
app.include_router(finance_admin_router)
app.include_router(buy_requests_router)
app.include_router(agent_router)
app.include_router(admin_router)
app.include_router(disputes_router)
app.include_router(media_router)
app.include_router(verification_router)  # migration 017: seller verification
