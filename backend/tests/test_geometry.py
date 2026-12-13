"""Map positions from WKB / EWKB (src/services/geometry.py), without a database.

Unions are stored as PostGIS MULTIPOLYGON (SRID 4326); collection points as POINT. The
values are built byte by byte here, the way PostGIS / geoalchemy2 return them.
"""

from __future__ import annotations

import struct

import pytest

from src.services.geometry import geometry_position
from src.services.listing_services import area_coordinates, point_coordinates

SRID_FLAG, Z_FLAG = 0x20000000, 0x80000000


def _header(kind: int, *, order: str = "<", srid: int | None = None, iso_dims: int = 0, z_flag: bool = False) -> bytes:
    code = kind + 1000 * iso_dims
    if srid is not None:
        code |= SRID_FLAG
    if z_flag:
        code |= Z_FLAG
    out = struct.pack(order + "BI", 1 if order == "<" else 0, code)
    return out + (struct.pack(order + "I", srid) if srid is not None else b"")


def point(x: float, y: float, **kw) -> bytes:
    order = kw.get("order", "<")
    return _header(1, **kw) + struct.pack(order + "dd", x, y)


def polygon(*rings: list[tuple[float, float]], order: str = "<", extra_dims: int = 0, **kw) -> bytes:
    out = _header(3, order=order, **kw) + struct.pack(order + "I", len(rings))
    for ring in rings:
        ring = list(ring) + [ring[0]]  # WKB rings are closed
        out += struct.pack(order + "I", len(ring))
        for x, y in ring:
            out += struct.pack(order + "d" * (2 + extra_dims), x, y, *([7.0] * extra_dims))
    return out


def multipolygon(*parts: bytes, order: str = "<", srid: int | None = 4326) -> bytes:
    return _header(6, order=order, srid=srid) + struct.pack(order + "I", len(parts)) + b"".join(parts)


def square(x0: float, y0: float, size: float) -> list[tuple[float, float]]:
    return [(x0, y0), (x0 + size, y0), (x0 + size, y0 + size), (x0, y0 + size)]


def inside(poly_rings: list[list[tuple[float, float]]], x: float, y: float) -> bool:
    hit = False
    for ring in poly_rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                hit = not hit
    return hit


# ---------------------------------------------------------------------------
# points
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("data", [
    point(89.37, 24.85),
    point(89.37, 24.85, srid=4326),  # EWKB, as geography columns come back
    point(89.37, 24.85, order=">"),  # big-endian
    point(89.37, 24.85).hex(),  # hex text
])
def test_points(data):
    assert geometry_position(data) == pytest.approx((89.37, 24.85))
    assert point_coordinates(data).model_dump() == pytest.approx({"lat": 24.85, "lng": 89.37})


def test_point_with_z_ordinate():
    iso = _header(1, iso_dims=1) + struct.pack("<ddd", 89.37, 24.85, 12.0)
    ewkb = _header(1, srid=4326, z_flag=True) + struct.pack("<ddd", 89.37, 24.85, 12.0)
    assert geometry_position(iso) == pytest.approx((89.37, 24.85))
    assert geometry_position(ewkb) == pytest.approx((89.37, 24.85))


def test_wkb_element_like_values_are_read():
    class WKBElement:  # geoalchemy2 gives .data
        data = memoryview(point(90.4, 23.8, srid=4326))

    assert point_coordinates(WKBElement()).model_dump() == pytest.approx({"lat": 23.8, "lng": 90.4})


# ---------------------------------------------------------------------------
# areas (union MULTIPOLYGONs)
# ---------------------------------------------------------------------------
def test_square_union_gives_its_centre():
    area = multipolygon(polygon(square(89.30, 24.80, 0.14)))
    assert area_coordinates(area).model_dump() == pytest.approx({"lat": 24.87, "lng": 89.37})


def test_a_collection_point_is_never_an_area():
    area = multipolygon(polygon(square(89.30, 24.80, 0.14)))
    assert point_coordinates(area) is None  # points_only


def test_single_polygon_and_big_endian():
    assert geometry_position(polygon(square(0, 0, 2))) == pytest.approx((1, 1))
    big = multipolygon(polygon(square(0, 0, 2), order=">"), order=">")
    assert geometry_position(big) == pytest.approx((1, 1))


def test_largest_part_of_a_multipolygon_wins():
    small_island = polygon(square(10, 10, 1))
    mainland = polygon(square(0, 0, 4))
    assert geometry_position(multipolygon(small_island, mainland)) == pytest.approx((2, 2))


def test_concave_area_gives_a_point_inside_it():
    # a U shape: its centroid falls in the empty middle, which is outside the area
    u_shape = [(0, 0), (6, 0), (6, 6), (4, 6), (4, 2), (2, 2), (2, 6), (0, 6)]
    x, y = geometry_position(multipolygon(polygon(u_shape)))
    assert inside([u_shape], x, y)
    assert not (2 < x < 4 and 2 < y < 6)


def test_hole_is_respected():
    outer, hole = square(0, 0, 10), square(3, 3, 4)  # the centroid (5, 5) is in the hole
    x, y = geometry_position(multipolygon(polygon(outer, hole)))
    assert inside([outer, hole], x, y)


def test_z_and_m_ordinates_are_ignored():
    zm = polygon(square(0, 0, 2), extra_dims=2, iso_dims=3)  # POLYGON ZM
    assert geometry_position(zm) == pytest.approx((1, 1))


def test_area_coordinates_stay_on_earth():
    assert area_coordinates(multipolygon(polygon(square(170, 80, 30)))) is None  # lat 95


# ---------------------------------------------------------------------------
# never guess
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("data", [
    None,
    b"",
    b"\x05\x01\x00\x00\x00",  # bad byte-order flag
    point(1, 2)[:-4],  # truncated
    multipolygon(polygon(square(0, 0, 1)))[:-9],  # truncated area
    _header(2) + struct.pack("<I", 2) + struct.pack("<dddd", 0, 0, 1, 1),  # LINESTRING
    _header(6) + struct.pack("<I", 1) + point(1, 2),  # a "multipolygon" holding a point
    _header(6) + struct.pack("<I", 0xFFFFFFFF),  # absurd part count
    _header(3) + struct.pack("<II", 1, 0x7FFFFFFF),  # absurd ring length
    _header(1, iso_dims=4) + struct.pack("<dd", 1, 2),  # unknown dimension code
    multipolygon(),  # empty
    multipolygon(polygon([(0, 0), (1, 1), (2, 2)])),  # zero area
    "not hex",
    12345,
])
def test_unknown_or_broken_values_give_none(data):
    assert geometry_position(data) is None
    assert area_coordinates(data) is None


def test_nan_point_is_none():
    assert point_coordinates(point(float("nan"), float("nan"))) is None  # PostGIS "POINT EMPTY"
