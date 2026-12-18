from __future__ import annotations

import asyncio
import math
import os
import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Iterable, Mapping, Optional, Sequence

import httpx
import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

from sqlalchemy import select
from src.models.buy_requests import Bid, BuyRequest

@dataclass(frozen=True)
class CostConfig:
    # Delivery model: assumes a consolidated, reasonably full truck.
    # ~Tk 5-7 per tonne-km is a rough 2026 starting point; calibrate with real invoices.
    tk_per_tonne_km: float = 6.0
    pickup_stop_fee: float = 500.0      # fixed Tk per farmer used (extra stop / coordination)
    handling_tk_per_kg: float = 0.0     # labour + sacks, if the company pays it

    default_rating: float = 3.5         # used when a farmer has no rating yet
    min_take_kg: int = 50               # don't create tiny pickups
    max_farmers: int = 5


@dataclass(frozen=True)
class Preset:
    name: str
    alpha: float        # rating risk premium: cost *= 1 + alpha * (5 - rating) / 5
    min_rating: float   # hard filter
    max_share: float    # max fraction of the order from one farmer


PRESETS: tuple[Preset, ...] = (
    Preset("cheapest", alpha=0.0, min_rating=0.0, max_share=0.7),
    Preset("balanced", alpha=0.15, min_rating=3.0, max_share=0.5),
    Preset("most_reliable", alpha=0.4, min_rating=4.0, max_share=0.4),
)

# --------------------------------------------------------------------------- #
# Google Distance Matrix
# --------------------------------------------------------------------------- #


class DistanceMatrixClient:
    """Road distance (km) from many origins to ONE destination.

    Limits: 25 origins per request. Results are cached per (origin, destination).
    Note: Google lists Distance Matrix as a legacy API; the Routes API
    (computeRouteMatrix) is its successor if you migrate later.
    """

    URL = "https://maps.googleapis.com/maps/api/distancematrix/json"
    MAX_ORIGINS = 25

    def __init__(self, api_key: Optional[str] = None, timeout: float = 10.0):
        self.api_key = api_key or os.environ["GOOGLE_MAPS_API_KEY"]
        self.timeout = timeout
        self._cache: dict[tuple[str, str], Optional[float]] = {}

    async def distances_km(self, origins: Iterable[str], destination: str) -> dict[str, Optional[float]]:
        unique = list(dict.fromkeys(origins))
        todo = [o for o in unique if (o, destination) not in self._cache]
        chunks = [todo[i:i + self.MAX_ORIGINS] for i in range(0, len(todo), self.MAX_ORIGINS)]
        async with httpx.AsyncClient(timeout=self.timeout) as http:
            await asyncio.gather(*(self._fetch(http, c, destination) for c in chunks))
        return {o: self._cache.get((o, destination)) for o in unique}

    async def _fetch(self, http: httpx.AsyncClient, origins: list[str], destination: str) -> None:
        resp = await http.get(
            self.URL,
            params={
                "origins": "|".join(origins),
                "destinations": destination,
                "mode": "driving",
                "units": "metric",
                "region": "bd",
                "key": self.api_key,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        if data.get("status") != "OK":
            raise RuntimeError(f"Distance Matrix error: {data.get('status')} {data.get('error_message', '')}")
        for origin, row in zip(origins, data["rows"]):
            el = row["elements"][0]
            km = el["distance"]["value"] / 1000 if el.get("status") == "OK" else None
            self._cache[(origin, destination)] = km


# --------------------------------------------------------------------------- #
# Core optimizer (pure)
# --------------------------------------------------------------------------- #


@dataclass
class Candidate:
    bid_id: Any
    farmer_id: Any
    offered_kg: int
    price: float
    rating: float
    distance_km: float
    delivery_per_kg: float


def _build_candidates(
    bids: Sequence[Any],
    distance_km_by_bid: Mapping[Any, Optional[float]],
    ratings: Mapping[Any, float],
    cfg: CostConfig,
) -> tuple[list[Candidate], list[dict]]:
    cands: list[Candidate] = []
    skipped: list[dict] = []
    for b in bids:
        km = distance_km_by_bid.get(b.bid_id)
        if km is None:
            skipped.append({"bid_id": b.bid_id, "reason": "distance_unavailable"})
            continue
        offered = math.floor(float(b.offered_qty_kg))
        if offered <= 0:
            skipped.append({"bid_id": b.bid_id, "reason": "quantity_too_small"})
            continue
        cands.append(
            Candidate(
                bid_id=b.bid_id,
                farmer_id=b.farmer_id,
                offered_kg=offered,
                price=float(b.price_per_kg),
                rating=float(ratings.get(b.farmer_id, cfg.default_rating)),
                distance_km=km,
                delivery_per_kg=cfg.tk_per_tonne_km * km / 1000.0 + cfg.handling_tk_per_kg,
            )
        )
    return cands, skipped


def _solve(
    cands: Sequence[Candidate],
    need: int,
    alpha: float,
    max_share: float,
    max_farmers: int,
    cfg: CostConfig,
) -> Optional[list[tuple[Candidate, int]]]:
    n = len(cands)
    if n == 0 or sum(c.offered_kg for c in cands) < need:
        return None

    eff = np.array([(c.price + c.delivery_per_kg) * (1 + alpha * (5 - c.rating) / 5) for c in cands])
    ub = np.array([min(c.offered_kg, math.ceil(max_share * need)) for c in cands], dtype=float)
    lb = np.minimum(cfg.min_take_kg, ub)

    # variables: x_0..x_{n-1} (kg taken), y_0..y_{n-1} (1 if farmer is used)
    cost = np.concatenate([eff, np.full(n, cfg.pickup_stop_fee)])

    rows, lo, hi = [], [], []
    rows.append(np.r_[np.ones(n), np.zeros(n)]); lo.append(need); hi.append(np.inf)            # cover demand
    rows.append(np.r_[np.zeros(n), np.ones(n)]); lo.append(0); hi.append(max_farmers)          # farmer count
    for i in range(n):
        r = np.zeros(2 * n); r[i] = 1; r[n + i] = -ub[i]
        rows.append(r); lo.append(-np.inf); hi.append(0)                                       # x_i <= ub_i * y_i
        r = np.zeros(2 * n); r[i] = 1; r[n + i] = -lb[i]
        rows.append(r); lo.append(0); hi.append(np.inf)                                        # x_i >= lb_i * y_i

    res = milp(
        cost,
        constraints=LinearConstraint(np.array(rows), lo, hi),
        integrality=np.ones(2 * n),
        bounds=Bounds(np.zeros(2 * n), np.r_[ub, np.ones(n)]),
    )
    if not res.success or res.x is None:
        return None
    x = np.rint(res.x[:n]).astype(int)
    picked = [(cands[i], int(x[i])) for i in range(n) if x[i] > 0]
    return picked if sum(q for _, q in picked) >= need else None


def _summarize(picked: Sequence[tuple[Candidate, int]], cfg: CostConfig) -> dict:
    items = []
    goods = delivery = 0.0
    for c, kg in picked:
        line_goods = kg * c.price
        line_delivery = kg * c.delivery_per_kg + cfg.pickup_stop_fee
        goods += line_goods
        delivery += line_delivery
        items.append(
            {
                "bid_id": c.bid_id,
                "farmer_id": c.farmer_id,
                "quantity_kg": kg,
                "price_per_kg": round(c.price, 2),
                "rating": c.rating,
                "distance_km": round(c.distance_km, 1),
                "goods_cost": round(line_goods, 2),
                "delivery_cost": round(line_delivery, 2),
            }
        )
    total_kg = sum(q for _, q in picked)
    return {
        "items": sorted(items, key=lambda i: -i["quantity_kg"]),
        "total_kg": total_kg,
        "farmers": len(picked),
        "goods_cost": round(goods, 2),
        "delivery_cost": round(delivery, 2),
        "total_cost": round(goods + delivery, 2),
        "landed_per_kg": round((goods + delivery) / total_kg, 2) if total_kg else None,
    }


def plan_bids(
    bids: Sequence[Any],
    need_kg: float,
    distance_km_by_bid: Mapping[Any, Optional[float]],
    ratings: Mapping[Any, float],
    cfg: CostConfig = CostConfig(),
    presets: Sequence[Preset] = PRESETS,
) -> dict:
    """Return one plan per preset (identical plans are merged)."""
    need = math.ceil(need_kg)
    all_cands, skipped = _build_candidates(bids, distance_km_by_bid, ratings, cfg)
    plans: list[dict] = []
    seen: dict[tuple, dict] = {}

    for p in presets:
        cands = [c for c in all_cands if c.rating >= p.min_rating]
        supply = sum(c.offered_kg for c in cands)
        if supply < need:
            plans.append({"preset": p.name, "feasible": False,
                          "reason": f"only {supply} kg available from farmers rated >= {p.min_rating}"})
            continue

        # Relax concentration / farmer-count limits step by step if needed.
        attempts = [
            (p.max_share, cfg.max_farmers, []),
            (1.0, cfg.max_farmers, ["max_share_relaxed"]),
            (1.0, len(cands), ["max_share_relaxed", "max_farmers_relaxed"]),
        ]
        picked, relaxed = None, []
        for share, k, note in attempts:
            picked = _solve(cands, need, p.alpha, share, k, cfg)
            if picked:
                relaxed = note
                break
        if not picked:
            plans.append({"preset": p.name, "feasible": False, "reason": "no feasible combination"})
            continue

        summary = _summarize(picked, cfg)
        key = tuple(sorted((str(i["bid_id"]), i["quantity_kg"]) for i in summary["items"]))
        if key in seen:
            seen[key]["also_matches"].append(p.name)
            continue
        plan = {"preset": p.name, "feasible": True, "relaxed": relaxed, "also_matches": [], **summary}
        seen[key] = plan
        plans.append(plan)

    return {"need_kg": need, "plans": plans, "skipped_bids": skipped}



def _place(address: str, union_id: int, union_labels: Mapping[int, str]) -> str:
    """Build a geocodable string. Add 'Union, Upazila, District' labels for better accuracy."""
    parts = [address.strip(), union_labels.get(union_id, ""), "Bangladesh"]
    return ", ".join(p for p in parts if p)


async def find_optimized_bids(
    session,
    request_id: uuid.UUID,
    *,
    maps: DistanceMatrixClient,
    ratings: Mapping[uuid.UUID, float],
    union_labels: Optional[Mapping[int, str]] = None,
    cfg: CostConfig = CostConfig(),
) -> dict:

    union_labels = union_labels or {}
    req = await session.get(BuyRequest, request_id)
    if req is None:
        raise ValueError("buy request not found")

    remaining = Decimal(req.quantity_kg) - Decimal(req.filled_qty_kg)
    if remaining <= 0:
        return {"request_id": request_id, "need_kg": 0, "plans": [], "skipped_bids": []}

    bids = (
        await session.execute(
            select(Bid).where(
                Bid.request_id == request_id,
                Bid.status == "submitted",
                Bid.ready_by <= req.needed_by,
            )
        )
    ).scalars().all()

    destination = _place(req.delivery_address, req.delivery_union_id, union_labels)
    origin_by_bid = {b.bid_id: _place(b.pickup_address, b.pickup_union_id, union_labels) for b in bids}
    dist_by_origin = await maps.distances_km(origin_by_bid.values(), destination)
    distance_km_by_bid = {bid_id: dist_by_origin[o] for bid_id, o in origin_by_bid.items()}

    result = plan_bids(bids, float(remaining), distance_km_by_bid, ratings, cfg)
    result["request_id"] = request_id
    result["total_supply_kg"] = float(sum(b.offered_qty_kg for b in bids))
    return result