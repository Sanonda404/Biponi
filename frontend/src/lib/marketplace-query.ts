/**
 * Buyer marketplace: URL state, API parameters and display formatting.
 *
 * Pure functions (no React, no Firebase) so they can be unit-tested with node --test.
 * Search, filters, sort and page live in the URL query string, so they survive
 * reloads, the back button and the trip to a listing's details page and back.
 */
import type {
  CropCategory,
  CropSummary,
  ListingGrade,
  ListingLocation,
  ListingSort,
  Place,
} from "./marketplace-types";
import type { ProductGroup } from "./product-groups";

export type Language = "en" | "bn";
export type NearScope = "district" | "division" | "upazila";

export const PAGE_SIZE = 12;
export const MAX_SEARCH_LENGTH = 80;

export const CATEGORIES: readonly { value: CropCategory; label: string }[] = [
  { value: "vegetable", label: "Vegetables" },
  { value: "fruit", label: "Fruits" },
  { value: "grain", label: "Grains" },
  { value: "pulse", label: "Pulses" },
  { value: "spice", label: "Spices" },
  { value: "other", label: "Other" },
];

export const SORTS: readonly { value: ListingSort; label: string }[] = [
  { value: "all", label: "All (Default)" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "expires_soon", label: "Expiry date: Soonest first" },
  { value: "newest", label: "Newest listings" },
];

export interface MarketQuery {
  q: string;
  /** Crops, fish, meat or eggs (null: every product). */
  group: ProductGroup | null;
  /** A crop category (vegetables, fruits, ...); only with the crops group or none. */
  category: CropCategory | null;
  districtId: number | null;
  upazilaId: number | null;
  unionId: number | null;
  divisionId: number | null;
  nearScope: NearScope | null;
  sort: ListingSort;
  page: number;
}

export const DEFAULT_QUERY: MarketQuery = Object.freeze({
  q: "",
  group: null,
  category: null,
  districtId: null,
  upazilaId: null,
  unionId: null,
  divisionId: null,
  nearScope: null,
  sort: "all",
  page: 1,
});

const CATEGORY_VALUES = new Set<string>(CATEGORIES.map((c) => c.value));
// Same values as PRODUCT_GROUPS (lib/product-groups.ts); type-only import keeps this module
// loadable by plain node --test without the TypeScript import hooks.
const GROUP_VALUES = new Set<string>(["crops", "fish", "meat", "eggs"] satisfies ProductGroup[]);

/** The catalogue category of a one-category group (fish, meat, eggs), for crop-name search. */
export function searchCategory(query: Pick<MarketQuery, "group" | "category">): CropCategory | null {
  if (query.category) return query.category;
  if (query.group === "fish") return "fish";
  if (query.group === "meat") return "meat";
  if (query.group === "eggs") return "egg";
  return null;
}
const SORT_VALUES = new Set<string>(SORTS.map((s) => s.value));
const NEAR_VALUES = new Set<string>(["district", "division", "upazila"]);

export function normalizeSearch(text: string | null | undefined): string {
  return (text ?? "").normalize("NFC").split(/\s+/).filter(Boolean).join(" ").slice(0, MAX_SEARCH_LENGTH);
}

function positiveInt(value: string | null, max = 2_147_483_647): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= max ? n : null;
}

export function parseMarketQuery(params: URLSearchParams): MarketQuery {
  const category = params.get("category");
  const group = params.get("group");
  const sort = params.get("sort");
  const near = params.get("near");
  const groupValue = group && GROUP_VALUES.has(group) ? (group as ProductGroup) : null;
  // A crop category belongs to the crops group: with fish, meat or eggs it is dropped.
  const categoryValue =
    category && CATEGORY_VALUES.has(category) && (groupValue === null || groupValue === "crops")
      ? (category as CropCategory)
      : null;
  return {
    q: normalizeSearch(params.get("q")),
    group: groupValue,
    category: categoryValue,
    districtId: positiveInt(params.get("district")),
    upazilaId: positiveInt(params.get("upazila")),
    unionId: positiveInt(params.get("union")),
    divisionId: positiveInt(params.get("division")),
    nearScope: near && NEAR_VALUES.has(near) ? (near as NearScope) : null,
    sort: sort && SORT_VALUES.has(sort) ? (sort as ListingSort) : DEFAULT_QUERY.sort,
    page: positiveInt(params.get("page"), 10_000) ?? 1,
  };
}

export function toSearchParams(query: MarketQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.group) params.set("group", query.group);
  if (query.category) params.set("category", query.category);
  if (query.districtId) params.set("district", String(query.districtId));
  if (query.upazilaId) params.set("upazila", String(query.upazilaId));
  if (query.unionId) params.set("union", String(query.unionId));
  if (query.divisionId) params.set("division", String(query.divisionId));
  if (query.nearScope) params.set("near", query.nearScope);
  if (query.sort !== DEFAULT_QUERY.sort) params.set("sort", query.sort);
  if (query.page > 1) params.set("page", String(query.page));
  return params;
}

export function toApiParams(query: MarketQuery, pageSize = PAGE_SIZE): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.group) params.set("group", query.group);
  if (query.category) params.set("category", query.category);
  if (query.districtId) params.set("district_id", String(query.districtId));
  if (query.upazilaId) params.set("upazila_id", String(query.upazilaId));
  if (query.unionId) params.set("union_id", String(query.unionId));
  if (query.divisionId) params.set("division_id", String(query.divisionId));
  if (query.nearScope) params.set("near_scope", query.nearScope);
  params.set("sort", query.sort);
  params.set("page", String(query.page));
  params.set("page_size", String(pageSize));
  return params;
}

export function updateQuery(query: MarketQuery, patch: Partial<MarketQuery>): MarketQuery {
  const next: MarketQuery = { ...query, ...patch };
  if ("q" in patch) next.q = normalizeSearch(patch.q);
  // Choosing fish, meat or eggs clears a crop category; choosing a crop category means crops.
  if ("group" in patch && patch.group !== "crops" && !("category" in patch)) next.category = null;
  if ("category" in patch && patch.category && !("group" in patch)) next.group = "crops";
  if ("districtId" in patch && patch.districtId !== query.districtId) {
    if (!("upazilaId" in patch)) next.upazilaId = null;
    if (!("unionId" in patch)) next.unionId = null;
    if (!("nearScope" in patch)) next.nearScope = null;
  }
  if ("upazilaId" in patch && patch.upazilaId !== query.upazilaId) {
    if (!("unionId" in patch)) next.unionId = null;
    if (!("nearScope" in patch)) next.nearScope = null;
  }
  if (!("page" in patch)) next.page = 1;
  return next;
}

export function hasActiveFilters(query: MarketQuery): boolean {
  return Boolean(
    query.q ||
      query.group ||
      query.category ||
      query.districtId ||
      query.upazilaId ||
      query.unionId ||
      query.divisionId ||
      query.nearScope,
  );
}

export function clearFilters(query: MarketQuery): MarketQuery {
  return { ...DEFAULT_QUERY, sort: query.sort };
}

// ---------------------------------------------------------------------------
// display
// ---------------------------------------------------------------------------
export function cropName(crop: Pick<CropSummary, "name_en" | "name_bn">, language: Language): string {
  return (language === "bn" ? crop.name_bn : crop.name_en) || crop.name_en || crop.name_bn;
}

export function placeName(place: Place | null | undefined, language: Language): string {
  if (!place) return "";
  return (language === "bn" ? place.name_bn : place.name_en) || place.name_en || place.name_bn;
}

/** "Sherpur, Bogura": the two most specific known levels. */
export function locationLabel(location: ListingLocation | null | undefined, language: Language): string {
  if (!location) return "";
  const parts = [location.union, location.upazila, location.district]
    .map((place) => placeName(place, language))
    .filter(Boolean);
  return parts.slice(-2).join(", ");
}

export function categoryLabel(category: CropCategory | null | undefined): string {
  if (category === "fish") return "Fish";
  if (category === "meat") return "Meat";
  if (category === "egg") return "Eggs";
  return CATEGORIES.find((c) => c.value === category)?.label ?? "Other";
}

export function gradeLabel(grade: ListingGrade | null | undefined): string | null {
  if (!grade) return null;
  return grade === "ungraded" ? "Ungraded" : `Grade ${grade}`;
}

function toNumber(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function grouped(n: number): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
}

/** "৳1,250" or "৳25.50" (lakh grouping, as used in Bangladesh). */
export function formatTaka(value: string | number | null | undefined): string {
  const n = toNumber(value);
  return n == null ? "" : `৳${grouped(n)}`;
}

/** "1,500 kg". */
export function formatKg(value: string | number | null | undefined): string {
  const n = toNumber(value);
  return n == null ? "" : `${grouped(n)} kg`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date-only value ("2026-12-12") is a calendar day in local time, not UTC midnight. */
function parseDate(value: string, time = "00:00:00"): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${time}` : value);
}

/** "12 Dec 2026" (local date). Month names are fixed so every one has a Bangla translation. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = parseDate(value, "12:00:00");
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** True when the farmer set a future 'available from' date (upcoming harvest). */
export function isUpcoming(availableFrom: string | null | undefined, now = new Date()): boolean {
  if (!availableFrom) return false;
  const date = parseDate(availableFrom);
  return !Number.isNaN(date.getTime()) && date.getTime() > now.getTime();
}

/** Page buttons to show: first, last, and a window around the current page. */
export function pageWindow(page: number, pages: number, radius = 1): (number | "gap")[] {
  if (pages <= 1) return pages === 1 ? [1] : [];
  const wanted = new Set([1, pages]);
  for (let p = page - radius; p <= page + radius; p++) if (p >= 1 && p <= pages) wanted.add(p);
  const sorted = [...wanted].sort((a, b) => a - b);
  const result: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) result.push("gap");
    result.push(p);
  });
  return result;
}

/** "Showing 13–24 of 40". */
export function rangeLabel(page: number, pageSize: number, total: number): { from: number; to: number } {
  if (total === 0) return { from: 0, to: 0 };
  const from = (page - 1) * pageSize + 1;
  return { from: Math.min(from, total), to: Math.min(page * pageSize, total) };
}

/** Route of a listing's details page. */
export const listingPath = (listingId: string) => `/listings/${encodeURIComponent(listingId)}`;

/** Listing IDs are UUIDs; anything else is rejected before calling the API. */
const LISTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isListingId(value: string | undefined): value is string {
  return typeof value === "string" && LISTING_ID.test(value);
}

/** Router state carried to the details page: where "Back to marketplace" returns to. */
export interface ReturnState {
  from: string;
}

/** Only an internal marketplace URL is accepted as the way back (never an external link). */
export function backToMarketplace(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === "string" && /^\/(\?[^\s]*)?$/.test(from) ? from : "/";
}