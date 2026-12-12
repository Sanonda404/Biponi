from pydantic import BaseModel, Field
from datetime import datetime
from src.schemas.enums import(
    GroupDealDealType,
    GroupDealMemberStatus,
    GroupDealStatus
)
from decimal import Decimal
from uuid import UUID

class GroupDealCreate(BaseModel):
    """Payload to insert into `group_deals`."""
    created_by: UUID
    deal_type: GroupDealDealType | None = None
    crop_id: int | None = None
    input_id: int | None = None
    district_id: int | None = None
    target_qty: Decimal | None = Field(None, max_digits=12, decimal_places=2, gt=0)
    unit_price: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    deadline: datetime | None = None
    status: GroupDealStatus | None = GroupDealStatus.FORMING

class GroupDeal(BaseModel):
    """Row of `group_deals` (PK: group_deal_id)."""
    group_deal_id: UUID
    deal_type: GroupDealDealType | None = None
    crop_id: int | None = None
    input_id: int | None = None
    created_by: UUID
    district_id: int | None = None
    target_qty: Decimal | None = None
    current_qty: Decimal | None = None
    unit_price: Decimal | None = None
    deadline: datetime | None = None
    status: GroupDealStatus | None = None

class GroupDealMemberCreate(BaseModel):
    """Payload to insert into `group_deal_members`."""
    group_deal_id: UUID
    user_id: UUID
    committed_qty: Decimal | None = Field(None, max_digits=10, decimal_places=2, gt=0)
    status: GroupDealMemberStatus | None = GroupDealMemberStatus.JOINED

class GroupDealMember(BaseModel):
    """Row of `group_deal_members` (PK: group_deal_id, user_id)."""
    group_deal_id: UUID
    user_id: UUID
    committed_qty: Decimal | None = None
    status: GroupDealMemberStatus | None = None
    joined_at: datetime | None = None
