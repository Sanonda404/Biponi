"""Map positions from PostGIS WKB / EWKB values, without PostGIS or shapely on the app side.

The geography tables store areas (districts, upazilas, unions: MULTIPOLYGON, SRID 4326) and
collection points store a POINT. A map link needs one position:

* POINT: the point itself.
* POLYGON / MULTIPOLYGON: a representative point that lies INSIDE the area. It is the centroid
  of the largest part when that centroid is inside the part (holes included), otherwise the
  middle of the widest inside stretch of a horizontal line through the middle of the part
  (the same idea as PostGIS ST_PointOnSurface). It is approximate by nature: it shows the area,
  never a farm's exact location.

Both byte orders are read, ISO WKB and EWKB (with or without SRID), 2D or with Z / M (the extra
ordinates are ignored). Any other geometry type, or malformed or truncated data, gives None: a
position is never guessed.
"""

from __future__ import annotations

import math
import struct
from typing import Any

Ring = list[tuple[float, float]]
Polygon = list[Ring]  # outer ring first, then holes

_POINT, _POLYGON, _MULTIPOLYGON = 1, 3, 6
_EWKB_Z, _EWKB_M, _EWKB_SRID = 0x80000000, 0x40000000, 0x20000000
_HEADER_BYTES = 5  # byte order + type


class _Malformed(Exception):
    pass


class _Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def unpack(self, fmt: str) -> tuple:
        values = struct.unpack_from(fmt, self.data, self.pos)
        self.pos += struct.calcsize(fmt)
        return values

    def header(self) -> tuple[str, int, int]:
        """(struct byte order, geometry kind, ordinates per position)."""
        (flag,) = self.unpack("B")
        if flag not in (0, 1):
            raise _Malformed
        order = "<" if flag == 1 else ">"
        (raw,) = self.unpack(order + "I")
        if raw & _EWKB_SRID:
            self.unpack(order + "I")
        dims = 2 + bool(raw & _EWKB_Z) + bool(raw & _EWKB_M)
        code = raw & 0x0FFFFFFF
        iso_dims = code // 1000  # ISO WKB: 1000 Z, 2000 M, 3000 ZM
        if iso_dims > 3:
            raise _Malformed
        return order, code % 1000, dims + (0, 1, 1, 2)[iso_dims]

    def count(self, order: str, min_item_bytes: int) -> int:
        (n,) = self.unpack(order + "I")
        if n * min_item_bytes > len(self.data) - self.pos:  # a corrupt count cannot allocate much
            raise _Malformed
        return n

    def position(self, order: str, dims: int) -> tuple[float, float]:
        values = self.unpack(order + "d" * dims)
        return values[0], values[1]

    def polygon(self, order: str, dims: int) -> Polygon:
        rings = []
        for _ in range(self.count(order, 4)):
            rings.append([self.position(order, dims) for _ in range(self.count(order, 8 * dims))])
        return rings


def _parse(data: bytes) -> tuple[float, float] | list[Polygon] | None:
    reader = _Reader(data)
    order, kind, dims = reader.header()
    if kind == _POINT:
        return reader.position(order, dims)
    if kind == _POLYGON:
        return [reader.polygon(order, dims)]
    if kind == _MULTIPOLYGON:
        polygons = []
        for _ in range(reader.count(order, _HEADER_BYTES + 4)):
            part_order, part_kind, part_dims = reader.header()
            if part_kind != _POLYGON:
                raise _Malformed
            polygons.append(reader.polygon(part_order, part_dims))
        return polygons
    return None


def _edges(ring: Ring):
    return zip(ring, ring[1:] + ring[:1])


def _signed_area_and_centroid(ring: Ring) -> tuple[float, float, float]:
    area = cx = cy = 0.0
    for (x1, y1), (x2, y2) in _edges(ring):
        cross = x1 * y2 - x2 * y1
        area += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    area /= 2
    if area == 0:
        return 0.0, math.nan, math.nan
    return area, cx / (6 * area), cy / (6 * area)


def _area(polygon: Polygon) -> float:
    outer, *holes = polygon
    return abs(_signed_area_and_centroid(outer)[0]) - sum(abs(_signed_area_and_centroid(h)[0]) for h in holes)


def _inside(polygon: Polygon, x: float, y: float) -> bool:
    """Even-odd rule over every ring, so a point in a hole is outside."""
    inside = False
    for ring in polygon:
        for (x1, y1), (x2, y2) in _edges(ring):
            if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                inside = not inside
    return inside


def _scanline_point(polygon: Polygon) -> tuple[float, float] | None:
    ys = [y for ring in polygon for _, y in ring]
    y = (min(ys) + max(ys)) / 2
    xs = sorted(
        x1 + (y - y1) * (x2 - x1) / (y2 - y1)
        for ring in polygon
        for (x1, y1), (x2, y2) in _edges(ring)
        if (y1 > y) != (y2 > y)
    )
    best: tuple[float, float] | None = None
    for start, end in zip(xs[0::2], xs[1::2]):  # inside stretches alternate with outside ones
        if end > start and (best is None or end - start > best[1] - best[0]):
            best = (start, end)
    return None if best is None else ((best[0] + best[1]) / 2, y)


def _representative_point(polygons: list[Polygon]) -> tuple[float, float] | None:
    best, best_area = None, 0.0
    for polygon in polygons:
        if polygon and len(polygon[0]) >= 4:  # a closed ring has at least 4 positions
            area = _area(polygon)
            if area > best_area:
                best, best_area = polygon, area
    if best is None:
        return None
    _, cx, cy = _signed_area_and_centroid(best[0])
    if not math.isnan(cx) and _inside(best, cx, cy):
        return cx, cy
    return _scanline_point(best)


def geometry_position(value: Any, *, points_only: bool = False) -> tuple[float, float] | None:
    """(x, y), i.e. (longitude, latitude) for SRID 4326, of a WKB/EWKB value; None if unknown.

    value: bytes, a hex string, or an object with .data (geoalchemy2's WKBElement).
    points_only: accept only a POINT (a collection point must not be turned into an area).
    """
    if value is None:
        return None
    data = getattr(value, "data", value)
    try:
        if isinstance(data, str):
            data = bytes.fromhex(data)
        parsed = _parse(bytes(data))
    except (_Malformed, IndexError, ValueError, TypeError, OverflowError, MemoryError, struct.error):
        return None
    if parsed is None or isinstance(parsed, tuple):
        return parsed
    return None if points_only else _representative_point(parsed)
