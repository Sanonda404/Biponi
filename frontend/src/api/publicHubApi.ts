import type { BuyRequestItem } from "../types/buyRequests";
import type { ListingCard } from "../lib/marketplace-types";
import type {
  PublicBuyRequestsResponse,
  GeoOption,
  PublicListingsResponse,
  GeoDistrict
} from "../types/publicHub";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

const HIDDEN_LISTING_STATUSES = new Set(["pending_review", "rejected", "draft", "deleted"]);
const HIDDEN_REQUEST_STATUSES = new Set(["closed", "cancelled", "fulfilled", "rejected"]);

function buildUrl(
  path: string,
  params?: Record<string, string | number | null | undefined>,
): string {
  const url = new URL(`${API_BASE}${path}`, window.location.origin);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && String(value).trim() !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return API_BASE ? url.toString() : `${url.pathname}${url.search}`;
}

async function getPublicJson<T>(
  path: string,
  params?: Record<string, string | number | null | undefined>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(buildUrl(path, params), {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "omit",
    signal,
  });
  if (!res.ok) {
    throw new Error(`Public request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

function sanitizePublicListing(raw: ListingCard): ListingCard {
  const record = raw as unknown as Record<string, unknown>;
  const {
    ...safe
  } = record;
  return safe as unknown as ListingCard;
}

function sanitizePublicBuyRequest(raw: BuyRequestItem): BuyRequestItem {
  const record = raw as unknown as Record<string, unknown>;
  const {
    ...safe
  } = record;
  return safe as unknown as BuyRequestItem;
}

export const publicHubApi = {
  async listDivisions(signal?: AbortSignal): Promise<GeoOption[]> {
    const data = await getPublicJson<GeoOption[]>("/api/geography/divisions", undefined, signal);
    return Array.isArray(data) ? data : [];
  },

  async listDistricts(
    divisionId?: string | null,
    signal?: AbortSignal,
  ): Promise<GeoDistrict[]> {
    const data = await getPublicJson<GeoDistrict[]>(
      "/api/geography/districts",
      { division_id: divisionId },
      signal,
    );
    return Array.isArray(data) ? data : [];
  },

  async listPublicListings(
    params: {
      divisionId?: string | null;
      districtId?: string | null;
      q?: string;
      page?: number;
      pageSize?: number;
    },
    signal?: AbortSignal,
  ): Promise<PublicListingsResponse> {
    const data = await getPublicJson<PublicListingsResponse | ListingCard[]>(
      "/api/listings/public",
      {
        status: "active",
        division_id: params.divisionId,
        district_id: params.districtId,
        q: params.q?.trim(),
        page: params.page ?? 1,
        page_size: params.pageSize ?? 12,
      },
      signal,
    );

    if (Array.isArray(data)) {
      const items = data
        .filter(
          (item) =>
            !HIDDEN_LISTING_STATUSES.has(
              String((item as { status?: string }).status ?? "active"),
            ),
        )
        .map(sanitizePublicListing);
      const pageSize = params.pageSize ?? 12;
      return {
        items,
        total: items.length,
        page: params.page ?? 1,
        page_size: pageSize,
        pages: Math.max(1, Math.ceil(items.length / pageSize)),
      };
    }

    const filtered = (data.items ?? [])
      .filter(
        (item) =>
          !HIDDEN_LISTING_STATUSES.has(
            String((item as { status?: string }).status ?? "active"),
          ),
      )
      .map(sanitizePublicListing);

    return {
      ...data,
      items: filtered,
    };
  },

  async listPublicBuyRequests(
    params: {
      divisionId?: string | null;
      districtId?: string | null;
      q?: string;
    },
    signal?: AbortSignal,
  ): Promise<PublicBuyRequestsResponse> {
    const data = await getPublicJson<PublicBuyRequestsResponse | BuyRequestItem[]>(
      "/api/buy-requests/public",
      {
        status: "open",
        division_id: params.divisionId,
        district_id: params.districtId,
        q: params.q?.trim(),
      },
      signal,
    );

    const rawItems = Array.isArray(data) ? data : data.items ?? [];
    const items = rawItems
      .filter(
        (item) =>
          String(item.status) === "open" &&
          !HIDDEN_REQUEST_STATUSES.has(String(item.status)),
      )
      .map(sanitizePublicBuyRequest);

    return {
      items,
      total: Array.isArray(data) ? items.length : data.total ?? items.length,
    };
  },
};