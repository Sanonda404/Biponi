// Administrative boundary files built by scripts/build_geo_boundaries.py from geoBoundaries
// (see public/geo/README.md). Served as static files and fetched only when a level is shown:
// divisions and districts on first view, upazilas and unions one district at a time.

export interface BoundaryGeometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: number[][][] | number[][][][];
}

export interface BoundaryFeature<P> {
  type: "Feature";
  properties: P;
  geometry: BoundaryGeometry;
}

export interface BoundaryMetadata {
  source: string;
  snapshot: string;
  url: string;
  level: string;
  licence: string;
  simplified_tolerance_deg: number;
}

export interface BoundaryCollection<P> {
  type: "FeatureCollection";
  metadata: BoundaryMetadata;
  features: BoundaryFeature<P>[];
}

export interface DivisionProps {
  name: string;
}
export interface DistrictProps {
  id: number;
  name: string;
  name_bn: string;
  division: string;
}
export interface UpazilaProps {
  key: number;
  name: string;
  district_id: number;
}
export interface UnionProps {
  name: string;
  upazila_key: number;
  upazila: string;
  district_id: number;
}

const BASE = "/geo";
const cache = new Map<string, Promise<unknown>>();

function load<T>(path: string): Promise<T> {
  let pending = cache.get(path) as Promise<T> | undefined;
  if (!pending) {
    pending = fetch(`${BASE}/${path}`).then((response) => {
      if (!response.ok) throw new Error("Map boundaries could not be loaded.");
      return response.json() as Promise<T>;
    });
    pending.catch(() => cache.delete(path));
    cache.set(path, pending);
  }
  return pending;
}

const positiveInt = (n: number) => Number.isInteger(n) && n > 0;

export const geoBoundaries = {
  divisions: () => load<BoundaryCollection<DivisionProps>>("divisions.json"),
  districts: () => load<BoundaryCollection<DistrictProps>>("districts.json"),
  upazilas: (districtId: number) => {
    if (!positiveInt(districtId)) return Promise.reject(new Error("Unknown district"));
    return load<BoundaryCollection<UpazilaProps>>(`upazilas/${districtId}.json`);
  },
  unions: (districtId: number) => {
    if (!positiveInt(districtId)) return Promise.reject(new Error("Unknown district"));
    return load<BoundaryCollection<UnionProps>>(`unions/${districtId}.json`);
  },
};

/** Test hook. */
export function resetBoundaryCache(): void {
  cache.clear();
}
