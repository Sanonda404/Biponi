"""Build the administrative boundary files served from frontend/public/geo (Milestone 6).

Source: geoBoundaries gbOpen Bangladesh ADM1-ADM4, snapshot
1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc (the snapshot the bundled
crop-map gazetteer already cites). Download the four "simplified" GeoJSON files into one
folder as ADM1.geojson ... ADM4.geojson, then run from frontend/:

    python -I scripts/build_geo_boundaries.py <download-folder>

The boundaries are used as published: nothing is drawn or invented. This script only
  * simplifies lines (Douglas-Peucker) and rounds coordinates so the browser can load them,
  * finds each area's parent by containment (geoBoundaries files carry no parent codes),
  * gives each district the Biponi district id from src/data/bangladesh-map.json (by name),
  * splits upazilas and unions into one file per district, loaded only when needed.
Division, upazila and union polygons are matched to database places by name at runtime,
within their parent; an unmatched polygon is shown without data, never guessed.

Pure standard library (no GIS packages), deterministic output.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

SNAPSHOT = "1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc"
SOURCE_URL = ("https://www.geoboundaries.org/data/snapshots/" + SNAPSHOT
              + "/gbOpen/BGD/ADM{n}/geoBoundaries-BGD-ADM{n}_simplified.geojson")
# degrees: ~650 m, ~440 m, ~275 m, ~130 m (the map is for choosing areas, not surveying)
TOLERANCE = {1: 0.006, 2: 0.004, 3: 0.0025, 4: 0.0012}
DECIMALS = {1: 3, 2: 3, 3: 3, 4: 4}

# geoBoundaries (older spellings) -> the district names used by Biponi.
DISTRICT_ALIASES = {
    "bogra": "bogura", "chittagong": "chattogram", "comilla": "cumilla", "jessore": "jashore",
    "barisal": "barishal", "nawabganj": "chapainababganj", "chapai nawabganj": "chapainababganj",
    "chapainawabganj": "chapainababganj", "jhalokathi": "jhalokati", "jhalakati": "jhalokati",
    "maulvibazar": "moulvibazar", "netrokona": "netrakona", "khagrachari": "khagrachhari",
    "brahamanbaria": "brahmanbaria", "kishorganj": "kishoreganj", "narshingdi": "narsingdi",
    "laksmipur": "lakshmipur", "lakhsmipur": "lakshmipur", "cox s bazar": "cox's bazar",
    "coxs bazar": "cox's bazar",
}


def key(name: str) -> str:
    return " ".join(name.lower().replace("-", " ").replace(".", " ").split())


# ---------------------------------------------------------------------------
# geometry
# ---------------------------------------------------------------------------
def polygons(geometry: dict) -> list[list[list[list[float]]]]:
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    if geometry["type"] == "MultiPolygon":
        return geometry["coordinates"]
    raise ValueError(f"unexpected geometry {geometry['type']}")


def _perpendicular(p, a, b) -> float:
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(x - x1, y - y1)
    return abs(dy * x - dx * y + x2 * y1 - y2 * x1) / math.hypot(dx, dy)


def simplify(points: list, tolerance: float) -> list:
    """Iterative Douglas-Peucker on an open line."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        worst, index = 0.0, -1
        for i in range(first + 1, last):
            d = _perpendicular(points[i], points[first], points[last])
            if d > worst:
                worst, index = d, i
        if index >= 0 and worst > tolerance:
            keep[index] = True
            stack.append((first, index))
            stack.append((index, last))
    return [p for p, k in zip(points, keep) if k]


def ring_area(ring: list) -> float:
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))) / 2


def clean_ring(ring: list, tolerance: float, decimals: int) -> list | None:
    open_ring = ring[:-1] if ring[0] == ring[-1] else ring
    if len(open_ring) < 3:
        return None
    # split the closed ring in two so the end points are not fixed to one vertex
    far = max(range(len(open_ring)), key=lambda i: (open_ring[i][0] - open_ring[0][0]) ** 2
              + (open_ring[i][1] - open_ring[0][1]) ** 2)
    half1 = simplify(open_ring[: far + 1], tolerance)
    half2 = simplify(open_ring[far:] + [open_ring[0]], tolerance)
    merged = half1[:-1] + half2[:-1]
    out: list = []
    for x, y in merged:
        point = [round(x, decimals), round(y, decimals)]
        if not out or out[-1] != point:
            out.append(point)
    if len(out) < 3:
        return None
    out.append(out[0])
    return out


def clean_geometry(geometry: dict, level: int) -> dict:
    tolerance, decimals = TOLERANCE[level], DECIMALS[level]
    result = []
    biggest = max(polygons(geometry), key=lambda poly: ring_area(poly[0]))
    for poly in polygons(geometry):
        outer = clean_ring(poly[0], tolerance, decimals)
        if outer is None:
            if poly is not biggest:
                continue  # a sliver smaller than the tolerance
            outer = [[round(x, decimals), round(y, decimals)] for x, y in poly[0]]
        holes = [h for h in (clean_ring(r, tolerance, decimals) for r in poly[1:]) if h]
        result.append([outer, *holes])
    if len(result) == 1:
        return {"type": "Polygon", "coordinates": result[0]}
    return {"type": "MultiPolygon", "coordinates": result}


def bbox(geometry: dict) -> tuple[float, float, float, float]:
    xs = [x for poly in polygons(geometry) for x, _ in poly[0]]
    ys = [y for poly in polygons(geometry) for _, y in poly[0]]
    return min(xs), min(ys), max(xs), max(ys)


def _in_ring(x: float, y: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def contains(geometry: dict, x: float, y: float) -> bool:
    for poly in polygons(geometry):
        if _in_ring(x, y, poly[0]) and not any(_in_ring(x, y, hole) for hole in poly[1:]):
            return True
    return False


def interior_points(geometry: dict, count: int = 5) -> list[tuple[float, float]]:
    """Points certainly inside the largest polygon: midpoints of interior scan-line spans."""
    poly = max(polygons(geometry), key=lambda p: ring_area(p[0]))
    ring = poly[0]
    ys = [y for _, y in ring]
    lo, hi = min(ys), max(ys)
    found = []
    for step in range(1, count + 1):
        y = lo + (hi - lo) * step / (count + 1)
        xs = sorted((xj - xi) * (y - yi) / (yj - yi) + xi
                    for (xi, yi), (xj, yj) in zip(ring, ring[1:])
                    if (yi > y) != (yj > y))
        spans = [(xs[i], xs[i + 1]) for i in range(0, len(xs) - 1, 2)]
        if spans:
            a, b = max(spans, key=lambda s: s[1] - s[0])
            found.append(((a + b) / 2, y))
    return found


def assign_parents(children: list[dict], parents: list[dict], label: str) -> list[int]:
    """Index of the parent containing most interior sample points of each child."""
    boxes = [bbox(p["geometry"]) for p in parents]
    result = []
    fallback = 0
    for child in children:
        votes: dict[int, int] = {}
        for x, y in interior_points(child["geometry"]):
            for index, (x0, y0, x1, y1) in enumerate(boxes):
                if x0 <= x <= x1 and y0 <= y <= y1 and contains(parents[index]["geometry"], x, y):
                    votes[index] = votes.get(index, 0) + 1
        if votes:
            result.append(max(votes, key=lambda i: (votes[i], -i)))
            continue
        # outside every parent (edge mismatch between levels): nearest parent centre
        fallback += 1
        cx, cy = interior_points(child["geometry"], 1)[0]
        result.append(min(range(len(parents)), key=lambda i: (
            ((boxes[i][0] + boxes[i][2]) / 2 - cx) ** 2 + ((boxes[i][1] + boxes[i][3]) / 2 - cy) ** 2)))
    if fallback:
        print(f"  {label}: {fallback} assigned to the nearest parent (not contained)")
    return result


# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------
def write(path: Path, features: list[dict], meta: dict) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({"type": "FeatureCollection", "metadata": meta, "features": features},
                      ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def main(source: Path, out: Path, gazetteer: Path) -> None:
    layers = {n: json.loads((source / f"ADM{n}.geojson").read_text(encoding="utf-8"))["features"]
              for n in (1, 2, 3, 4)}
    bundled = json.loads(gazetteer.read_text(encoding="utf-8"))["districts"]
    district_ids = {key(d["name"]): (int(d["id"]), d["name"], d["bn"]) for d in bundled}

    def meta(level: str, n: int, licence: str) -> dict:
        return {"source": "geoBoundaries gbOpen, Bangladesh ADM%d" % n, "snapshot": SNAPSHOT,
                "url": SOURCE_URL.format(n=n), "level": level, "licence": licence,
                "simplified_tolerance_deg": TOLERANCE[n]}

    adm1, adm2, adm3, adm4 = layers[1], layers[2], layers[3], layers[4]
    for layer in layers.values():
        layer.sort(key=lambda f: f["properties"]["shapeName"])

    print("districts -> divisions")
    district_division = assign_parents(adm2, adm1, "districts")
    print("upazilas -> districts")
    upazila_district = assign_parents(adm3, adm2, "upazilas")
    print("unions -> upazilas")
    union_upazila = assign_parents(adm4, adm3, "unions")

    sizes = {}
    divisions = [{"type": "Feature", "properties": {"name": f["properties"]["shapeName"]},
                  "geometry": clean_geometry(f["geometry"], 1)} for f in adm1]
    sizes["divisions.json"] = write(out / "divisions.json", divisions,
                                    meta("division", 1, "CC0 1.0 (see geoBoundaries metadata)"))

    district_props = []
    unknown = []
    for f, parent in zip(adm2, district_division):
        name = f["properties"]["shapeName"]
        match = district_ids.get(DISTRICT_ALIASES.get(key(name), key(name)))
        if match is None:
            unknown.append(name)
            continue
        district_props.append({"id": match[0], "name": match[1], "name_bn": match[2],
                               "division": adm1[parent]["properties"]["shapeName"]})
    if unknown:
        raise SystemExit(f"district names without a Biponi id: {unknown}")
    if len({p["id"] for p in district_props}) != len(district_props):
        raise SystemExit("two boundaries matched the same district id")
    districts = [{"type": "Feature", "properties": props, "geometry": clean_geometry(f["geometry"], 2)}
                 for f, props in zip(adm2, district_props)]
    licence = "CC BY 3.0 IGO, Bangladesh Bureau of Statistics / OCHA ROAP (see geoBoundaries metadata)"
    sizes["districts.json"] = write(out / "districts.json", districts, meta("district", 2, licence))

    upazilas = []
    for index, (f, parent) in enumerate(zip(adm3, upazila_district)):
        upazilas.append({"type": "Feature", "properties": {
            "key": index, "name": f["properties"]["shapeName"], "district_id": district_props[parent]["id"]},
            "geometry": clean_geometry(f["geometry"], 3)})
    upazilas_by_district: dict[int, list[dict]] = {}
    for feature in upazilas:
        upazilas_by_district.setdefault(feature["properties"]["district_id"], []).append(feature)
    for district_id, features in sorted(upazilas_by_district.items()):
        sizes[f"upazilas/{district_id}.json"] = write(out / "upazilas" / f"{district_id}.json", features,
                                                      meta("upazila", 3, licence))

    by_district: dict[int, list[dict]] = {}
    for f, parent in zip(adm4, union_upazila):
        up = upazilas[parent]["properties"]
        by_district.setdefault(up["district_id"], []).append({"type": "Feature", "properties": {
            "name": f["properties"]["shapeName"], "upazila_key": up["key"], "upazila": up["name"],
            "district_id": up["district_id"]}, "geometry": clean_geometry(f["geometry"], 4)})
    for district_id, features in sorted(by_district.items()):
        sizes[f"unions/{district_id}.json"] = write(out / "unions" / f"{district_id}.json", features,
                                                    meta("union", 4, licence))

    total = sum(sizes.values())
    print(f"divisions {len(divisions)}, districts {len(districts)}, upazilas {len(upazilas)}, "
          f"unions {sum(len(v) for v in by_district.values())} in {len(by_district)} files")
    largest = {folder: round(max(v for k, v in sizes.items() if k.startswith(folder + "/")) / 1024)
               for folder in ("upazilas", "unions")}
    print("sizes (KB):", {k: round(v / 1024) for k, v in sizes.items() if "/" not in k},
          "largest per-district file", largest, "total", round(total / 1024))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python -I scripts/build_geo_boundaries.py <download-folder>")
    here = Path(__file__).resolve().parent.parent
    main(Path(sys.argv[1]).resolve(), here / "public" / "geo", here / "src" / "data" / "bangladesh-map.json")
