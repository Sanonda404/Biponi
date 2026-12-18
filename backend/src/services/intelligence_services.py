"""Milestone 6 agricultural intelligence: geographic aggregations of real marketplace data.

Calculation rules (also in docs/milestone-6/AGRICULTURAL_INTELLIGENCE.md):

* AVAILABILITY = listings a buyer can act on now (listing_services.available_condition:
  status 'active', available_qty_kg > 0, not past expires_at). Quantities are
  available_qty_kg summed per selling unit ('kg' or 'piece') and never added across units.
  Listings counts and distinct farmers are per unit as well.
* TRADES = orders with status other than 'cancelled', excluding sample orders. Each order is
  counted once (one row per order; no joins that can repeat it). Categories:
  active = confirmed / awaiting_driver / in_transit, completed = delivered / completed,
  disputed = disputed. Quantities are orders.quantity_kg summed per the listing's selling unit.
  The trade window filters on orders.confirmed_at.
* GEOGRAPHY = the listing's union -> upazila -> district -> division (an order's place is
  the listing it bought from: where the crop came from). Listings without a union are in the
  national totals and reported as `unlocated_listings`, never placed on the map.
* HISTORICAL = imported official statistics only (historical_crop_production). When more
  than one source covers a crop and period, the most recently published one is used. Annual
  rows (season 'all') are used when present; otherwise the seasonal rows (which do not
  overlap) are summed.

Results are cached in-process for INTELLIGENCE_CACHE_SECONDS (default 60 s): the map can ask
for the same aggregation many times while someone explores, and a minute of staleness is
acceptable for market overviews. Set it to 0 to disable caching.
"""

from __future__ import annotations

import os
import threading
import time
import unicodedata
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Callable

from sqlalchemy import Select, case, func, literal, literal_column, or_, select
from sqlalchemy.orm import Session

from src.models.models import (
    AgriDataSource,
    Crop,
    District,
    Division,
    HistoricalCropProduction,
    Listing,
    Order,
    Upazila,
)
from src.models.models import Union as UnionModel
from src.schemas.enums import OrderStatus
from src.schemas.intelligence import (
    MAX_PLACE_RESULTS,
    TOP_N,
    TRADE_WINDOW_DAYS,
    AreaStat,
    AreaStatsOut,
    AvailabilityStat,
    DataSourceOut,
    HierarchyOut,
    HierarchyPlace,
    HistoricalOut,
    HistoricalRow,
    Level,
    OverviewOut,
    PlaceHit,
    RankingMetric,
    RankingOut,
    RankingRow,
    TradeStat,
    TradeWindow,
    UnitName,
    UnitQuantity,
)
from src.schemas.marketplace import CropSummary
from src.services.listing_services import available_condition, in_group
from src.services.trade_common import E_CROP, invalid

E_LEVEL_PARENT = "Choose an upazila or district to see union-level figures."

ACTIVE_ORDER = (OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT)
COMPLETED_ORDER = (OrderStatus.DELIVERED, OrderStatus.COMPLETED)
DISPUTED_ORDER = (OrderStatus.DISPUTED,)


def _status_value(status: Any) -> str:
    return getattr(status, "value", status)


# ---------------------------------------------------------------------------
# cache
# ---------------------------------------------------------------------------
def _cache_seconds() -> float:
    try:
        return max(0.0, float(os.environ.get("INTELLIGENCE_CACHE_SECONDS", "60")))
    except ValueError:
        return 60.0


_cache: dict[tuple, tuple[float, Any]] = {}
_cache_lock = threading.Lock()
_CACHE_MAX_ENTRIES = 512


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _cached(key: tuple, build: Callable[[], Any]) -> Any:
    ttl = _cache_seconds()
    if ttl <= 0:
        return build()
    now = time.monotonic()
    with _cache_lock:
        hit = _cache.get(key)
        if hit is not None and hit[0] > now:
            return hit[1]
    value = build()
    with _cache_lock:
        if len(_cache) >= _CACHE_MAX_ENTRIES:
            for stale in [k for k, (expires, _) in _cache.items() if expires <= now] or list(_cache)[:64]:
                _cache.pop(stale, None)
        _cache[key] = (now + ttl, value)
    return value


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# shared pieces
# ---------------------------------------------------------------------------
def crop_summary_or_422(db: Session, crop_id: int | None) -> CropSummary | None:
    if crop_id is None:
        return None
    row = db.execute(
        select(Crop.crop_id, Crop.name_en, Crop.name_bn, Crop.category, Crop.default_unit)
        .where(Crop.crop_id == crop_id)
    ).first()
    if row is None:
        raise invalid(E_CROP)
    return CropSummary(crop_id=row.crop_id, name_en=row.name_en, name_bn=row.name_bn,
                       category=row.category, default_unit=row.default_unit)


_AREA_COLUMN = {
    "division": District.division_id,
    "district": District.district_id,
    "upazila": Upazila.upazila_id,
    "union": UnionModel.union_id,
}


def _located(stmt: Select, union_column: Any, *, outer: bool = False) -> Select:
    join = stmt.outerjoin if outer else stmt.join
    stmt = join(UnionModel, UnionModel.union_id == union_column)
    join = stmt.outerjoin if outer else stmt.join
    stmt = join(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
    join = stmt.outerjoin if outer else stmt.join
    return join(District, District.district_id == Upazila.district_id)


def _parent_filter(stmt: Select, level: Level, parent_id: int | None) -> Select:
    if parent_id is None:
        return stmt
    parent = {"division": None, "district": District.division_id, "upazila": District.district_id,
              "union": Upazila.upazila_id}[level]
    return stmt.where(parent == parent_id) if parent is not None else stmt


def _scope(crop_id: int | None, group: str | None) -> list[Any]:
    """Listing conditions for one product, one product group (migration 016) or everything."""
    where: list[Any] = []
    if crop_id is not None:
        where.append(Listing.crop_id == crop_id)
    if group is not None:
        where.append(Listing.crop_id.in_(select(Crop.crop_id).where(in_group(group))))
    return where


def _window_start(window: TradeWindow) -> datetime | None:
    days = TRADE_WINDOW_DAYS[window]
    return _now() - timedelta(days=days) if days else None


def _availability_rows(db: Session, crop_id: int | None, group: list[Any], where: list[Any]) -> list[Any]:
    stmt = select(
        *group,
        Listing.selling_unit.label("unit"),
        func.coalesce(func.sum(Listing.available_qty_kg), 0).label("quantity"),
        func.count(Listing.listing_id).label("listings"),
        func.count(func.distinct(Listing.farmer_id)).label("farmers"),
    ).select_from(Listing)
    stmt = stmt.where(available_condition(), *where)
    if crop_id is not None:
        stmt = stmt.where(Listing.crop_id == crop_id)
    return list(db.execute(stmt.group_by(*group, Listing.selling_unit)).all())


def _trade_rows(db: Session, crop_id: int | None, window: TradeWindow, group: list[Any], where: list[Any],
                *, include_cancelled: bool = False) -> list[Any]:
    stmt = select(
        *group,
        Listing.selling_unit.label("unit"),
        Order.status.label("status"),
        func.count(Order.order_id).label("orders"),
        func.coalesce(func.sum(Order.quantity_kg), 0).label("quantity"),
    ).select_from(Order).join(Listing, Listing.listing_id == Order.listing_id)
    stmt = stmt.where(or_(Order.is_sample_order.is_(None), Order.is_sample_order.is_(False)), *where)
    if not include_cancelled:
        stmt = stmt.where(Order.status != OrderStatus.CANCELLED)
    if crop_id is not None:
        stmt = stmt.where(Listing.crop_id == crop_id)
    start = _window_start(window)
    if start is not None:
        stmt = stmt.where(Order.confirmed_at >= start)
    return list(db.execute(stmt.group_by(*group, Listing.selling_unit, Order.status)).all())


def _unit(value: Any) -> UnitName:
    return "piece" if _status_value(value) == "piece" else "kg"


def _add_trade(stat: dict[str, Any], row: Any) -> None:
    status = _status_value(row.status)
    stat["orders"] += row.orders
    if status in (s.value for s in ACTIVE_ORDER):
        stat["active"] += row.orders
    elif status in (s.value for s in COMPLETED_ORDER):
        stat["completed"] += row.orders
    elif status in (s.value for s in DISPUTED_ORDER):
        stat["disputed"] += row.orders
    unit = _unit(row.unit)
    stat["quantities"][unit] = stat["quantities"].get(unit, Decimal(0)) + Decimal(row.quantity)


def _new_trade() -> dict[str, Any]:
    return {"orders": 0, "active": 0, "completed": 0, "disputed": 0, "quantities": {}}


def _trade_out(stat: dict[str, Any]) -> TradeStat:
    return TradeStat(
        orders=stat["orders"], active=stat["active"], completed=stat["completed"], disputed=stat["disputed"],
        quantities=[UnitQuantity(unit=u, quantity=q) for u, q in sorted(stat["quantities"].items())],
    )


def _availability_out(rows: list[Any]) -> list[AvailabilityStat]:
    merged: dict[str, dict[str, Any]] = {}
    for row in rows:
        unit = _unit(row.unit)
        item = merged.setdefault(unit, {"quantity": Decimal(0), "listings": 0, "farmers": 0})
        item["quantity"] += Decimal(row.quantity)
        item["listings"] += row.listings
        item["farmers"] += row.farmers
    return [AvailabilityStat(unit=u, **v) for u, v in sorted(merged.items())]


def _area_names(db: Session, level: Level, ids: set[int]) -> dict[int, tuple[str, str, int | None]]:
    if not ids:
        return {}
    model, key, parent = {
        "division": (Division, Division.division_id, None),
        "district": (District, District.district_id, District.division_id),
        "upazila": (Upazila, Upazila.upazila_id, Upazila.district_id),
        "union": (UnionModel, UnionModel.union_id, UnionModel.upazila_id),
    }[level]
    columns = [key, model.name_en, model.name_bn, parent if parent is not None else literal(None)]
    return {r[0]: (r[1], r[2], r[3]) for r in db.execute(select(*columns).where(key.in_(ids))).all()}


# ---------------------------------------------------------------------------
# public API
# ---------------------------------------------------------------------------
def area_stats(db: Session, *, crop_id: int | None, level: Level, parent_id: int | None,
               window: TradeWindow, group: str | None = None) -> AreaStatsOut:
    if level == "union" and parent_id is None:
        raise invalid(E_LEVEL_PARENT)
    crop = crop_summary_or_422(db, crop_id)

    def build() -> AreaStatsOut:
        area = _AREA_COLUMN[level].label("area_id")
        crop_where = _scope(crop_id, group)
        availability = list(db.execute(
            _parent_filter(_located(
                select(area, Listing.selling_unit.label("unit"),
                       func.coalesce(func.sum(Listing.available_qty_kg), 0).label("quantity"),
                       func.count(Listing.listing_id).label("listings"),
                       func.count(func.distinct(Listing.farmer_id)).label("farmers")).select_from(Listing),
                Listing.union_id), level, parent_id)
            .where(available_condition(), *crop_where)
            .group_by(area, Listing.selling_unit)
        ).all())

        trade_stmt = _parent_filter(_located(
            select(area, Listing.selling_unit.label("unit"), Order.status.label("status"),
                   func.count(Order.order_id).label("orders"),
                   func.coalesce(func.sum(Order.quantity_kg), 0).label("quantity"))
            .select_from(Order).join(Listing, Listing.listing_id == Order.listing_id),
            Listing.union_id), level, parent_id
        ).where(
            Order.status != OrderStatus.CANCELLED,
            or_(Order.is_sample_order.is_(None), Order.is_sample_order.is_(False)),
            *crop_where,
        )
        start = _window_start(window)
        if start is not None:
            trade_stmt = trade_stmt.where(Order.confirmed_at >= start)
        trades = list(db.execute(trade_stmt.group_by(area, Listing.selling_unit, Order.status)).all())

        by_area_availability: dict[int, list[Any]] = defaultdict(list)
        for row in availability:
            by_area_availability[row.area_id].append(row)
        by_area_trades: dict[int, dict[str, Any]] = defaultdict(_new_trade)
        for row in trades:
            _add_trade(by_area_trades[row.area_id], row)

        ids = set(by_area_availability) | set(by_area_trades)
        names = _area_names(db, level, ids)
        areas = [
            AreaStat(
                level=level, area_id=area_id, name_en=names[area_id][0], name_bn=names[area_id][1],
                parent_id=names[area_id][2],
                availability=_availability_out(by_area_availability.get(area_id, [])),
                trades=_trade_out(by_area_trades[area_id]) if area_id in by_area_trades else TradeStat(),
            )
            for area_id in sorted(ids) if area_id in names
        ]
        return AreaStatsOut(crop=crop, level=level, parent_id=parent_id, window=window, areas=areas,
                            generated_at=_now())

    return _cached(("areas", crop_id, group, level, parent_id, window), build)


def overview(db: Session, *, crop_id: int | None, window: TradeWindow, group: str | None = None) -> OverviewOut:
    crop = crop_summary_or_422(db, crop_id)

    def build() -> OverviewOut:
        crop_where = _scope(crop_id, group)
        availability = _availability_rows(db, None, [], crop_where)
        trades = _trade_rows(db, None, window, [], crop_where, include_cancelled=True)
        stat = _new_trade()
        cancelled = 0
        for row in trades:
            if _status_value(row.status) == OrderStatus.CANCELLED.value:
                cancelled += row.orders
            else:
                _add_trade(stat, row)
        unlocated = db.scalar(
            select(func.count(Listing.listing_id)).where(available_condition(), Listing.union_id.is_(None), *crop_where)
        ) or 0
        districts = db.scalar(
            _located(select(func.count(func.distinct(District.district_id))).select_from(Listing), Listing.union_id)
            .where(available_condition(), *crop_where)
        ) or 0
        hist = select(func.count(HistoricalCropProduction.record_id))
        if crop_id is not None:
            hist = hist.where(HistoricalCropProduction.crop_id == crop_id)
        if group is not None:
            hist = hist.where(HistoricalCropProduction.crop_id.in_(select(Crop.crop_id).where(in_group(group))))
        return OverviewOut(
            crop=crop, window=window, availability=_availability_out(availability), trades=_trade_out(stat),
            cancelled_orders=cancelled, unlocated_listings=unlocated, districts_with_stock=districts,
            historical_available=(db.scalar(hist) or 0) > 0, generated_at=_now(),
        )

    return _cached(("overview", crop_id, group, window), build)


def _historical_rows(db: Session, crop_id: int | None, period: str | None) -> tuple[list[str], str | None, str | None, list[Any]]:
    """(periods available, chosen period, season used, rows by district) for one crop."""
    base = select(HistoricalCropProduction.reference_period).distinct()
    if crop_id is not None:
        base = base.where(HistoricalCropProduction.crop_id == crop_id)
    periods = sorted((p for (p,) in db.execute(base).all()), reverse=True)
    if not periods:
        return [], None, None, []
    chosen = period if period in periods else periods[0]
    scope = [HistoricalCropProduction.reference_period == chosen]
    if crop_id is not None:
        scope.append(HistoricalCropProduction.crop_id == crop_id)
    # the most recently published source for this crop and period
    source = db.execute(
        select(AgriDataSource.source_id, AgriDataSource.source_key)
        .join(HistoricalCropProduction, HistoricalCropProduction.source_id == AgriDataSource.source_id)
        .where(*scope)
        .order_by(AgriDataSource.publication_year.desc(), AgriDataSource.imported_at.desc(), AgriDataSource.source_id.desc())
        .limit(1)
    ).first()
    scope.append(HistoricalCropProduction.source_id == source.source_id)
    has_annual = db.scalar(select(func.count()).select_from(HistoricalCropProduction)
                           .where(*scope, HistoricalCropProduction.season == "all")) or 0
    season_where = (HistoricalCropProduction.season == "all") if has_annual else (HistoricalCropProduction.season != "all")
    rows = db.execute(
        select(
            District.district_id, District.name_en, District.name_bn,
            func.sum(HistoricalCropProduction.production_tonnes).label("tonnes"),
            func.sum(HistoricalCropProduction.area_hectares).label("hectares"),
            func.count(HistoricalCropProduction.area_hectares).label("with_area"),
            func.count().label("rows"),
        )
        .select_from(HistoricalCropProduction)
        .join(District, District.district_id == HistoricalCropProduction.district_id)
        .where(*scope, season_where)
        .group_by(District.district_id, District.name_en, District.name_bn)
        .order_by(func.sum(HistoricalCropProduction.production_tonnes).desc(), District.district_id)
    ).all()
    return periods, chosen, "all" if has_annual else "seasons", [(r, source.source_key) for r in rows]


def historical(db: Session, *, crop_id: int | None, period: str | None) -> HistoricalOut:
    crop = crop_summary_or_422(db, crop_id)

    def build() -> HistoricalOut:
        periods, chosen, season, rows = _historical_rows(db, crop_id, period)
        keys = {key for _, key in rows}
        sources = [
            DataSourceOut.model_validate(s)
            for s in db.execute(select(AgriDataSource).where(AgriDataSource.source_key.in_(keys))
                                .order_by(AgriDataSource.publication_year.desc())).scalars()
        ] if keys else []
        return HistoricalOut(
            crop=crop, available=bool(rows), periods=periods, period=chosen, season=season,
            rows=[HistoricalRow(district_id=r.district_id, name_en=r.name_en, name_bn=r.name_bn,
                                production_tonnes=r.tonnes,
                                area_hectares=r.hectares if r.with_area == r.rows else None,
                                source_key=key) for r, key in rows],
            sources=sources,
        )

    return _cached(("historical", crop_id, period), build)


def rankings(db: Session, *, crop_id: int | None, metric: RankingMetric, unit: UnitName, window: TradeWindow,
             period: str | None, group: str | None = None) -> RankingOut:
    crop = crop_summary_or_422(db, crop_id)

    def build() -> RankingOut:
        crop_where = _scope(crop_id, group)
        district = (District.district_id, District.name_en, District.name_bn)
        chosen_period: str | None = None
        out_unit: str
        if metric == "historical" and group not in (None, "crops"):
            values = []  # official production data covers crops only
            out_unit = "tonnes"
        elif metric == "historical":
            _, chosen_period, _, hist = _historical_rows(db, crop_id, period)
            values = [(r.district_id, r.name_en, r.name_bn, Decimal(r.tonnes)) for r, _ in hist]
            out_unit = "tonnes"
        elif metric == "availability":
            value = func.coalesce(func.sum(Listing.available_qty_kg), 0)
            stmt = _located(select(*district, value.label("value")).select_from(Listing), Listing.union_id)
            stmt = stmt.where(available_condition(), Listing.selling_unit == unit, *crop_where)
            values = [tuple(r) for r in db.execute(stmt.group_by(*district)).all()]
            out_unit = unit
        else:
            if metric == "trade_count":
                value = func.count(Order.order_id)
                out_unit = "orders"
            else:
                value = func.coalesce(func.sum(Order.quantity_kg), 0)
                out_unit = unit
            stmt = _located(
                select(*district, value.label("value")).select_from(Order)
                .join(Listing, Listing.listing_id == Order.listing_id), Listing.union_id
            ).where(Order.status != OrderStatus.CANCELLED,
                    or_(Order.is_sample_order.is_(None), Order.is_sample_order.is_(False)), *crop_where)
            if metric == "trade_quantity":
                stmt = stmt.where(Listing.selling_unit == unit)
            start = _window_start(window)
            if start is not None:
                stmt = stmt.where(Order.confirmed_at >= start)
            values = [tuple(r) for r in db.execute(stmt.group_by(*district)).all()]
        ranked = sorted((v for v in values if Decimal(v[3]) > 0), key=lambda v: (-Decimal(v[3]), v[0]))[:TOP_N]
        rows = [RankingRow(rank=i + 1, district_id=v[0], name_en=v[1], name_bn=v[2], value=Decimal(v[3]),
                           unit=out_unit) for i, v in enumerate(ranked)]
        return RankingOut(crop=crop, metric=metric, unit=out_unit, window=window, period=chosen_period,
                          rows=rows, available=bool(rows), generated_at=_now())

    return _cached(("rankings", crop_id, group, metric, unit, window, period), build)


def normalize_place_query(q: str) -> str:
    """NFC (Bangla nukta forms), no zero-width joiners, collapsed whitespace."""
    text = unicodedata.normalize("NFC", q).replace("‌", "").replace("‍", "")
    return " ".join(text.split())


def _like(text: str) -> str:
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def search_places(db: Session, q: str) -> list[PlaceHit]:
    query = normalize_place_query(q)
    if not query:
        return []
    pattern = _like(query)

    def bn(model: Any):
        # Bangla names may be stored with precomposed or decomposed nukta letters (U+09DC
        # vs U+09A1 U+09BC); compare both sides in NFC so either spelling matches.
        return func.normalize(model.name_bn, literal_column("NFC"))

    def match(model: Any):
        return or_(model.name_en.ilike(pattern, escape="\\"), bn(model).ilike(pattern, escape="\\"))

    def rank(model: Any):
        # exact name first, then prefix, then anywhere
        lowered = query.lower()
        return case(
            (or_(func.lower(model.name_en) == lowered, bn(model) == query), 0),
            (or_(func.lower(model.name_en).like(_like(lowered)[1:], escape="\\"),
                 bn(model).like(_like(query)[1:], escape="\\")), 1),
            else_=2,
        )

    hits: list[PlaceHit] = []
    for row in db.execute(select(Division).where(match(Division)).order_by(rank(Division), Division.name_en)
                          .limit(MAX_PLACE_RESULTS)).scalars():
        hits.append(PlaceHit(level="division", id=row.division_id, name_en=row.name_en, name_bn=row.name_bn,
                             division_id=row.division_id))
    for row in db.execute(select(District).where(match(District)).order_by(rank(District), District.name_en)
                          .limit(MAX_PLACE_RESULTS)).scalars():
        hits.append(PlaceHit(level="district", id=row.district_id, name_en=row.name_en, name_bn=row.name_bn,
                             division_id=row.division_id, district_id=row.district_id))
    up = db.execute(
        select(Upazila.upazila_id, Upazila.name_en, Upazila.name_bn, District.district_id, District.division_id,
               District.name_en.label("d_en"), District.name_bn.label("d_bn"))
        .join(District, District.district_id == Upazila.district_id)
        .where(match(Upazila)).order_by(rank(Upazila), Upazila.name_en).limit(MAX_PLACE_RESULTS)
    ).all()
    for r in up:
        hits.append(PlaceHit(level="upazila", id=r.upazila_id, name_en=r.name_en, name_bn=r.name_bn,
                             division_id=r.division_id, district_id=r.district_id, upazila_id=r.upazila_id,
                             district_name_en=r.d_en, district_name_bn=r.d_bn))
    un = db.execute(
        select(UnionModel.union_id, UnionModel.name_en, UnionModel.name_bn, Upazila.upazila_id,
               Upazila.name_en.label("u_en"), Upazila.name_bn.label("u_bn"), District.district_id,
               District.division_id, District.name_en.label("d_en"), District.name_bn.label("d_bn"))
        .join(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .join(District, District.district_id == Upazila.district_id)
        .where(match(UnionModel)).order_by(rank(UnionModel), UnionModel.name_en).limit(MAX_PLACE_RESULTS)
    ).all()
    for r in un:
        hits.append(PlaceHit(level="union", id=r.union_id, name_en=r.name_en, name_bn=r.name_bn,
                             division_id=r.division_id, district_id=r.district_id, upazila_id=r.upazila_id,
                             district_name_en=r.d_en, district_name_bn=r.d_bn,
                             upazila_name_en=r.u_en, upazila_name_bn=r.u_bn))
    return hits[:MAX_PLACE_RESULTS]


def hierarchy(db: Session) -> HierarchyOut:
    def build() -> HierarchyOut:
        divisions = [HierarchyPlace(id=d.division_id, name_en=d.name_en, name_bn=d.name_bn)
                     for d in db.execute(select(Division).order_by(Division.name_en)).scalars()]
        districts = [HierarchyPlace(id=d.district_id, name_en=d.name_en, name_bn=d.name_bn, parent_id=d.division_id)
                     for d in db.execute(select(District).order_by(District.name_en)).scalars()]
        return HierarchyOut(divisions=divisions, districts=districts)

    return _cached(("hierarchy",), build)


__all__ = [
    "area_stats", "clear_cache", "hierarchy", "historical", "normalize_place_query", "overview", "rankings",
    "search_places",
]
