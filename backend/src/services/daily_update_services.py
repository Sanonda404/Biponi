"""The farmer's daily update: what changed since yesterday 12:00 noon (Dhaka) until now.

The database does all the finding and counting. Gemini only writes the short spoken
summary from those rows, and a plain template is used if Gemini is unavailable, so the
numbers on screen never depend on the model.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from src.models.buy_requests import Bid, BuyRequest, FarmerCrop
from src.models.models import (
    ChatMessage,
    Crop,
    Listing,
    NegotiationThread,
    Notification,
    Offer,
    User,
)
from src.schemas.daily_update import (
    DailyUpdateOut,
    UpdateBidResultItem,
    UpdateCropCount,
    UpdateMatchingPost,
    UpdateMessageItem,
    UpdateNotificationItem,
    UpdateOfferItem,
)
from src.schemas.enums import NegotiationThreadThreadType
from src.services.buy_requests_services import _union_in_catchment
from src.services.negotiation_services import PERSON_TYPES
from src.services.trade_common import db_clock

logger = logging.getLogger(__name__)

DHAKA = ZoneInfo("Asia/Dhaka")
TRADE = NegotiationThreadThreadType.TRADE

MAX_OFFERS = 30
MAX_NOTIFICATIONS = 20
MAX_MATCHING_POSTS = 10


def _f(value) -> float | None:
    return float(value) if value is not None else None


def _code(user_id: UUID) -> str:
    """A short, readable buyer ID such as B-3F9A1C."""
    return "B-" + str(user_id)[:6].upper()


def window(db: Session) -> tuple[datetime, datetime]:
    """Always from yesterday 12:00 noon (Dhaka) until now. Nothing is stored."""
    now = db_clock(db)
    local = now.astimezone(DHAKA)
    since = datetime.combine(local.date() - timedelta(days=1), time(12, 0), tzinfo=DHAKA)
    return since, now


# ---------------------------------------------------------------------------
# the four reads
# ---------------------------------------------------------------------------
def _offers(db: Session, me: UUID, since: datetime) -> list[UpdateOfferItem]:
    buyer = aliased(User)
    rows = db.execute(
        select(
            Offer.created_at,
            Offer.price_per_kg,
            Offer.quantity_kg,
            buyer.user_id,
            buyer.full_name,
            Listing.asking_price_per_kg,
            Crop.name_en,
            Crop.name_bn,
        )
        .join(NegotiationThread, NegotiationThread.thread_id == Offer.thread_id)
        .join(Listing, Listing.listing_id == NegotiationThread.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .join(buyer, buyer.user_id == Offer.proposed_by)
        .where(
            NegotiationThread.thread_type == TRADE,
            Listing.farmer_id == me,
            Offer.proposed_by != me,
            Offer.created_at >= since,
        )
        .order_by(Offer.created_at.desc())
        .limit(MAX_OFFERS)
    ).all()
    return [
        UpdateOfferItem(
            buyer_code=_code(r.user_id),
            buyer_name=r.full_name,
            crop_en=r.name_en,
            crop_bn=r.name_bn,
            offered_price=_f(r.price_per_kg),
            asked_price=_f(r.asking_price_per_kg),
            quantity_kg=_f(r.quantity_kg),
            sent_at=r.created_at,
        )
        for r in rows
    ]


def _messages(db: Session, me: UUID, since: datetime) -> list[UpdateMessageItem]:
    sender = aliased(User)
    rows = db.execute(
        select(
            sender.user_id,
            sender.full_name,
            Crop.name_en,
            Crop.name_bn,
            func.count(ChatMessage.message_id).label("n"),
            func.max(ChatMessage.sent_at).label("last_at"),
        )
        .join(NegotiationThread, NegotiationThread.thread_id == ChatMessage.thread_id)
        .join(Listing, Listing.listing_id == NegotiationThread.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .join(sender, sender.user_id == ChatMessage.sender_id)
        .where(
            NegotiationThread.thread_type == TRADE,
            Listing.farmer_id == me,
            ChatMessage.sender_id != me,
            ChatMessage.message_type.in_(PERSON_TYPES),  # people's messages, not system events
            ChatMessage.deleted_at.is_(None),
            ChatMessage.sent_at >= since,
        )
        .group_by(NegotiationThread.thread_id, sender.user_id, sender.full_name, Crop.name_en, Crop.name_bn)
        .order_by(func.max(ChatMessage.sent_at).desc())
    ).all()
    return [
        UpdateMessageItem(
            buyer_code=_code(r.user_id),
            buyer_name=r.full_name,
            crop_en=r.name_en,
            crop_bn=r.name_bn,
            count=r.n,
            last_at=r.last_at,
        )
        for r in rows
    ]


def _notifications(db: Session, me: UUID, since: datetime) -> list[UpdateNotificationItem]:
    rows = db.execute(
        select(Notification)
        .where(Notification.user_id == me, Notification.sent_at >= since)
        .order_by(Notification.sent_at.desc())
        .limit(MAX_NOTIFICATIONS)
    ).scalars().all()
    return [UpdateNotificationItem(title=n.title, body=n.body, sent_at=n.sent_at) for n in rows]


def _bid_results(db: Session, me: UUID, since: datetime) -> list[UpdateBidResultItem]:
    buyer = aliased(User)
    rows = db.execute(
        select(Bid.price_per_kg, Bid.status, buyer.full_name, Crop.name_en, Crop.name_bn)
        .join(BuyRequest, BuyRequest.request_id == Bid.request_id)
        .join(Crop, Crop.crop_id == BuyRequest.crop_id)
        .join(buyer, buyer.user_id == BuyRequest.buyer_id)
        .where(
            Bid.farmer_id == me,
            Bid.status.in_(("accepted", "rejected")),
            Bid.updated_at >= since,
        )
        .order_by(Bid.updated_at.desc())
    ).all()
    return [
        UpdateBidResultItem(
            buyer_name=r.full_name,
            crop_en=r.name_en,
            crop_bn=r.name_bn,
            price_per_kg=float(r.price_per_kg),
            status=r.status,
        )
        for r in rows
    ]


def _posts(db: Session, me_user: User, since: datetime):
    """New open buyer posts: a count per crop, and the ones that match this farmer."""
    my_crop_ids = set(
        db.scalars(select(FarmerCrop.crop_id).where(FarmerCrop.farmer_id == me_user.user_id)).all()
    )

    counts = db.execute(
        select(Crop.crop_id, Crop.name_en, Crop.name_bn, func.count(BuyRequest.request_id).label("n"))
        .join(Crop, Crop.crop_id == BuyRequest.crop_id)
        .where(BuyRequest.created_at >= since, BuyRequest.status == "open")
        .group_by(Crop.crop_id, Crop.name_en, Crop.name_bn)
        .order_by(func.count(BuyRequest.request_id).desc())
    ).all()
    by_crop = [
        UpdateCropCount(
            crop_id=r.crop_id, name_en=r.name_en, name_bn=r.name_bn, count=r.n, mine=r.crop_id in my_crop_ids
        )
        for r in counts
    ]

    matching: list[UpdateMatchingPost] = []
    if my_crop_ids:
        buyer = aliased(User)
        rows = db.execute(
            select(BuyRequest, buyer.full_name, Crop.name_en, Crop.name_bn)
            .join(Crop, Crop.crop_id == BuyRequest.crop_id)
            .join(buyer, buyer.user_id == BuyRequest.buyer_id)
            .where(
                BuyRequest.created_at >= since,
                BuyRequest.status == "open",
                BuyRequest.crop_id.in_(my_crop_ids),
            )
            .order_by(BuyRequest.created_at.desc())
            .limit(100)
        ).all()
        for req, buyer_name, name_en, name_bn in rows:
            if not _union_in_catchment(db, req, me_user.union_id):
                continue
            matching.append(
                UpdateMatchingPost(
                    request_id=req.request_id,
                    buyer_name=buyer_name,
                    crop_en=name_en,
                    crop_bn=name_bn,
                    quantity_kg=float(req.quantity_kg),
                    price_low=_f(req.price_low),
                    price_high=float(req.price_high),
                    needed_by=req.needed_by,
                )
            )
            if len(matching) >= MAX_MATCHING_POSTS:
                break

    return sum(c.count for c in by_crop), by_crop, matching


# ---------------------------------------------------------------------------
# the short spoken summary
# ---------------------------------------------------------------------------
def _template_summary(u: dict, lang: str) -> str:
    bn = lang == "bn"
    parts: list[str] = []
    if u["offers"]:
        parts.append(f"{u['offers']} টি নতুন অফার" if bn else f"{u['offers']} new offers")
    if u["messages"]:
        parts.append(f"{u['messages']} টি নতুন বার্তা" if bn else f"{u['messages']} new messages")
    if u["notifications"]:
        parts.append(f"{u['notifications']} টি নোটিফিকেশন" if bn else f"{u['notifications']} notifications")
    if u["bid_results"]:
        parts.append(f"{u['bid_results']} টি প্রস্তাবের উত্তর" if bn else f"{u['bid_results']} answers to your bids")
    if u["posts_total"]:
        parts.append(
            f"ক্রেতাদের {u['posts_total']} টি নতুন পোস্ট ({u['matching']} টি আপনার ফসলের)"
            if bn
            else f"{u['posts_total']} new buyer posts ({u['matching']} match your crops)"
        )
    if not parts:
        return "নতুন কিছু নেই।" if bn else "Nothing new for you."
    if bn:
        return "আপনার জন্য আছে: " + ", ".join(parts) + "।"
    return "For you: " + ", ".join(parts) + "."


def _gemini_summary(facts: dict, lang: str) -> str | None:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return None
    try:
        from google import genai
        from google.genai import types

        model = (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
        prompt = (
            "You write a very short spoken summary for a Bangladeshi farmer using the Biponi app.\n"
            f"Language: {'Bengali' if lang == 'bn' else 'English'}.\n"
            "Use at most 3 short, simple sentences. Use ONLY the facts below; never invent a "
            "number, name or crop. If everything is zero, say nothing new has arrived.\n"
            "Do not mention JSON, APIs or models.\n\n"
            f"Facts:\n{json.dumps(facts, ensure_ascii=False, default=str)}"
        )
        client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=8000))
        response = client.models.generate_content(model=model, contents=prompt)
        text = (response.text or "").strip()
        return text[:600] or None
    except Exception:  # the screen must still work without Gemini
        logger.warning("Daily update summary fell back to the template.", exc_info=True)
        return None


# ---------------------------------------------------------------------------
# entry point
# ---------------------------------------------------------------------------
def build_update(db: Session, me: User, lang: str) -> DailyUpdateOut:
    since, until = window(db)

    offers = _offers(db, me.user_id, since)
    messages = _messages(db, me.user_id, since)
    notifications = _notifications(db, me.user_id, since)
    bid_results = _bid_results(db, me.user_id, since)
    posts_total, by_crop, matching = _posts(db, me, since)

    counts = {
        "offers": len(offers),
        "messages": sum(m.count for m in messages),
        "notifications": len(notifications),
        "bid_results": len(bid_results),
        "posts_total": posts_total,
        "matching": len(matching),
    }
    facts = {
        **counts,
        "offer_examples": [
            {"buyer": o.buyer_name, "crop": o.crop_en, "offered": o.offered_price, "asked": o.asked_price}
            for o in offers[:3]
        ],
        "posts_by_crop": {c.name_en: c.count for c in by_crop[:6]},
    }
    summary = _gemini_summary(facts, lang) or _template_summary(counts, lang)

    return DailyUpdateOut(
        since=since,
        until=until,
        offers=offers,
        messages=messages,
        notifications=notifications,
        bid_results=bid_results,
        posts_total=posts_total,
        posts_by_crop=by_crop,
        matching_posts=matching,
        summary=summary,
    )
