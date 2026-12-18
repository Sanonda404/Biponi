import { apiRequest } from "./api";
import type { ListingPage, ListingSort, SellingUnit } from "./marketplace-types";
import type { ProductGroup } from "./product-groups";
import type {
  AreaStats,
  Hierarchy,
  Historical,
  Level,
  Overview,
  PlaceHit,
  Ranking,
  RankingMetric,
  TradeWindow,
} from "./intelligence-types";

type Params = Record<string, string | number | null | undefined>;

export function intelligenceQuery(params: Params): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `?${search}` : "";
}

const get = <T>(path: string, params: Params, signal?: AbortSignal) =>
  apiRequest<T>(`/api/intelligence/${path}${intelligenceQuery(params)}`, { signal });

/**
 * Milestone 6 agricultural intelligence API (read-only). Every figure is computed by the
 * backend from real listings, orders and imported official statistics; the client only
 * displays them. Role comes from the signed-in account's token.
 */
export const intelligenceApi = {
  overview: (crop_id: number | null, window: TradeWindow, signal?: AbortSignal, group: ProductGroup | null = null) =>
    get<Overview>("overview", { crop_id, window, group }, signal),
  areas: (
    params: { level: Level; parent_id: number | null; crop_id: number | null; window: TradeWindow; group?: ProductGroup | null },
    signal?: AbortSignal,
  ) => get<AreaStats>("areas", { ...params }, signal),
  rankings: (
    params: {
      metric: RankingMetric;
      unit: SellingUnit;
      crop_id: number | null;
      window: TradeWindow;
      period?: string | null;
      group?: ProductGroup | null;
    },
    signal?: AbortSignal,
  ) => get<Ranking>("rankings", { ...params }, signal),
  historical: (crop_id: number | null, period: string | null, signal?: AbortSignal) =>
    get<Historical>("historical", { crop_id, period }, signal),
  places: (q: string, signal?: AbortSignal) => get<PlaceHit[]>("places", { q }, signal),
  hierarchy: (signal?: AbortSignal) => get<Hierarchy>("hierarchy", {}, signal),
  /** The marketplace's own listing query (same rules and cards as GET /api/listings). */
  listings: (
    params: {
      crop_id: number | null;
      group?: ProductGroup | null;
      district_id: number | null;
      upazila_id: number | null;
      union_id: number | null;
      sort: ListingSort;
      page: number;
      page_size: number;
    },
    signal?: AbortSignal,
  ) => get<ListingPage>("listings", { ...params }, signal),
};

export type IntelligenceApi = typeof intelligenceApi;
