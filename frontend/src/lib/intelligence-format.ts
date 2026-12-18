// Pure helpers for the agricultural intelligence page (Milestone 6): colour scales, values
// per selling unit, matching boundary polygons to database places, and the map selection.
// No figures are made up here: every number shown comes from the API.

import type { ListingSort, SellingUnit } from "./marketplace-types";
import type { ProductGroup } from "./product-groups";

const GROUP_VALUES: readonly ProductGroup[] = ["crops", "fish", "meat", "eggs"];
import type {
  AdminView,
  AreaStat,
  AvailabilityStat,
  GeoSelection,
  Level,
  MapMode,
  PlaceHit,
  RankingMetric,
  RankingUnit,
  SatelliteView,
  TradeWindow,
} from "./intelligence-types";

export const EMPTY_SELECTION: GeoSelection = Object.freeze({
  division_id: null,
  district_id: null,
  upazila_id: null,
  union_id: null,
});

export const TRADE_WINDOWS: readonly { value: TradeWindow; label: string }[] = [
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "all", label: "All time" },
];

export const RANKING_METRICS: readonly { value: RankingMetric; label: string; hint: string }[] = [
  { value: "availability", label: "Available now", hint: "Quantity in active listings that can be bought now" },
  { value: "trade_quantity", label: "Traded quantity", hint: "Quantity in orders that were not cancelled" },
  { value: "trade_count", label: "Number of trades", hint: "Orders that were not cancelled" },
  { value: "historical", label: "Official production", hint: "Imported official statistics, in tonnes" },
];

export const ADMIN_VIEWS: readonly { value: AdminView; label: string }[] = [
  { value: "availability", label: "Crop availability" },
  { value: "trades", label: "Confirmed trades" },
  { value: "combined", label: "Combined" },
];

export const SATELLITE_VIEWS: readonly { value: SatelliteView; label: string }[] = [
  { value: "explore", label: "Exploration" },
  { value: "availability", label: "Satellite + availability" },
  { value: "trades", label: "Satellite + trades" },
];

export const LEVEL_LABELS: Record<Level, string> = {
  division: "Division",
  district: "District",
  upazila: "Upazila",
  union: "Union",
};

export const UNIT_LABEL: Record<RankingUnit, string> = { kg: "kg", piece: "pieces", orders: "orders", tonnes: "tonnes" };

// ColorBrewer "Reds" (availability: white = none, deep red = most) and "Greens" (trades).
export const AVAILABILITY_COLORS = ["#ffffff", "#fee5d9", "#fcae91", "#fb6a4a", "#de2d26", "#a50f15"] as const;
export const TRADE_COLORS = ["#ffffff", "#e5f5e0", "#a1d99b", "#74c476", "#31a354", "#006d2c"] as const;
export const NO_DATA_COLOR = "#d4d4d4";

export const toNumber = (value: string | number | null | undefined): number => {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** The availability row for one selling unit, or null (kg and pieces are never mixed). */
export function availabilityFor(stats: readonly AvailabilityStat[], unit: SellingUnit): AvailabilityStat | null {
  return stats.find((s) => s.unit === unit) ?? null;
}

export function tradeQuantityFor(area: Pick<AreaStat, "trades">, unit: SellingUnit): number {
  return toNumber(area.trades.quantities.find((q) => q.unit === unit)?.quantity);
}

/** The number a polygon is coloured by: available quantity in `unit`, or the order count. */
export function areaValue(area: AreaStat | undefined, measure: "availability" | "trades", unit: SellingUnit): number {
  if (!area) return 0;
  return measure === "availability" ? toNumber(availabilityFor(area.availability, unit)?.quantity) : area.trades.orders;
}

/** A round number at or above `value` (1, 2, 2.5, 5 x 10^n). */
export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= value) return m * power;
  return 10 * power;
}

export interface Scale {
  /** Upper bound of classes 1-5 (class 0 is exactly zero). */
  breaks: number[];
  colors: readonly string[];
}

/** Five equal classes up to a round maximum; zero has its own class (white). */
export function makeScale(values: readonly number[], colors: readonly string[]): Scale {
  const max = Math.max(0, ...values);
  const step = max > 0 ? niceCeil(max / 5) : 1;
  return { breaks: [1, 2, 3, 4, 5].map((i) => i * step), colors };
}

export function classOf(value: number, scale: Scale): number {
  if (value <= 0) return 0;
  const index = scale.breaks.findIndex((b) => value <= b);
  return index === -1 ? 5 : index + 1;
}

export const colorOf = (value: number, scale: Scale) => scale.colors[classOf(value, scale)]!;

/** Legend rows: "0", "1 – 200", "200 – 400", ... */
export function legendRows(scale: Scale): { color: string; from: number; to: number | null }[] {
  return [
    { color: scale.colors[0]!, from: 0, to: null },
    ...scale.breaks.map((to, i) => ({ color: scale.colors[i + 1]!, from: i === 0 ? 0 : scale.breaks[i - 1]!, to })),
  ];
}

/** Circle radius (px) for trade counts in the combined view: area grows with the count. */
export function tradeRadius(orders: number, maxOrders: number): number {
  if (orders <= 0 || maxOrders <= 0) return 0;
  return Math.round(5 + 15 * Math.sqrt(orders / maxOrders));
}

/** Grouped number for display (translate() turns the digits into Bangla when needed). */
export function formatAmount(value: string | number | null | undefined, digits = 2): string {
  const n = toNumber(value);
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(n);
}

export function formatUnitAmount(value: string | number | null | undefined, unit: RankingUnit | SellingUnit): string {
  return `${formatAmount(value)} ${UNIT_LABEL[unit as RankingUnit] ?? unit}`;
}

// ---------------------------------------------------------------------------
// Matching boundary polygons (geoBoundaries names) to database places
// ---------------------------------------------------------------------------
/** Older or alternative English spellings used by the boundary files. */
export const NAME_ALIASES: Record<string, string> = {
  bogra: "bogura",
  chittagong: "chattogram",
  comilla: "cumilla",
  jessore: "jashore",
  barisal: "barishal",
  nawabganj: "chapainababganj",
  chapainawabganj: "chapainababganj",
  jhalokathi: "jhalokati",
  jhalakati: "jhalokati",
  maulvibazar: "moulvibazar",
  netrokona: "netrakona",
  khagrachari: "khagrachhari",
  brahamanbaria: "brahmanbaria",
  kishorganj: "kishoreganj",
  narshingdi: "narsingdi",
  laksmipur: "lakshmipur",
  lakhsmipur: "lakshmipur",
};

const NOISE = new Set(["upazila", "upazilla", "thana", "union", "parishad", "division", "district", "zila"]);

/** A comparable form of an English place name: no accents, case, punctuation or filler words. */
export function placeKey(name: string | null | undefined): string {
  const words = (name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !NOISE.has(w))
    .map((w) => NAME_ALIASES[w] ?? w);
  const joined = words.join("");
  return NAME_ALIASES[joined] ?? joined;
}

/**
 * Pair boundary features with database places by name. Only one-to-one matches are kept:
 * a name that appears twice on either side stays unmatched rather than guessed.
 * Returns feature index -> place id.
 */
export function matchByName<P extends { id: number; name_en: string }>(
  featureNames: readonly string[],
  places: readonly P[],
): Map<number, number> {
  const result = new Map<number, number>();
  const usedPlaces = new Set<number>();
  for (const keyOf of [placeKey, (n: string) => placeKey(n).replace(/sadar$/, "")]) {
    const featureKeys = new Map<string, number[]>();
    featureNames.forEach((name, index) => {
      if (result.has(index)) return;
      const key = keyOf(name);
      if (key) featureKeys.set(key, [...(featureKeys.get(key) ?? []), index]);
    });
    const placeKeys = new Map<string, P[]>();
    for (const place of places) {
      if (usedPlaces.has(place.id)) continue;
      const key = keyOf(place.name_en);
      if (key) placeKeys.set(key, [...(placeKeys.get(key) ?? []), place]);
    }
    for (const [key, indexes] of featureKeys) {
      const candidates = placeKeys.get(key);
      if (indexes.length === 1 && candidates?.length === 1) {
        result.set(indexes[0]!, candidates[0]!.id);
        usedPlaces.add(candidates[0]!.id);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------
/** The level drawn on the map for a selection (`national` decides the top level). */
export function displayLevel(selection: GeoSelection, national: "division" | "district"): Level {
  if (selection.upazila_id !== null) return "union";
  if (selection.district_id !== null) return "upazila";
  if (selection.division_id !== null) return "district";
  return national;
}

/** The parent id for GET /api/intelligence/areas at the displayed level. */
export function displayParent(selection: GeoSelection): number | null {
  return selection.upazila_id ?? selection.district_id ?? selection.division_id ?? null;
}

/** Select an area at `level`; deeper levels are cleared, higher ones are kept or given. */
export function selectArea(
  selection: GeoSelection,
  level: Level,
  id: number | null,
  parents: Partial<GeoSelection> = {},
): GeoSelection {
  if (level === "division") return { ...EMPTY_SELECTION, division_id: id };
  if (level === "district")
    return { ...EMPTY_SELECTION, division_id: parents.division_id ?? selection.division_id, district_id: id };
  if (level === "upazila")
    return {
      division_id: parents.division_id ?? selection.division_id,
      district_id: parents.district_id ?? selection.district_id,
      upazila_id: id,
      union_id: null,
    };
  return {
    division_id: parents.division_id ?? selection.division_id,
    district_id: parents.district_id ?? selection.district_id,
    upazila_id: parents.upazila_id ?? selection.upazila_id,
    union_id: id,
  };
}

/** Go back up to (and including) `level`: the breadcrumb links. */
export function upTo(selection: GeoSelection, level: Level | "country"): GeoSelection {
  if (level === "country") return EMPTY_SELECTION;
  if (level === "division") return { ...EMPTY_SELECTION, division_id: selection.division_id };
  if (level === "district")
    return { ...EMPTY_SELECTION, division_id: selection.division_id, district_id: selection.district_id };
  if (level === "upazila") return { ...selection, union_id: null };
  return selection;
}

export const hasSelection = (s: GeoSelection) =>
  s.division_id !== null || s.district_id !== null || s.upazila_id !== null || s.union_id !== null;

/** The deepest selected area, for the info panel and the listings filter. */
export function deepest(selection: GeoSelection): { level: Level; id: number } | null {
  if (selection.union_id !== null) return { level: "union", id: selection.union_id };
  if (selection.upazila_id !== null) return { level: "upazila", id: selection.upazila_id };
  if (selection.district_id !== null) return { level: "district", id: selection.district_id };
  if (selection.division_id !== null) return { level: "division", id: selection.division_id };
  return null;
}

/** The parent names shown under a place search result ("Bogura Sadar, Bogura"). */
export function placeContext(hit: PlaceHit, language: "en" | "bn"): string {
  const parts: string[] = [];
  if (hit.upazila_name_en) parts.push(language === "bn" ? (hit.upazila_name_bn ?? hit.upazila_name_en) : hit.upazila_name_en);
  if (hit.district_name_en)
    parts.push(language === "bn" ? (hit.district_name_bn ?? hit.district_name_en) : hit.district_name_en);
  return parts.join(", ");
}

/** The selection a place search result leads to (its parents come with it). */
export function selectionForPlace(hit: PlaceHit): GeoSelection {
  if (hit.level === "division") return { ...EMPTY_SELECTION, division_id: hit.id };
  if (hit.level === "district") return { ...EMPTY_SELECTION, division_id: hit.division_id, district_id: hit.id };
  if (hit.level === "upazila")
    return { division_id: hit.division_id, district_id: hit.district_id, upazila_id: hit.id, union_id: null };
  return { division_id: hit.division_id, district_id: hit.district_id, upazila_id: hit.upazila_id, union_id: hit.id };
}

export function bilingual(place: { name_en: string; name_bn: string }, language: "en" | "bn"): string {
  return language === "bn" ? place.name_bn || place.name_en : place.name_en || place.name_bn;
}

/** Ranking bar width in percent of the leader (at least a sliver so a value is visible). */
export function barWidth(value: string | number, max: number): number {
  const n = toNumber(value);
  if (max <= 0 || n <= 0) return 0;
  return Math.max(2, Math.round((n / max) * 100));
}

// ---------------------------------------------------------------------------
// Page state in the URL (shareable, survives reloads, works with the back button)
// ---------------------------------------------------------------------------
export interface IntelligenceState {
  /** Crops, fish, meat or eggs (null: every product); narrows the map, rankings and listings. */
  group: ProductGroup | null;
  crop_id: number | null;
  unit: SellingUnit;
  window: TradeWindow;
  mode: MapMode;
  adminView: AdminView;
  satelliteView: SatelliteView;
  national: "division" | "district";
  selection: GeoSelection;
  metric: RankingMetric;
  sort: ListingSort;
  page: number;
}

export const DEFAULT_INTELLIGENCE_STATE: IntelligenceState = Object.freeze({
  group: null,
  crop_id: null,
  unit: "kg",
  window: "365",
  mode: "admin",
  adminView: "availability",
  satelliteView: "explore",
  national: "district",
  selection: EMPTY_SELECTION,
  metric: "availability",
  sort: "newest",
  page: 1,
}) as IntelligenceState;

const positiveId = (value: string | null): number | null => {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  const n = Number(value);
  return n > 0 ? n : null;
};
const oneOf = <V extends string>(value: string | null, options: readonly V[], fallback: V): V =>
  options.includes(value as V) ? (value as V) : fallback;

/** Read the page state from the URL; anything unknown falls back to the default. */
export function parseIntelligenceParams(params: URLSearchParams): IntelligenceState {
  const d = DEFAULT_INTELLIGENCE_STATE;
  const selection: GeoSelection = {
    division_id: positiveId(params.get("division")),
    district_id: positiveId(params.get("district")),
    upazila_id: positiveId(params.get("upazila")),
    union_id: positiveId(params.get("union")),
  };
  // a lower level without its parent is ignored (the parents are needed to draw it)
  if (selection.district_id === null) {
    selection.upazila_id = null;
    selection.union_id = null;
  }
  if (selection.upazila_id === null) selection.union_id = null;
  const page = positiveId(params.get("page"));
  const group = params.get("group");
  return {
    group: group && (GROUP_VALUES as readonly string[]).includes(group) ? (group as ProductGroup) : null,
    crop_id: positiveId(params.get("crop")),
    unit: oneOf(params.get("unit"), ["kg", "piece"] as const, d.unit),
    window: oneOf(params.get("window"), ["30", "90", "365", "all"] as const, d.window),
    mode: oneOf(params.get("map"), ["admin", "satellite"] as const, d.mode),
    adminView: oneOf(params.get("view"), ["availability", "trades", "combined"] as const, d.adminView),
    satelliteView: oneOf(params.get("overlay"), ["explore", "availability", "trades"] as const, d.satelliteView),
    national: oneOf(params.get("top"), ["division", "district"] as const, d.national),
    selection,
    metric: oneOf(params.get("rank"), ["availability", "trade_quantity", "trade_count", "historical"] as const, d.metric),
    sort: oneOf(params.get("sort"), ["newest", "price_asc", "price_desc"] as const, d.sort),
    page: page && page <= 10_000 ? page : 1,
  };
}

/** The URL for a page state; defaults are left out to keep links short. */
export function toIntelligenceParams(state: IntelligenceState): URLSearchParams {
  const d = DEFAULT_INTELLIGENCE_STATE;
  const params = new URLSearchParams();
  const set = (key: string, value: string | number | null, fallback: string | number | null = null) => {
    if (value !== null && value !== fallback) params.set(key, String(value));
  };
  set("group", state.group);
  set("crop", state.crop_id);
  set("unit", state.unit, d.unit);
  set("window", state.window, d.window);
  set("map", state.mode, d.mode);
  set("view", state.adminView, d.adminView);
  set("overlay", state.satelliteView, d.satelliteView);
  set("top", state.national, d.national);
  set("division", state.selection.division_id);
  set("district", state.selection.district_id);
  set("upazila", state.selection.upazila_id);
  set("union", state.selection.union_id);
  set("rank", state.metric, d.metric);
  set("sort", state.sort, d.sort);
  set("page", state.page, 1);
  return params;
}
