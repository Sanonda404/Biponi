import { useApiResource, type Resource } from "./use-api-resource";
import { geoBoundaries, type BoundaryFeature } from "../lib/geo-boundaries";
import { matchByName } from "../lib/intelligence-format";
import type { GeoSelection, Hierarchy, Level } from "../lib/intelligence-types";
import { marketplaceApi } from "../lib/marketplace-api";

export interface GeoPlace {
  id: number;
  name_en: string;
  name_bn: string;
}

export interface LayerFeature {
  key: string;
  /** The database place this boundary was matched to, or null (shown, never guessed). */
  id: number | null;
  name: string;
  feature: BoundaryFeature<unknown>;
}

export interface GeoLayer {
  level: Level;
  features: LayerFeature[];
  /** Database places at this level (within the parent): the figures are keyed by these ids. */
  places: GeoPlace[];
  /** The parent area's boundary, drawn as a dashed outline for orientation. */
  outline: BoundaryFeature<unknown>[];
  unmatched: number;
  /** True when the parent itself has no linked boundary (its areas are listed, not drawn). */
  parentUnmapped: boolean;
}

const feature = (f: BoundaryFeature<unknown>) => f;

async function buildLayer(level: Level, s: GeoSelection, h: Hierarchy, signal: AbortSignal): Promise<GeoLayer> {
  if (level === "division") {
    const divisions = await geoBoundaries.divisions();
    const names = divisions.features.map((f) => f.properties.name);
    const matched = matchByName(names, h.divisions);
    const features = divisions.features.map((f, i) => ({ key: `div-${i}`, id: matched.get(i) ?? null, name: names[i]!, feature: feature(f) }));
    return { level, features, places: h.divisions, outline: [], unmatched: features.filter((f) => f.id === null).length, parentUnmapped: false };
  }

  if (level === "district") {
    const [districts, divisions] = await Promise.all([geoBoundaries.districts(), s.division_id ? geoBoundaries.divisions() : null]);
    const known = new Map(h.districts.map((d) => [d.id, d]));
    const inScope = (id: number) => s.division_id === null || known.get(id)?.parent_id === s.division_id;
    const features = districts.features
      .filter((f) => inScope(f.properties.id))
      .map((f) => ({
        key: `dist-${f.properties.id}`,
        id: known.has(f.properties.id) ? f.properties.id : null,
        name: f.properties.name,
        feature: feature(f),
      }));
    let outline: BoundaryFeature<unknown>[] = [];
    if (divisions && s.division_id !== null) {
      const matched = matchByName(divisions.features.map((f) => f.properties.name), h.divisions);
      outline = divisions.features.filter((_, i) => matched.get(i) === s.division_id);
    }
    const places = h.districts.filter((d) => inScope(d.id));
    return { level, features, places, outline, unmatched: features.filter((f) => f.id === null).length, parentUnmapped: false };
  }

  const districtId = s.district_id!;
  const [districts, upazilaFile, options] = await Promise.all([
    geoBoundaries.districts(),
    geoBoundaries.upazilas(districtId),
    marketplaceApi.locations(districtId, level === "union" ? s.upazila_id : null, signal),
  ]);
  const upazilaNames = upazilaFile.features.map((f) => f.properties.name);
  const upazilaMatch = matchByName(upazilaNames, options.upazilas);

  if (level === "upazila") {
    const features = upazilaFile.features.map((f, i) => ({
      key: `upz-${f.properties.key}`,
      id: upazilaMatch.get(i) ?? null,
      name: upazilaNames[i]!,
      feature: feature(f),
    }));
    return {
      level,
      features,
      places: options.upazilas,
      outline: districts.features.filter((f) => f.properties.id === districtId),
      unmatched: features.filter((f) => f.id === null).length,
      parentUnmapped: false,
    };
  }

  // union level: the unions of the upazila boundaries matched to the selected upazila
  const unionFile = await geoBoundaries.unions(districtId);
  const keys = new Set(
    upazilaFile.features.filter((_, i) => upazilaMatch.get(i) === s.upazila_id).map((f) => f.properties.key),
  );
  const unionFeatures = unionFile.features.filter((f) => keys.has(f.properties.upazila_key));
  const unionNames = unionFeatures.map((f) => f.properties.name);
  const unionMatch = matchByName(unionNames, options.unions);
  const features = unionFeatures.map((f, i) => ({
    key: `uni-${f.properties.upazila_key}-${i}`,
    id: unionMatch.get(i) ?? null,
    name: unionNames[i]!,
    feature: feature(f),
  }));
  return {
    level,
    features,
    places: options.unions,
    outline: upazilaFile.features.filter((f) => keys.has(f.properties.key)),
    unmatched: features.filter((f) => f.id === null).length,
    parentUnmapped: keys.size === 0,
  };
}

/** Boundaries and database places for the level shown on the map. */
export function useGeoLayer(level: Level, selection: GeoSelection, hierarchy: Hierarchy | null): Resource<GeoLayer> {
  const parent =
    level === "district" ? selection.division_id : level === "upazila" ? selection.district_id : level === "union" ? selection.upazila_id : null;
  const key = hierarchy ? `geo:${level}:${parent ?? "all"}:${selection.district_id ?? ""}` : null;
  const { state } = useApiResource(key, (signal) => buildLayer(level, selection, hierarchy!, signal));
  return hierarchy ? state : { status: "loading" };
}
