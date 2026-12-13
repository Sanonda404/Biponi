// The signed-in user's own home location (Milestone 4): district -> upazila -> union.
// Options for the three lists come from GET /api/locations (marketplaceApi.locations).
// Only the caller's own account is changed; the server checks the three belong together.

import { apiRequest } from "./api";
import type { LocationOptions } from "./marketplace-types";
import { marketplaceApi } from "./marketplace-api";
import type { MyLocation, MyLocationBody } from "./trade-types";

export const locationApi = {
  options: (districtId: number | null, upazilaId: number | null, signal?: AbortSignal): Promise<LocationOptions> =>
    marketplaceApi.locations(districtId, upazilaId, signal),
  mine: (signal?: AbortSignal) => apiRequest<MyLocation>("/api/me/location", { signal }),
  setMine: (body: MyLocationBody) => apiRequest<MyLocation>("/api/me/location", { method: "PUT", body }),
};

export type LocationApi = typeof locationApi;

export interface LocationValue {
  district_id: number | null;
  upazila_id: number | null;
  union_id: number | null;
}

export const EMPTY_LOCATION: LocationValue = { district_id: null, upazila_id: null, union_id: null };

/** The next value after one list changes: lower levels are cleared when a higher one changes. */
export function changeLocation(current: LocationValue, level: keyof LocationValue, id: number | null): LocationValue {
  if (level === "district_id") return { district_id: id, upazila_id: null, union_id: null };
  if (level === "upazila_id") return { ...current, upazila_id: id, union_id: null };
  return { ...current, union_id: id };
}

/** A complete value ready for PUT /api/me/location, or null. */
export function completeLocation(value: LocationValue): MyLocationBody | null {
  const { district_id, upazila_id, union_id } = value;
  return district_id && upazila_id && union_id ? { district_id, upazila_id, union_id } : null;
}
