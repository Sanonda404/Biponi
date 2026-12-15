// Registration's location: division -> district -> upazila -> union, as DATABASE ids.
//
// The lists come from GET /api/geography/hierarchy (backend geography_router): every
// division and district (each district names its division), plus the upazilas of the
// chosen district and the unions of the chosen upazila. Only ids from those lists are ever
// stored here, so the request always carries ids the server knows; there is no offline
// fallback (the map's drawing data has different ids and must never reach the server).

import { apiRequest } from "./api";

export interface GeoPlace {
  id: number;
  name_en: string;
  name_bn: string;
}
export interface GeoDistrict extends GeoPlace {
  division_id: number;
}
export interface GeoUpazila extends GeoPlace {
  district_id: number;
}
export interface GeoUnion extends GeoPlace {
  upazila_id: number;
}

export interface GeographyHierarchy {
  divisions: GeoPlace[];
  districts: GeoDistrict[];
  upazilas: GeoUpazila[];
  unions: GeoUnion[];
}

export const EMPTY_HIERARCHY: GeographyHierarchy = { divisions: [], districts: [], upazilas: [], unions: [] };

export function geographyPath(districtId: number | null, upazilaId: number | null): string {
  const params = new URLSearchParams();
  if (districtId !== null) params.set("district_id", String(districtId));
  if (districtId !== null && upazilaId !== null) params.set("upazila_id", String(upazilaId));
  const query = params.toString();
  return `/api/geography/hierarchy${query ? `?${query}` : ""}`;
}

export const geographyApi = {
  hierarchy: (districtId: number | null, upazilaId: number | null, signal?: AbortSignal) =>
    apiRequest<GeographyHierarchy>(geographyPath(districtId, upazilaId), { signal }),
};

export type GeographyApi = typeof geographyApi;

export interface RegistrationLocation {
  division_id: number | null;
  district_id: number | null;
  upazila_id: number | null;
  union_id: number | null;
}

export const EMPTY_REGISTRATION_LOCATION: RegistrationLocation = {
  division_id: null,
  district_id: null,
  upazila_id: null,
  union_id: null,
};

export type LocationLevel = keyof RegistrationLocation;

/**
 * The next value after one list changes. A higher level clears every level below it, and
 * choosing a district also sets its division (so Bogura always shows Rajshahi), even when
 * no division was chosen first.
 */
export function changeRegistrationLocation(
  current: RegistrationLocation,
  level: LocationLevel,
  id: number | null,
  districts: GeoDistrict[],
): RegistrationLocation {
  if (level === "division_id") {
    // Keep the district when it is already in the new division (nothing below changes).
    const district = districts.find((d) => d.id === current.district_id);
    if (id !== null && district && district.division_id === id) return { ...current, division_id: id };
    return { division_id: id, district_id: null, upazila_id: null, union_id: null };
  }
  if (level === "district_id") {
    const division = districts.find((d) => d.id === id)?.division_id ?? current.division_id;
    return { division_id: id === null ? current.division_id : division, district_id: id, upazila_id: null, union_id: null };
  }
  if (level === "upazila_id") return { ...current, upazila_id: id, union_id: null };
  return { ...current, union_id: id };
}

/** Districts to offer: those of the chosen division, or all of them before one is chosen. */
export function districtsFor(divisionId: number | null, districts: GeoDistrict[]): GeoDistrict[] {
  return divisionId === null ? districts : districts.filter((d) => d.division_id === divisionId);
}

/**
 * The first thing missing, as a message, or null when the location can be sent. A union is
 * required when the chosen upazila has unions listed (a few city upazilas have none).
 */
export function registrationLocationError(
  value: RegistrationLocation,
  lists: GeographyHierarchy,
): string | null {
  if (value.district_id === null) return "Select your district.";
  if (value.upazila_id === null) return "Select your upazila.";
  if (!lists.upazilas.some((u) => u.id === value.upazila_id && u.district_id === value.district_id)) {
    return "Select your upazila.";
  }
  const unions = lists.unions.filter((u) => u.upazila_id === value.upazila_id);
  if (unions.length > 0 && (value.union_id === null || !unions.some((u) => u.id === value.union_id))) {
    return "Select your union.";
  }
  return null;
}

/** The two ids the registration request carries (the server checks they belong together). */
export function registrationLocationIds(value: RegistrationLocation): { upazila_id: number; union_id: number | null } | null {
  if (value.upazila_id === null) return null;
  return { upazila_id: value.upazila_id, union_id: value.union_id };
}
