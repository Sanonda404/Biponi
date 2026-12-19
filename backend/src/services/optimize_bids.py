# ---------------------------------------------------------------------------
# Optimized bid selection  (paste into your service file)
#
# Already in your file, so not repeated here: UUID, Decimal, date, datetime,
# Optional, HTTPException, status, select, Session, BidOut, _serialize_bid,
# Bid, BuyRequest, User, BaseModel, ConfigDict.
# New imports needed:
# ---------------------------------------------------------------------------
import logging
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from src.models.buy_requests import Bid, BuyRequest, FarmerCrop
from src.models.models import User, Union as UnionModel
from src.schemas.buy_requests import (
    BestBids, ChosenBidOut, BidOut
)

import httpx
import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from sqlalchemy import text
from src.core.config import Config

config = Config()

logger = logging.getLogger(__name__)
# ---------------------------------------------------------------------------
# Delivery cost model (estimate for a reasonably full truck)
TK_PER_TONNE_KM = 6.0          # Tk per tonne per km
PICKUP_STOP_FEE_TK = 500.0     # flat Tk for every farmer used (extra stop / coordination)
HANDLING_TK_PER_KG = 0.0       # labour + sacks if the company pays it

# Distances (union centre to union centre)
# Road distance comes from OpenRouteService. If it cannot be fetched we fall back to
# straight-line km x ROAD_FACTOR, and to DEFAULT_DISTANCE_KM if a union has no geometry.
ROAD_FACTOR = 1.35             # fallback only. Rough assumption: tune from real trips
DEFAULT_DISTANCE_KM = 150.0    # used only if a union has no geometry
MIN_DISTANCE_KM = 5.0          # farmer and buyer in the same union -> centres coincide -> 0 km

ORS_MATRIX_URL = "https://api.openrouteservice.org/v2/matrix/driving-car"
ORS_MAX_ORIGINS_PER_CALL = 50          # origins per matrix request (plan limits on locations vary)
ORS_MAX_REQUESTS_PER_LOOKUP = 10       # safety cap on API calls for one get_optimized_bid call
ORS_TIMEOUT_S = 10
_DISTANCE_CACHE: dict[tuple[int, int], float] = {}   # (origin_union_id, dest_union_id) -> road km

# Ratings
NEW_FARMER_RATING = 3.5        # score used for farmers with rating None
MAX_RATING = 5.0               # top of your rating scale (CHECK this matches users.rating)
# How much worse than a top-rated farmer a rating-0 farmer is treated at alpha = 0.
# 1.0 means "costs 100% more". The effect is scaled by (1 - alpha).
MAX_RATING_PREMIUM = 1.0

# Selection limits
MAX_FARMERS = 5
MAX_SHARE_PER_FARMER = 0.5     # one farmer supplies at most 50% of the order (relaxed if impossible)
MIN_TAKE_KG = 50               # avoid tiny pickups



# ---------------------------------------------------------------------------
# Distances: union centre points (PostGIS) + straight-line distance x ROAD_FACTOR
# ---------------------------------------------------------------------------
_CENTROID_SQL = (
    "SELECT union_id, {s}ST_Y({s}ST_Centroid(geom)) AS lat, {s}ST_X({s}ST_Centroid(geom)) AS lng "
    "FROM unions WHERE union_id = ANY(:ids) AND geom IS NOT NULL"
)


def _union_centroids(db: Session, union_ids: set[int]) -> dict[int, tuple[float, float]]:
    """union_id -> (lat, lng) of the union's geometric centre. geom is SRID 4326: x = lng, y = lat.

    On Supabase PostGIS lives in the "extensions" schema, which is not always on the
    connection's search_path: retry with schema-qualified functions. Each try runs in a
    savepoint so a failed query does not abort the request's transaction; if neither works,
    the caller falls back to its default distance (logged)."""
    for schema in ("", "extensions."):
        try:
            with db.begin_nested():
                rows = db.execute(text(_CENTROID_SQL.format(s=schema)), {"ids": list(union_ids)}).all()
            return {r.union_id: (float(r.lat), float(r.lng)) for r in rows}
        except DBAPIError as exc:
            logger.warning("Union centroid lookup failed (%sST_*): %s", schema or "unqualified ",
                           str(getattr(exc, "orig", exc)).splitlines()[0])
    logger.error("PostGIS centroid lookup unavailable; using the default distance for every farmer")
    return {}


def _haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


class _OrsStop(Exception):
    """Key invalid / quota or rate limit hit: stop calling ORS for this lookup."""


def _ors_matrix(
    origins: list[tuple[int, tuple[float, float]]], dest: tuple[float, float], api_key: str
) -> list[Optional[float]]:
    """One ORS matrix request: many origins -> one destination. Returns km per origin (None = no route).
    ORS wants [lng, lat] order; our centroids are (lat, lng)."""
    locations = [[dest[1], dest[0]]] + [[lng, lat] for _, (lat, lng) in origins]
    resp = httpx.post(
        ORS_MATRIX_URL,
        json={
            "locations": locations,
            "sources": list(range(1, len(origins) + 1)),
            "destinations": [0],
            "metrics": ["distance"],
            "units": "km",
        },
        headers={"Authorization": api_key},
        timeout=ORS_TIMEOUT_S,
    )
    if resp.status_code in (401, 403, 429):
        raise _OrsStop(f"ORS returned {resp.status_code}")
    resp.raise_for_status()
    return [row[0] for row in resp.json()["distances"]]


def _ors_distances(
    origins: list[tuple[int, tuple[float, float]]], dest: tuple[float, float], api_key: str
) -> dict[int, float]:
    """Road km per origin union that ORS could route. Missing ids = not measured.
    If a request is rejected with 400/404 (usually one centroid is too far from any road),
    the batch is split in halves to isolate the bad point, within a request budget."""
    out: dict[int, float] = {}
    budget = [ORS_MAX_REQUESTS_PER_LOOKUP]

    def go(batch: list[tuple[int, tuple[float, float]]]) -> None:
        if not batch or budget[0] <= 0:
            return
        budget[0] -= 1
        try:
            values = _ors_matrix(batch, dest, api_key)
        except _OrsStop as e:
            logger.warning("OpenRouteService stopped: %s", e)
            budget[0] = 0
            return
        except httpx.HTTPStatusError as e:
            if e.response.status_code in (400, 404) and len(batch) > 1:
                mid = len(batch) // 2
                go(batch[:mid])
                go(batch[mid:])
            else:
                logger.warning("ORS could not route union %s: %s", [u for u, _ in batch], e.response.text[:200])
            return
        except Exception:
            logger.exception("OpenRouteService call failed")
            budget[0] = 0
            return
        for (uid, _), km in zip(batch, values):
            if km is not None:
                out[uid] = max(float(km), MIN_DISTANCE_KM)

    for i in range(0, len(origins), ORS_MAX_ORIGINS_PER_CALL):
        go(origins[i:i + ORS_MAX_ORIGINS_PER_CALL])
    return out


def _road_distances_km(
    db: Session, origin_union_ids: set[int], dest_union_id: int
) -> tuple[dict[int, float], set[int]]:
    """Road km from each origin union centre to the delivery union centre.
    Returns ({origin_union_id: km}, {origin_union_ids whose distance is only an estimate})."""
    result: dict[int, float] = {}
    todo: set[int] = set()
    for uid in origin_union_ids:
        if uid == dest_union_id:
            result[uid] = MIN_DISTANCE_KM
        elif (uid, dest_union_id) in _DISTANCE_CACHE:
            result[uid] = _DISTANCE_CACHE[(uid, dest_union_id)]
        else:
            todo.add(uid)

    estimated: set[int] = set()
    if todo:
        centroids = _union_centroids(db, todo | {dest_union_id})
        dest = centroids.get(dest_union_id)
        origins = [(uid, centroids[uid]) for uid in sorted(todo) if uid in centroids]

        api_key = None
        try:
            api_key = config.OPEN_SOURCE_ROUTER_KEY
        except ImportError:
            pass
        if api_key is None:
            logger.warning("ORS API key not configured; using straight-line estimates")

        if dest is not None and origins and api_key:
            for uid, km in _ors_distances(origins, dest, api_key).items():
                result[uid] = km
                _DISTANCE_CACHE[(uid, dest_union_id)] = km

        for uid in todo - result.keys():
            estimated.add(uid)
            if dest is not None and uid in centroids:
                result[uid] = max(_haversine_km(centroids[uid], dest) * ROAD_FACTOR, MIN_DISTANCE_KM)
            else:
                result[uid] = DEFAULT_DISTANCE_KM
        if estimated:
            logger.warning("Estimated (not road-measured) distance for union ids %s", sorted(estimated))
    return result, estimated


# ---------------------------------------------------------------------------
# Selection (pure logic)
# ---------------------------------------------------------------------------
@dataclass
class _Cand:
    bid: object
    rating: Optional[float]      # real rating, None = new farmer
    price: float
    distance_km: float
    distance_is_estimate: bool
    delivery_per_kg: float
    offered_kg: int
    eff_cost: float              # risk-adjusted Tk per kg, used by the optimizer


def _effective_cost(price: float, delivery_per_kg: float, rating: Optional[float], alpha: float) -> float:
    r = NEW_FARMER_RATING if rating is None else rating
    r = min(max(r, 0.0), MAX_RATING)
    premium = (1 - alpha) * MAX_RATING_PREMIUM * (MAX_RATING - r) / MAX_RATING
    return (price + delivery_per_kg) * (1 + premium)


def _solve(cands: list[_Cand], need: int, max_share: float, max_farmers: int) -> Optional[dict[int, int]]:
    """Cheapest way to take `need` kg. Returns {candidate index: kg}."""
    n = len(cands)
    if n == 0 or sum(c.offered_kg for c in cands) < need:
        return None
    ub = np.array([min(c.offered_kg, math.ceil(max_share * need)) for c in cands], dtype=float)
    lb = np.minimum(MIN_TAKE_KG, ub)

    # variables: x_0..x_{n-1} = kg taken, y_0..y_{n-1} = 1 if farmer used
    cost = np.concatenate([[c.eff_cost for c in cands], np.full(n, PICKUP_STOP_FEE_TK)])
    rows, lo, hi = [], [], []
    rows.append(np.r_[np.ones(n), np.zeros(n)]); lo.append(need); hi.append(np.inf)         # cover need
    rows.append(np.r_[np.zeros(n), np.ones(n)]); lo.append(0); hi.append(max_farmers)       # farmer count
    for i in range(n):
        r = np.zeros(2 * n); r[i] = 1; r[n + i] = -ub[i]
        rows.append(r); lo.append(-np.inf); hi.append(0)                                    # x <= ub*y
        r = np.zeros(2 * n); r[i] = 1; r[n + i] = -lb[i]
        rows.append(r); lo.append(0); hi.append(np.inf)                                     # x >= lb*y

    res = milp(
        cost,
        constraints=LinearConstraint(np.array(rows), lo, hi),
        integrality=np.ones(2 * n),
        bounds=Bounds(np.zeros(2 * n), np.r_[ub, np.ones(n)]),
    )
    if not res.success or res.x is None:
        return None
    x = np.rint(res.x[:n]).astype(int)
    picked = {i: int(x[i]) for i in range(n) if x[i] > 0}
    return picked if sum(picked.values()) >= need else None


def _select(cands: list[_Cand], need: int) -> tuple[dict[int, int], list[str]]:
    notes: list[str] = []
    supply = sum(c.offered_kg for c in cands)
    target = min(need, supply)
    if target <= 0:
        return {}, notes
    attempts = [
        (MAX_SHARE_PER_FARMER, MAX_FARMERS, None),
        (1.0, MAX_FARMERS, "No single farmer could be kept under the per-farmer share limit, so it was relaxed."),
        (1.0, len(cands), f"More than {MAX_FARMERS} farmers were needed to cover the quantity."),
    ]
    for share, k, note in attempts:
        picked = _solve(cands, target, share, k)
        if picked:
            if note:
                notes.append(note)
            return picked, notes
    return {}, notes


# ---------------------------------------------------------------------------
# Service function
# ---------------------------------------------------------------------------
def _q2(v) -> Decimal:
    return Decimal(str(v)).quantize(Decimal("0.01"))

def _serialize_bid(db: Session, r: Bid) -> BidOut:
    farmer = db.get(User, r.farmer_id)
    union = db.get(UnionModel, r.pickup_union_id)   # CHANGE: your unions model class name

    return BidOut(
        bid_id=r.bid_id,
        request_id=r.request_id,
        farmer_id=r.farmer_id,
        farmer_name=farmer.full_name,
        offered_qty_kg=r.offered_qty_kg,
        price_per_kg=r.price_per_kg,
        ready_by=r.ready_by,
        pickup_union_id=r.pickup_union_id,
        pickup_union_en=union.name_en,
        pickup_union_bn=union.name_bn,
        pickup_address=r.pickup_address,
        note=r.note,
        accepted_qty_kg=r.accepted_qty_kg,
        status=r.status,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def get_optimized_bid(
    request_id: UUID,
    current_user: User,
    db: Session,
    alpha: float = 0.6,
    include_new_farmers: bool = True,
    cutoff_rating: Optional[float] = None,
) -> BestBids:
    req = db.get(BuyRequest, request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    if req.buyer_id != current_user.user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only author can view")

    if not 0.0 <= alpha <= 1.0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="alpha must be between 0 and 1.")

    needed = max(Decimal(req.quantity_kg) - Decimal(req.filled_qty_kg), Decimal("0"))

    rows = db.scalars(
        select(Bid).where(
            Bid.request_id == request_id,
            Bid.status == "submitted",
            Bid.ready_by <= req.needed_by,
        )
    ).all()

    def empty(notes: list[str]) -> BestBids:
        return BestBids(fulfilled=Decimal("0"), remaining=needed, choosen_bids=[],
                        needed_qty_kg=needed, notes=notes)

    if needed <= 0:
        return empty(["This request is already fully filled."])
    if not rows:
        return empty(["No eligible bids (submitted and ready by the needed-by date)."])

    ratings = dict(
        db.execute(select(User.user_id, User.avg_rating).where(User.user_id.in_({r.farmer_id for r in rows}))).all()
    )
    distances, fallback_unions = _road_distances_km(
        db, {r.pickup_union_id for r in rows}, req.delivery_union_id
    )

    cands: list[_Cand] = []
    for r in rows:
        rating = None if ratings.get(r.farmer_id) is None else float(ratings[r.farmer_id])
        if rating is None:
            if not include_new_farmers:
                continue
        elif cutoff_rating is not None and rating < cutoff_rating:
            continue
        offered = math.floor(float(r.offered_qty_kg))
        if offered <= 0:
            continue
        km = distances[r.pickup_union_id]
        delivery_per_kg = TK_PER_TONNE_KM * km / 1000.0 + HANDLING_TK_PER_KG
        price = float(r.price_per_kg)
        cands.append(_Cand(
            bid=r, rating=rating, price=price, distance_km=km,
            distance_is_estimate=r.pickup_union_id in fallback_unions,
            delivery_per_kg=delivery_per_kg, offered_kg=offered,
            eff_cost=_effective_cost(price, delivery_per_kg, rating, alpha),
        ))

    if not cands:
        return empty(["No bids left after applying the rating / new-farmer filters."])
    
    print(req.quantity_kg, req.filled_qty_kg, needed, math.floor(needed))
    print(len(rows), len(cands))
    print(sum(c.offered_kg for c in cands))

    picked, notes = _select(cands, math.floor(needed))
    print(picked, notes)

    chosen: list[ChosenBidOut] = []
    goods_total = delivery_total = Decimal("0")
    fulfilled = Decimal("0")
    for i, kg in sorted(picked.items(), key=lambda t: -t[1]):
        c = cands[i]
        goods = _q2(Decimal(kg) * Decimal(c.bid.price_per_kg))
        delivery = _q2(kg * c.delivery_per_kg + PICKUP_STOP_FEE_TK)
        line = goods + delivery
        chosen.append(ChosenBidOut(
            **_serialize_bid(db, c.bid).model_dump(),
            chosen_qty_kg=Decimal(kg),
            farmer_rating=None if c.rating is None else _q2(c.rating),
            distance_km=_q2(c.distance_km),
            distance_is_estimate=c.distance_is_estimate,
            goods_cost=goods,
            delivery_cost=delivery,
            line_total=line,
            landed_cost_per_kg=_q2(line / Decimal(kg)),
        ))
        goods_total += goods
        delivery_total += delivery
        fulfilled += Decimal(kg)

    remaining = max(needed - fulfilled, Decimal("0"))
    if remaining > 0:
        notes.append(f"Eligible farmers can supply only {fulfilled} kg; {remaining} kg is still unfilled.")
    if any(c.distance_is_estimate for c in chosen):
        notes.append("For some farmers the road distance could not be fetched, so an estimate was used.")

    total = goods_total + delivery_total
    return BestBids(
        fulfilled=fulfilled,
        remaining=remaining,
        choosen_bids=chosen,
        needed_qty_kg=needed,
        goods_cost=goods_total,
        delivery_cost=delivery_total,
        total_cost=total,
        avg_cost_per_kg=_q2(total / fulfilled) if fulfilled else None,
        notes=notes,
    )
