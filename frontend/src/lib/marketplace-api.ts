import { apiRequest } from "./api";
import { toApiParams, type MarketQuery } from "./marketplace-query";
import type { ListingDetail, ListingPage, LocationOptions } from "./marketplace-types";

/** Buyer marketplace API (read-only). Authorization is enforced by the backend. */
export const marketplaceApi = {
  listings: (query: MarketQuery, pageSize: number | undefined, signal?: AbortSignal) =>
    apiRequest<ListingPage>(`/api/listings?${toApiParams(query, pageSize)}`, { signal }),

  listing: (listingId: string, signal?: AbortSignal) =>
    apiRequest<ListingDetail>(`/api/listings/${encodeURIComponent(listingId)}`, { signal }),

  locations: (districtId: number | null, upazilaId: number | null, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (districtId) params.set("district_id", String(districtId));
    if (upazilaId) params.set("upazila_id", String(upazilaId));
    const suffix = params.size ? `?${params}` : "";
    return apiRequest<LocationOptions>(`/api/locations${suffix}`, { signal });
  },
};
