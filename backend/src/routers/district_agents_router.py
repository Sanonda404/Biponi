from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

# Replace with your actual auth/db dependencies
from src.core.security import get_current_agent, get_db, require_admin, require_roles
from src.models.models import User
from src.models.district_agents import DistrictAgent
from src.schemas.enums import UserRole
from src.schemas.district_agent import (
    DistrictAgentCreate,
    DistrictAgentResponse,
    FarmerMessageCreate,
    FarmerMessageReply,
    FarmerMessageResponse,
    FarmerSummaryResponse,
    ListingReviewRequest,
    ListingReviewResponse,
    MessageStatus,
    AgentActivityItem,
    AgentOverview,
    VerificationRejectRequest,
)
from src.schemas.district_agent import PendingListingResponse
from src.services import district_agent_services as service
from src.services import agent_provisioning, sample_delivery_services
from src.schemas.sample_delivery import AgentSampleOut, SampleDriverIn, SampleStageIn

router = APIRouter(prefix="/api/district-agents", tags=["District Agents"])

# Messages to the district agent come from farmers (farmer_messages.farmer_id).
# Pending farmers may still reach their district agent (help messages, my district).
farmers_only = require_roles(UserRole.FARMER, allow_pending=True)


@router.post(
    "/",
    response_model=DistrictAgentResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_agent_endpoint(
    payload: DistrictAgentCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    # Integration (Lamia, 17 Dec): the same checks as the admin workspace's POST /api/admin/agents
    # (valid district and phone, no duplicate phone or UID, never an existing non-agent account)
    # and the agent's users row (role agent) is created or linked too. Here the Firebase UID is
    # given by the caller; the admin workspace looks it up or creates it in Firebase instead.
    return agent_provisioning.create_agent(db, admin, name=payload.name, phone_number=payload.phone_number,
                                           district_id=payload.district_id, firebase_uid=payload.firebase_uid,
                                           provider=None)


@router.get("/me", response_model=DistrictAgentResponse)
def get_my_agent_profile(
    current_user: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service._build_agent_response(db, current_user)


@router.get("/farmers", response_model=list[FarmerSummaryResponse])
def get_district_farmers_endpoint(
    verified_only: bool | None = Query(default=None),
    current_agent: DistrictAgentResponse = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.list_district_farmers(db, current_agent, verified_only=verified_only)


@router.post("/farmers/{farmer_id}/verify", response_model=FarmerSummaryResponse)
def verify_farmer_endpoint(
    farmer_id: UUID,
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.verify_farmer(db, current_agent, farmer_id)


@router.get("/buyers", response_model=list[FarmerSummaryResponse])
def get_district_buyers_endpoint(
    verified_only: bool | None = Query(default=None),
    current_agent: DistrictAgentResponse = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.list_district_buyers(db, current_agent, verified_only=verified_only)


@router.post("/buyers/{buyer_id}/verify", response_model=FarmerSummaryResponse)
def verify_buyer_endpoint(
    buyer_id: UUID,
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.verify_buyer(db, current_agent, buyer_id)


@router.post("/accounts/{user_id}/reject")
def reject_verification_endpoint(
    user_id: UUID,
    body: VerificationRejectRequest,
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.reject_verification(db, current_agent, user_id, body.reason)


@router.get("/overview", response_model=AgentOverview)
def agent_overview_endpoint(
    agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    """The agent's dashboard: their district's farmers, posts and help requests (counted)."""
    return service.agent_overview(db, agent)


@router.get("/activity", response_model=list[AgentActivityItem])
def agent_activity_endpoint(
    limit: int = Query(default=50, ge=1, le=200),
    agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    """This agent's own listing decisions and replies to farmers, newest first."""
    return service.agent_activity(db, agent, limit=limit)


@router.get("/listings/pending", response_model=list[PendingListingResponse])
def get_pending_listings_endpoint(
    current_user: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.list_pending_listings_for_agent(db, current_user)


@router.get("/listings/{listing_id}", response_model=PendingListingResponse)
def agent_listing_endpoint(
    listing_id: UUID,
    agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    """One post of a farmer in the agent's district (any state), with its photos."""
    return service.agent_listing(db, agent, listing_id)


@router.post("/listings/{listing_id}/review", response_model=ListingReviewResponse)
def review_listing_endpoint(
    listing_id: UUID,
    payload: ListingReviewRequest,
    current_agent : DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.review_listing(
        db=db,
        agent=current_agent,
        listing_id=listing_id,
        new_status=payload.status,
        reject_reason=payload.reject_reason,
    )


@router.post(
    "/messages",
    response_model=FarmerMessageResponse,
    status_code=status.HTTP_201_CREATED,
)
def send_farmer_message_endpoint(
    payload: FarmerMessageCreate,
    current_user: User = Depends(farmers_only),
    db: Session = Depends(get_db),
):
    return service.create_farmer_message(db, current_user, payload)


@router.get("/messages/mine", response_model=list[FarmerMessageResponse])
def get_my_messages_endpoint(
    current_user: User = Depends(farmers_only),
    db: Session = Depends(get_db),
):
    return service.list_my_farmer_messages(db, current_user)


@router.get("/messages/inbox", response_model=list[FarmerMessageResponse])
def get_agent_inbox_endpoint(
    status_filter: MessageStatus | None = Query(default=None, alias="status"),
    agent : DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.list_agent_messages(db, agent, status_filter=status_filter)


@router.post("/messages/{message_id}/reply", response_model=FarmerMessageResponse)
def reply_to_message_endpoint(
    message_id: UUID,
    payload: FarmerMessageReply,
    agent : DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return service.reply_to_farmer_message(db, agent, message_id, payload)

@router.get("/my-district", response_model=DistrictAgentResponse | None)
def get_my_district_agent_endpoint(
    current_user: User = Depends(farmers_only),
    db: Session = Depends(get_db),
):
    return service.get_farmer_district_agent(db, current_user)


# --- Admins: the review queue of every district ---------------------------------------------
# Districts without an agent (or whose agent is away) would otherwise keep new listings hidden
# from buyers indefinitely. Same rules as an agent's review, without the district limit.

@router.get(
    "/admin/listings/pending",
    response_model=list[PendingListingResponse],
    dependencies=[Depends(require_admin)],
)
def admin_pending_listings_endpoint(
    district_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
):
    return service.list_pending_listings_for_admin(db, district_id=district_id)


@router.post(
    "/admin/listings/{listing_id}/review",
    response_model=ListingReviewResponse,
)
def admin_review_listing_endpoint(
    listing_id: UUID,
    payload: ListingReviewRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.admin_review_listing(
        db=db,
        listing_id=listing_id,
        new_status=payload.status,
        reject_reason=payload.reject_reason,
        admin=admin,  # recorded on the listing and in the audit trail
    )


# --- Sample deliveries by a company-provided driver (migration 017) ---------------------------

@router.get("/samples", response_model=list[AgentSampleOut])
def list_district_samples_endpoint(
    status_filter: str | None = Query(default=None, alias="status"),
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return sample_delivery_services.list_agent_samples(db, current_agent, status_filter)


@router.put("/samples/{sample_id}/driver", response_model=AgentSampleOut)
def assign_sample_driver_endpoint(
    sample_id: UUID,
    body: SampleDriverIn,
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return sample_delivery_services.assign_driver(db, current_agent, sample_id, body)


@router.post("/samples/{sample_id}/stage", response_model=AgentSampleOut)
def update_sample_stage_endpoint(
    sample_id: UUID,
    body: SampleStageIn,
    current_agent: DistrictAgent = Depends(get_current_agent),
    db: Session = Depends(get_db),
):
    return sample_delivery_services.update_stage(db, current_agent, sample_id, body)
