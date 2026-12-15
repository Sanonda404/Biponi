"""Group Deals: farmers pool produce behind one listing, buyers pool demand for one.

Every rule is enforced here, on the server (migration 007 only stores the rows):

* A FARMER starts a selling group only for their OWN listing (one per listing).
  A BUYER starts a buying group only on ANOTHER farmer's listing, and joins it with their
  own quantity and maximum price.
* Only the group's creator invites people and approves or declines requests.
* Members accept or decline their own invitation and withdraw their own request or
  membership. Nobody can change another person's membership any other way.
* The group quantity (cur_qty) is ALWAYS the sum of JOINED members' quantities, recounted
  inside the same transaction that changes a member, while the group row is locked
  (SELECT ... FOR UPDATE: group first, then member, so concurrent changes queue instead of
  losing an update). A join that would pass max_qty (or, for buying groups, the listing's
  available stock) is refused.
* Only a listing's owner sets its minimum price (listing_price_limits).
* Previews are computed here in Python and change nothing. NOTHING in Group Deals changes a
  listing's asking price: previews only warn when a price condition is not met; the listing
  owner decides.

Group Deals use listings sold by the kilogram only: quantities are kilograms.

People are invited by phone number or from the "near you" list. Membership lists show names
and phone numbers only to the group's creator (everyone else sees only their own membership);
the "near you" list never shows phone numbers. GET /my lists the caller's own groups and
open groups near them.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Optional
from uuid import UUID

from sqlalchemy import and_, exists, func, not_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.models import (
    GroupBuy,
    GroupBuyMember,
    GroupSell,
    GroupSellMember,
    Listing,
    ListingPriceLimit,
    Order,
    Upazila,
    User,
)
from src.schemas.enums import ListingStatus, NotificationType, SellingUnit, UserRole
from src.schemas.group_buy_sell import (
    GroupBuyCreate,
    GroupBuyDetailOut,
    GroupBuyMemberInvite,
    GroupBuyMemberOut,
    GroupBuyMemberRequest,
    GroupBuyOut,
    GroupBuyPreviewOut,
    GroupBuyUpdate,
    GroupDealSummaryOut,
    GroupMemberStatus,
    GroupSellCreate,
    GroupSellDetailOut,
    GroupSellMemberInvite,
    GroupSellMemberOut,
    GroupSellMemberRequest,
    GroupSellOut,
    GroupSellPreviewOut,
    GroupSellUpdate,
    GroupRelationship,
    GroupStatus,
    ListingPriceLimitOut,
    ListingPriceLimitUpsert,
    MemberAction,
    MyGroupsFilter,
    NearMemberOut,
)
from src.services.notification_services import notify
from src.services.trade_common import (
    conflict,
    db_clock,
    forbidden,
    format_kg,
    invalid,
    not_found,
    write_transaction,
)

# ---------------------------------------------------------------------------
# Messages (short English sentences; the frontend translates them)
# ---------------------------------------------------------------------------
E_GROUP = "This group was not found."
E_MEMBER = "This member was not found in the group."
E_LISTING = "This listing was not found."
E_SELL_ROLE = "Only farmers can start or join a selling group."
E_BUY_ROLE = "Only buyers can start or join a buying group."
E_NOT_OWN_LISTING = "You can start a selling group only for your own listing."
E_OWN_LISTING = "You cannot start a buying group on your own listing."
E_LISTING_UNAVAILABLE = "This listing is not available for group deals."
E_KG_ONLY = "Group deals are only for listings sold by the kilogram."
E_SELL_EXISTS = "This listing already has a selling group."
E_BUY_EXISTS = "You already have an open buying group for this listing."
E_CREATOR_ONLY = "Only the group creator can do this."
E_NOT_OPEN = "This group is not taking new members."
E_FINAL = "This group is finished and can no longer be changed."
E_STATUS_STEP = "This group status change is not allowed: {old} → {new}."
E_CREATOR_MEMBER = "You created this group, so you are already part of it."
E_CREATOR_LEAVES = "The group creator cannot leave: cancel the group instead."
E_ALREADY_MEMBER = "This person is already in the group."
E_YOU_ARE_MEMBER = "You are already in this group."
E_INVITED_ALREADY = "This person has already been invited."
E_REQUESTED_ALREADY = "This person has asked to join: approve their request instead."
E_ACCEPT_INVITATION = "You have been invited to this group: accept the invitation instead."
E_INVITE_ROLE_SELL = "Only farmers can be invited to a selling group."
E_INVITE_ROLE_BUY = "Only buyers can be invited to a buying group."
E_PERSON = "This person was not found."
E_PHONE_SELL = "No farmer with this phone number is registered on Biponi."
E_PHONE_BUY = "No buyer with this phone number is registered on Biponi."
E_NOT_YOURS = "You can change only your own membership."
E_MEMBER_STEP = "This change is not possible for this membership now. Refresh to see its current state."
E_MAX_QTY = "This would take the group past its maximum quantity: {n} kg."
E_MAX_BELOW_CURRENT = "The maximum cannot be below the group's current quantity: {n} kg."
E_STOCK = "This would take the group past the listing's available quantity: {n} kg."
E_INITIAL_OVER_MAX = "Your own quantity cannot be more than the group maximum."
E_ORDER = "Link an order of yours for this listing."
E_ORDER_LINKED = "This order is already linked to another group."
E_PRICE_LIMIT_OWNER = "Only the listing's farmer can set its minimum price."
E_NO_LOCATION = "Set your upazila in your account first."
E_NEAR_ROLE = "Group deals are for farmers and buyers."

FINAL_STATUSES = {GroupStatus.FULFILLED.value, GroupStatus.CANCELLED.value}
# The creator moves a group open <-> closed, and from either to fulfilled or cancelled.
GROUP_TRANSITIONS = {
    GroupStatus.OPEN.value: {GroupStatus.CLOSED.value, GroupStatus.FULFILLED.value, GroupStatus.CANCELLED.value},
    GroupStatus.CLOSED.value: {GroupStatus.OPEN.value, GroupStatus.FULFILLED.value, GroupStatus.CANCELLED.value},
}

INVITED, REQUESTED, JOINED = GroupMemberStatus.INVITED.value, GroupMemberStatus.REQUESTED.value, GroupMemberStatus.JOINED.value
DECLINED, WITHDRAWN = GroupMemberStatus.DECLINED.value, GroupMemberStatus.WITHDRAWN.value

# Who may move a membership from one state to another (PATCH .../members/{id}/status).
MEMBER_TRANSITIONS = {
    "creator": {
        (REQUESTED, JOINED),    # approve a request
        (REQUESTED, DECLINED),  # decline a request
        (JOINED, DECLINED),     # remove a member
        (INVITED, WITHDRAWN),   # take back an invitation
    },
    "self": {
        (INVITED, JOINED),      # accept an invitation
        (INVITED, DECLINED),    # decline an invitation
        (REQUESTED, WITHDRAWN),  # withdraw a request
        (JOINED, WITHDRAWN),    # leave the group
    },
}

NEAR_MEMBERS_LIMIT = 100
ZERO = Decimal("0")


@dataclass(frozen=True)
class _Kind:
    """What differs between selling and buying groups; everything else is shared."""

    ref_type: str
    group: Any
    member: Any
    member_key: str
    qty: str
    price: str
    role: UserRole
    role_error: str
    invite_role_error: str
    phone_error: str
    noun: str

    def member_id(self, row: Any) -> UUID:
        return getattr(row, self.member_key)

    def member_filter(self, group_id: UUID, user_id: UUID):
        return (self.member.group_id == group_id, getattr(self.member, self.member_key) == user_id)


SELL = _Kind("group_sell", GroupSell, GroupSellMember, "farmer_id", "committed_qty_kg", "offered_min_price",
             UserRole.FARMER, E_SELL_ROLE, E_INVITE_ROLE_SELL, E_PHONE_SELL, "selling group")
BUY = _Kind("group_buy", GroupBuy, GroupBuyMember, "buyer_id", "qty_kg", "offered_max_price",
            UserRole.BUYER, E_BUY_ROLE, E_INVITE_ROLE_BUY, E_PHONE_BUY, "buying group")


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _role(user: User) -> str:
    return getattr(user.role, "value", user.role)


def _value(value: Any) -> Any:
    return getattr(value, "value", value)


def _require_role(user: User, kind: _Kind) -> None:
    if _role(user) != kind.role.value:
        raise forbidden(kind.role_error)


def _blank_to_none(value: Optional[str]) -> Optional[str]:
    return value or None


def _group(db: Session, kind: _Kind, group_id: UUID, *, lock: bool = False) -> Any:
    stmt = select(kind.group).where(kind.group.group_id == group_id)
    if lock:
        stmt = stmt.with_for_update()
    row = db.scalar(stmt)
    if row is None:
        raise not_found(E_GROUP)
    return row


def _member(db: Session, kind: _Kind, group_id: UUID, user_id: UUID, *, lock: bool = False) -> Any:
    stmt = select(kind.member).where(*kind.member_filter(group_id, user_id))
    if lock:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def _joined(db: Session, kind: _Kind, group_id: UUID) -> list[Any]:
    return list(db.scalars(
        select(kind.member).where(kind.member.group_id == group_id, kind.member.status == JOINED)
    ))


def _recount(db: Session, kind: _Kind, group: Any) -> None:
    """cur_qty = sum of JOINED members, recomputed from the rows (never adjusted by +/-)."""
    db.flush()
    total = db.scalar(
        select(func.coalesce(func.sum(getattr(kind.member, kind.qty)), 0))
        .where(kind.member.group_id == group.group_id, kind.member.status == JOINED)
    )
    group.cur_qty = Decimal(total)


def _listing(db: Session, listing_id: UUID) -> Listing:
    listing = db.get(Listing, listing_id)
    if listing is None:
        raise not_found(E_LISTING)
    return listing


def _check_listing_open(db: Session, listing: Listing) -> None:
    status = _value(listing.status) or ListingStatus.ACTIVE.value
    expired = listing.expires_at is not None and listing.expires_at <= db_clock(db)
    if status != ListingStatus.ACTIVE.value or expired or (listing.available_qty_kg or ZERO) <= 0:
        raise conflict(E_LISTING_UNAVAILABLE)
    if (_value(listing.selling_unit) or SellingUnit.KG.value) != SellingUnit.KG.value:
        raise invalid(E_KG_ONLY)


def _check_capacity(db: Session, kind: _Kind, group: Any, adding: Decimal) -> None:
    """Refuse a join that would pass the group maximum or, for a buying group, the stock."""
    total = (group.cur_qty or ZERO) + adding
    if group.max_qty is not None and total > group.max_qty:
        raise conflict(E_MAX_QTY.format(n=format_kg(group.max_qty)))
    if kind is BUY:
        available = _listing(db, group.listing_id).available_qty_kg or ZERO
        if total > available:
            raise conflict(E_STOCK.format(n=format_kg(available)))


def _notify(db: Session, kind: _Kind, group: Any, user_ids: list[UUID], title: str, actor: UUID) -> None:
    notify(db, user_ids, type=NotificationType.GROUP_DEAL, title=title,
           body=f"{kind.noun.capitalize()}", ref_type=kind.ref_type, ref_id=group.group_id, exclude=actor)


def _group_out(kind: _Kind, row: Any):
    return (GroupSellOut if kind is SELL else GroupBuyOut).model_validate(row)


def _member_out(db: Session, kind: _Kind, row: Any):
    """A membership with the member's name and phone (callers decide who may see it)."""
    out = (GroupSellMemberOut if kind is SELL else GroupBuyMemberOut).model_validate(row)
    person = db.get(User, kind.member_id(row))
    if person is not None:
        out.full_name = person.full_name
        out.phone_number = person.phone
    return out


def _phone_candidates(raw: str) -> list[str]:
    """The spellings a Bangladeshi number may be stored under (+8801.., 8801.., 01..)."""
    cleaned = re.sub(r"[\s\-()]+", "", raw.strip())
    candidates = {cleaned}
    if cleaned.startswith("+880") and len(cleaned) > 4:
        candidates.add("0" + cleaned[4:])
    elif cleaned.startswith("880") and len(cleaned) > 3:
        candidates.add("0" + cleaned[3:])
        candidates.add("+" + cleaned)
    elif cleaned.startswith("01") and len(cleaned) == 11:
        candidates.add("+88" + cleaned)
        candidates.add("88" + cleaned)
    return [c for c in candidates if c]


def _invitee_by_phone(db: Session, kind: _Kind, phone: str) -> UUID:
    """The registered member of the right role with this phone. A wrong role answers exactly
    like an unknown number, so the lookup reveals nothing about anyone else's account."""
    person = db.scalar(select(User).where(User.phone.in_(_phone_candidates(phone))))
    if person is None or _role(person) != kind.role.value:
        raise not_found(kind.phone_error)
    return person.user_id


def _commit_or_conflict(db: Session, work, duplicate: str):
    """Run `work` in one transaction; a unique-key race becomes 409 `duplicate`."""
    try:
        with write_transaction(db):
            result = work()
    except IntegrityError:
        raise conflict(duplicate) from None
    return result


# ---------------------------------------------------------------------------
# create
# ---------------------------------------------------------------------------
def create_group_sell(payload: GroupSellCreate, user: User, db: Session) -> GroupSellOut:
    _require_role(user, SELL)

    def work():
        listing = _listing(db, payload.listing_id)
        if listing.farmer_id != user.user_id:
            raise forbidden(E_NOT_OWN_LISTING)
        _check_listing_open(db, listing)
        if db.scalar(select(GroupSell.group_id).where(GroupSell.listing_id == listing.listing_id)) is not None:
            raise conflict(E_SELL_EXISTS)
        row = GroupSell(
            listing_id=listing.listing_id,
            creator_id=user.user_id,
            max_qty=payload.max_qty,
            cur_qty=ZERO,
            min_price=payload.min_price,
            pickup_mode=payload.pickup_mode.value,
            pickup_location=_blank_to_none(payload.pickup_location),
            status=GroupStatus.OPEN.value,
        )
        db.add(row)
        db.flush()
        db.refresh(row)
        return GroupSellOut.model_validate(row)

    return _commit_or_conflict(db, work, E_SELL_EXISTS)


def create_group_buy(payload: GroupBuyCreate, user: User, db: Session) -> GroupBuyOut:
    _require_role(user, BUY)

    def work():
        listing = _listing(db, payload.listing_id)
        if listing.farmer_id == user.user_id:
            raise forbidden(E_OWN_LISTING)
        _check_listing_open(db, listing)
        if payload.max_qty is not None and payload.initial_qty_kg > payload.max_qty:
            raise invalid(E_INITIAL_OVER_MAX)
        if payload.initial_qty_kg > listing.available_qty_kg:
            raise conflict(E_STOCK.format(n=format_kg(listing.available_qty_kg)))
        existing = db.scalar(select(GroupBuy.group_id).where(
            GroupBuy.listing_id == listing.listing_id,
            GroupBuy.creator_id == user.user_id,
            GroupBuy.status.in_([GroupStatus.OPEN.value, GroupStatus.CLOSED.value]),
        ))
        if existing is not None:
            raise conflict(E_BUY_EXISTS)
        row = GroupBuy(
            listing_id=listing.listing_id,
            creator_id=user.user_id,
            order_id=None,
            max_qty=payload.max_qty,
            cur_qty=ZERO,
            max_price=payload.max_price,
            pickup_mode=payload.pickup_mode.value,
            pickup_location=_blank_to_none(payload.pickup_location),
            status=GroupStatus.OPEN.value,
        )
        db.add(row)
        db.flush()
        # The creator is the first joined member, with their own quantity and maximum price.
        db.add(GroupBuyMember(group_id=row.group_id, buyer_id=user.user_id, qty_kg=payload.initial_qty_kg,
                              offered_max_price=payload.max_price, status=JOINED))
        _recount(db, BUY, row)
        db.flush()
        db.refresh(row)
        return GroupBuyOut.model_validate(row)

    return _commit_or_conflict(db, work, E_BUY_EXISTS)


# ---------------------------------------------------------------------------
# read
# ---------------------------------------------------------------------------
def _list(db: Session, kind: _Kind, group_status: Optional[GroupStatus], listing_id: Optional[UUID]):
    stmt = select(kind.group)
    if group_status is not None:
        stmt = stmt.where(kind.group.status == group_status.value)
    if listing_id is not None:
        stmt = stmt.where(kind.group.listing_id == listing_id)
    rows = db.scalars(stmt.order_by(kind.group.created_at.desc()).limit(200)).all()
    return [_group_out(kind, r) for r in rows]


def list_group_sells(db: Session, *, group_status: Optional[GroupStatus] = None,
                     listing_id: Optional[UUID] = None) -> list[GroupSellOut]:
    return _list(db, SELL, group_status, listing_id)


def list_group_buys(db: Session, *, group_status: Optional[GroupStatus] = None,
                    listing_id: Optional[UUID] = None) -> list[GroupBuyOut]:
    return _list(db, BUY, group_status, listing_id)


def _detail(db: Session, kind: _Kind, group_id: UUID, user: User):
    group = _group(db, kind, group_id)
    members = db.scalars(select(kind.member).where(kind.member.group_id == group_id)
                         .order_by(kind.member.joined_at)).all()
    # The creator sees everyone; anyone else sees only their own membership.
    if group.creator_id != user.user_id:
        members = [m for m in members if kind.member_id(m) == user.user_id]
    out = GroupSellDetailOut if kind is SELL else GroupBuyDetailOut
    if members:  # one query for everyone's name and phone (db.get then reads the identity map)
        db.scalars(select(User).where(User.user_id.in_([kind.member_id(m) for m in members]))).all()
    return out(**_group_out(kind, group).model_dump(), members=[_member_out(db, kind, m) for m in members])


def get_group_sell_detail(group_id: UUID, user: User, db: Session) -> GroupSellDetailOut:
    return _detail(db, SELL, group_id, user)


def get_group_buy_detail(group_id: UUID, user: User, db: Session) -> GroupBuyDetailOut:
    return _detail(db, BUY, group_id, user)


# ---------------------------------------------------------------------------
# update the group (creator only)
# ---------------------------------------------------------------------------
def _update(db: Session, kind: _Kind, group_id: UUID, payload: Any, user: User):
    def work():
        group = _group(db, kind, group_id, lock=True)
        if group.creator_id != user.user_id:
            raise forbidden(E_CREATOR_ONLY)
        if group.status in FINAL_STATUSES:
            raise conflict(E_FINAL)
        old_status = group.status
        if payload.status is not None and payload.status.value != group.status:
            if payload.status.value not in GROUP_TRANSITIONS.get(group.status, set()):
                raise conflict(E_STATUS_STEP.format(old=group.status, new=payload.status.value))
            group.status = payload.status.value
        if payload.max_qty is not None:
            if payload.max_qty < (group.cur_qty or ZERO):
                raise conflict(E_MAX_BELOW_CURRENT.format(n=format_kg(group.cur_qty)))
            group.max_qty = payload.max_qty
        if payload.pickup_mode is not None:
            group.pickup_mode = payload.pickup_mode.value
        if "pickup_location" in payload.model_fields_set:
            group.pickup_location = _blank_to_none(payload.pickup_location)
        if kind is BUY and payload.order_id is not None and payload.order_id != group.order_id:
            order = db.get(Order, payload.order_id)
            if order is None or order.buyer_id != user.user_id or order.listing_id != group.listing_id:
                raise invalid(E_ORDER)
            group.order_id = order.order_id
        db.flush()
        if group.status != old_status:
            members = [kind.member_id(m) for m in _joined(db, kind, group.group_id)]
            _notify(db, kind, group, members, f"Group deal {group.status}", user.user_id)
        db.refresh(group)
        return _group_out(kind, group)

    return _commit_or_conflict(db, work, E_ORDER_LINKED)


def update_group_sell(group_id: UUID, payload: GroupSellUpdate, user: User, db: Session) -> GroupSellOut:
    return _update(db, SELL, group_id, payload, user)


def update_group_buy(group_id: UUID, payload: GroupBuyUpdate, user: User, db: Session) -> GroupBuyOut:
    return _update(db, BUY, group_id, payload, user)


# ---------------------------------------------------------------------------
# previews (read-only, computed here)
# ---------------------------------------------------------------------------
def _preview_access(db: Session, kind: _Kind, group_id: UUID, user: User) -> Any:
    group = _group(db, kind, group_id)
    if group.creator_id != user.user_id and _role(user) != kind.role.value:
        raise forbidden(kind.role_error)
    return group


def preview_group_sell_join(group_id: UUID, member_min: Decimal, qty: Optional[Decimal], user: User,
                            db: Session) -> GroupSellPreviewOut:
    group = _preview_access(db, SELL, group_id, user)
    listing = _listing(db, group.listing_id)
    joined = _joined(db, SELL, group.group_id)
    current_min = max([group.min_price, *(m.offered_min_price for m in joined)])
    new_min = max(current_min, member_min)
    current_qty = group.cur_qty or ZERO
    new_qty = current_qty + (qty or ZERO)
    return GroupSellPreviewOut(
        current_group_min=current_min,
        new_group_min=new_min,
        asking_price=listing.asking_price_per_kg,
        floor_above_asking=new_min > listing.asking_price_per_kg,
        current_qty=current_qty,
        new_qty=new_qty,
        max_qty=group.max_qty,
        exceeds_max_qty=group.max_qty is not None and new_qty > group.max_qty,
        pickup_mode=group.pickup_mode,
        pickup_location=group.pickup_location,
    )


def preview_group_buy_join(group_id: UUID, member_max: Decimal, qty: Optional[Decimal], user: User,
                           db: Session) -> GroupBuyPreviewOut:
    group = _preview_access(db, BUY, group_id, user)
    listing = _listing(db, group.listing_id)
    joined = _joined(db, BUY, group.group_id)
    current_max = min([group.max_price, *(m.offered_max_price for m in joined)])
    new_max = min(current_max, member_max)
    current_qty = group.cur_qty or ZERO
    new_qty = current_qty + (qty or ZERO)
    return GroupBuyPreviewOut(
        current_group_max=current_max,
        new_group_max=new_max,
        asking_price=listing.asking_price_per_kg,
        order_price_conflict=listing.asking_price_per_kg > new_max,
        current_qty=current_qty,
        new_qty=new_qty,
        max_qty=group.max_qty,
        exceeds_max_qty=group.max_qty is not None and new_qty > group.max_qty,
        exceeds_available=new_qty > (listing.available_qty_kg or ZERO),
        pickup_mode=group.pickup_mode,
        pickup_location=group.pickup_location,
    )


# ---------------------------------------------------------------------------
# membership
# ---------------------------------------------------------------------------
def _set_terms(kind: _Kind, row: Any, qty: Decimal, price: Decimal, note: Optional[str]) -> None:
    setattr(row, kind.qty, qty)
    setattr(row, kind.price, price)
    row.pickup_note = _blank_to_none(note)


def _request(db: Session, kind: _Kind, group_id: UUID, qty: Decimal, price: Decimal, note: Optional[str],
             user: User):
    _require_role(user, kind)

    def work():
        group = _group(db, kind, group_id, lock=True)
        if group.status != GroupStatus.OPEN.value:
            raise conflict(E_NOT_OPEN)
        if group.creator_id == user.user_id:
            raise conflict(E_CREATOR_MEMBER)
        row = _member(db, kind, group_id, user.user_id, lock=True)
        if row is None:
            row = kind.member(group_id=group_id, **{kind.member_key: user.user_id}, status=REQUESTED)
            _set_terms(kind, row, qty, price, note)
            db.add(row)
        elif row.status == JOINED:
            raise conflict(E_YOU_ARE_MEMBER)
        elif row.status == INVITED:
            raise conflict(E_ACCEPT_INVITATION)
        else:  # requested (new terms), declined or withdrawn (asking again)
            _set_terms(kind, row, qty, price, note)
            row.status = REQUESTED
        db.flush()
        _notify(db, kind, group, [group.creator_id], "New request to join your group", user.user_id)
        db.refresh(row)
        return _member_out(db, kind, row)

    return _commit_or_conflict(db, work, E_YOU_ARE_MEMBER)


def request_join_group_sell(group_id: UUID, payload: GroupSellMemberRequest, user: User,
                            db: Session) -> GroupSellMemberOut:
    return _request(db, SELL, group_id, payload.committed_qty_kg, payload.offered_min_price,
                    payload.pickup_note, user)


def request_join_group_buy(group_id: UUID, payload: GroupBuyMemberRequest, user: User,
                           db: Session) -> GroupBuyMemberOut:
    return _request(db, BUY, group_id, payload.qty_kg, payload.offered_max_price, payload.pickup_note, user)


def _invite(db: Session, kind: _Kind, group_id: UUID, invitee_id: Optional[UUID], phone: Optional[str],
            qty: Decimal, price: Decimal, note: Optional[str], user: User):
    if phone is not None:
        invitee_id = _invitee_by_phone(db, kind, phone)
    if invitee_id is None:  # the schema already requires a phone or an id
        raise invalid(E_PERSON)

    def work():
        group = _group(db, kind, group_id, lock=True)
        if group.creator_id != user.user_id:
            raise forbidden(E_CREATOR_ONLY)
        if group.status != GroupStatus.OPEN.value:
            raise conflict(E_NOT_OPEN)
        if invitee_id == user.user_id:
            raise conflict(E_CREATOR_MEMBER)
        invitee = db.get(User, invitee_id)
        if invitee is None:
            raise not_found(E_PERSON)
        if _role(invitee) != kind.role.value:
            raise invalid(kind.invite_role_error)
        row = _member(db, kind, group_id, invitee_id, lock=True)
        if row is None:
            row = kind.member(group_id=group_id, **{kind.member_key: invitee_id}, status=INVITED)
            _set_terms(kind, row, qty, price, note)
            db.add(row)
        elif row.status == JOINED:
            raise conflict(E_ALREADY_MEMBER)
        elif row.status == REQUESTED:
            raise conflict(E_REQUESTED_ALREADY)
        elif row.status == INVITED:
            raise conflict(E_INVITED_ALREADY)
        else:  # declined or withdrawn: invite again with new terms
            _set_terms(kind, row, qty, price, note)
            row.status = INVITED
        db.flush()
        _notify(db, kind, group, [invitee_id], "You are invited to a group deal", user.user_id)
        db.refresh(row)
        return _member_out(db, kind, row)

    return _commit_or_conflict(db, work, E_INVITED_ALREADY)


def invite_to_group_sell(group_id: UUID, payload: GroupSellMemberInvite, user: User,
                         db: Session) -> GroupSellMemberOut:
    return _invite(db, SELL, group_id, payload.farmer_id, payload.phone_number, payload.committed_qty_kg,
                   payload.offered_min_price, payload.pickup_note, user)


def invite_to_group_buy(group_id: UUID, payload: GroupBuyMemberInvite, user: User,
                        db: Session) -> GroupBuyMemberOut:
    return _invite(db, BUY, group_id, payload.buyer_id, payload.phone_number, payload.qty_kg,
                   payload.offered_max_price, payload.pickup_note, user)


_MEMBER_TITLES = {
    ("creator", JOINED): "Your group request was approved",
    ("creator", DECLINED): "Your group membership was declined",
    ("creator", WITHDRAWN): "Your group invitation was withdrawn",
    ("self", JOINED): "A member joined your group",
    ("self", DECLINED): "Your group invitation was declined",
    ("self", WITHDRAWN): "A member left your group",
}


def _set_member_status(db: Session, kind: _Kind, group_id: UUID, member_id: UUID, action: MemberAction,
                       user: User):
    def work():
        group = _group(db, kind, group_id, lock=True)
        if group.creator_id == user.user_id:
            who = "creator"
        elif member_id == user.user_id:
            who = "self"
        else:
            raise forbidden(E_NOT_YOURS)
        if member_id == group.creator_id:
            raise conflict(E_CREATOR_LEAVES)
        row = _member(db, kind, group_id, member_id, lock=True)
        if row is None:
            raise not_found(E_MEMBER)
        target = action.value
        if (row.status, target) not in MEMBER_TRANSITIONS[who]:
            raise conflict(E_MEMBER_STEP)
        if group.status in FINAL_STATUSES:
            raise conflict(E_FINAL)
        if target == JOINED:
            if group.status != GroupStatus.OPEN.value:
                raise conflict(E_NOT_OPEN)
            _check_capacity(db, kind, group, getattr(row, kind.qty))
        row.status = target
        _recount(db, kind, group)
        db.flush()
        other = member_id if who == "creator" else group.creator_id
        _notify(db, kind, group, [other], _MEMBER_TITLES[(who, target)], user.user_id)
        db.refresh(row)
        return _member_out(db, kind, row)

    return _commit_or_conflict(db, work, E_MEMBER_STEP)


def update_group_sell_member_status(group_id: UUID, member_id: UUID, action: MemberAction, user: User,
                                    db: Session) -> GroupSellMemberOut:
    return _set_member_status(db, SELL, group_id, member_id, action, user)


def update_group_buy_member_status(group_id: UUID, member_id: UUID, action: MemberAction, user: User,
                                   db: Session) -> GroupBuyMemberOut:
    return _set_member_status(db, BUY, group_id, member_id, action, user)


# ---------------------------------------------------------------------------
# a listing owner's own minimum price
# ---------------------------------------------------------------------------
def _owned_listing(db: Session, listing_id: UUID, user: User, *, lock: bool = False) -> Listing:
    stmt = select(Listing).where(Listing.listing_id == listing_id)
    if lock:
        stmt = stmt.with_for_update()
    listing = db.scalar(stmt)
    if listing is None:
        raise not_found(E_LISTING)
    if listing.farmer_id != user.user_id:
        raise forbidden(E_PRICE_LIMIT_OWNER)
    return listing


def get_listing_price_limit(listing_id: UUID, user: User, db: Session) -> Optional[ListingPriceLimitOut]:
    _owned_listing(db, listing_id, user)
    row = db.get(ListingPriceLimit, listing_id)
    return ListingPriceLimitOut.model_validate(row) if row is not None else None


def upsert_listing_price_limit(listing_id: UUID, payload: ListingPriceLimitUpsert, user: User,
                               db: Session) -> ListingPriceLimitOut:
    def work():
        _owned_listing(db, listing_id, user, lock=True)  # serialises concurrent saves
        row = db.get(ListingPriceLimit, listing_id)
        if row is None:
            row = ListingPriceLimit(listing_id=listing_id, min_price_per_kg=payload.min_price_per_kg)
            db.add(row)
        else:
            row.min_price_per_kg = payload.min_price_per_kg
            row.updated_at = db_clock(db)
        db.flush()
        db.refresh(row)
        return ListingPriceLimitOut.model_validate(row)

    return _commit_or_conflict(db, work, E_PRICE_LIMIT_OWNER)


# ---------------------------------------------------------------------------
# people to invite
# ---------------------------------------------------------------------------
def _near(db: Session, user: User, *, same_district: bool) -> list[NearMemberOut]:
    if _role(user) not in (UserRole.FARMER.value, UserRole.BUYER.value):
        raise forbidden(E_NEAR_ROLE)
    if user.upazila_id is None:
        raise conflict(E_NO_LOCATION)
    stmt = (
        select(User.user_id, User.full_name, User.role, User.upazila_id, Upazila.district_id)
        .join(Upazila, Upazila.upazila_id == User.upazila_id)
        .where(User.user_id != user.user_id, User.role == user.role)
    )
    if same_district:
        district_id = db.scalar(select(Upazila.district_id).where(Upazila.upazila_id == user.upazila_id))
        stmt = stmt.where(Upazila.district_id == district_id)
    else:
        stmt = stmt.where(User.upazila_id == user.upazila_id)
    rows = db.execute(stmt.order_by(User.full_name).limit(NEAR_MEMBERS_LIMIT)).all()
    return [
        NearMemberOut(user_id=r.user_id, full_name=r.full_name, role=_value(r.role),
                      district_id=r.district_id, upazila_id=r.upazila_id)
        for r in rows
    ]


def get_near_members_by_upazila(db: Session, current_user: User) -> list[NearMemberOut]:
    return _near(db, current_user, same_district=False)


def get_near_members_by_district(db: Session, current_user: User) -> list[NearMemberOut]:
    return _near(db, current_user, same_district=True)


# ---------------------------------------------------------------------------
# GET /my: the caller's groups (created, joined, invited, requested) and open groups nearby
# ---------------------------------------------------------------------------
_PRICE_LIMIT = {"sell": "min_price", "buy": "max_price"}
MY_GROUPS_LIMIT = 200


def _summary(kind: _Kind, row: Any, relationship: GroupRelationship) -> GroupDealSummaryOut:
    deal = "sell" if kind is SELL else "buy"
    return GroupDealSummaryOut(
        deal_type=deal,
        group_id=row.group_id,
        listing_id=row.listing_id,
        creator_id=row.creator_id,
        order_id=getattr(row, "order_id", None),
        max_qty=row.max_qty,
        cur_qty=row.cur_qty,
        price_limit=getattr(row, _PRICE_LIMIT[deal]),
        pickup_mode=row.pickup_mode,
        pickup_location=row.pickup_location,
        status=row.status,
        my_relationship=relationship,
        created_at=row.created_at,
    )


def _membership_rows(db: Session, kind: _Kind, user: User, status: str) -> list[Any]:
    member_key = getattr(kind.member, kind.member_key)
    stmt = (
        select(kind.group)
        .join(kind.member, and_(kind.member.group_id == kind.group.group_id, member_key == user.user_id,
                                kind.member.status == status))
        .where(kind.group.creator_id != user.user_id)
        .order_by(kind.group.created_at.desc())
        .limit(MY_GROUPS_LIMIT)
    )
    return list(db.scalars(stmt).all())


def _nearby_rows(db: Session, kind: _Kind, user: User, *, same_district: bool) -> list[Any]:
    """Open groups started by someone near the caller that the caller is not part of yet."""
    if user.upazila_id is None:
        raise conflict(E_NO_LOCATION)
    member_key = getattr(kind.member, kind.member_key)
    involved = (
        select(kind.member.group_id)
        .where(kind.member.group_id == kind.group.group_id, member_key == user.user_id,
               kind.member.status.in_((JOINED, INVITED, REQUESTED)))
    )
    stmt = (
        select(kind.group)
        .join(User, User.user_id == kind.group.creator_id)
        .join(Upazila, Upazila.upazila_id == User.upazila_id)
        .where(kind.group.creator_id != user.user_id, kind.group.status == GroupStatus.OPEN.value,
               not_(exists(involved)))
    )
    if same_district:
        district_id = db.scalar(select(Upazila.district_id).where(Upazila.upazila_id == user.upazila_id))
        stmt = stmt.where(Upazila.district_id == district_id)
    else:
        stmt = stmt.where(User.upazila_id == user.upazila_id)
    return list(db.scalars(stmt.order_by(kind.group.created_at.desc()).limit(MY_GROUPS_LIMIT)).all())


def list_my_groups(db: Session, user: User, which: MyGroupsFilter = MyGroupsFilter.ALL) -> list[GroupDealSummaryOut]:
    """Farmers see selling groups, buyers buying groups; each group appears once, under the
    closest relationship (creator, joined, invited, requested, then near)."""
    role = _role(user)
    if role == UserRole.FARMER.value:
        kind = SELL
    elif role == UserRole.BUYER.value:
        kind = BUY
    else:
        raise forbidden(E_NEAR_ROLE)

    def created() -> list[Any]:
        stmt = (select(kind.group).where(kind.group.creator_id == user.user_id)
                .order_by(kind.group.created_at.desc()).limit(MY_GROUPS_LIMIT))
        return list(db.scalars(stmt).all())

    buckets: list[tuple[GroupRelationship, Any]] = []
    if which in (MyGroupsFilter.ALL, MyGroupsFilter.CREATOR):
        buckets.append(("creator", created))
    for status in (JOINED, INVITED, REQUESTED):
        if which in (MyGroupsFilter.ALL, MyGroupsFilter(status)):
            buckets.append((status, lambda status=status: _membership_rows(db, kind, user, status)))
    if which == MyGroupsFilter.NEAR_UPAZILA:
        buckets.append(("near_upazila", lambda: _nearby_rows(db, kind, user, same_district=False)))
    if which == MyGroupsFilter.NEAR_DISTRICT:
        buckets.append(("near_district", lambda: _nearby_rows(db, kind, user, same_district=True)))

    results: list[GroupDealSummaryOut] = []
    seen: set[UUID] = set()
    for relationship, load in buckets:
        for row in load():
            if row.group_id not in seen:
                seen.add(row.group_id)
                results.append(_summary(kind, row, relationship))

    # "all" adds open groups nearby when the caller has a location (never an error for "all").
    if which == MyGroupsFilter.ALL and user.upazila_id is not None:
        same_upazila = {row.group_id for row in _nearby_rows(db, kind, user, same_district=False)}
        for row in _nearby_rows(db, kind, user, same_district=True):
            if row.group_id not in seen:
                seen.add(row.group_id)
                results.append(_summary(kind, row, "near_upazila" if row.group_id in same_upazila else "near_district"))
    return results
