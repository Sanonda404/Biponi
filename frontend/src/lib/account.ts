import geography from "../data/bangladesh-map.json";
import type { AccountRole, ApiUser, MarketRole } from "./api";
import type { Person } from "./market";

/** Optional: VITE_DEMO_MODE=true brings back the mock role/account switcher. */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

export const MARKET_ROLES: readonly MarketRole[] = ["farmer", "buyer", "driver"];

export function isMarketRole(role: AccountRole | string): role is MarketRole {
  return (MARKET_ROLES as readonly string[]).includes(role);
}

export type UnionItem = (typeof geography.unions)[number];
export type UpazilaItem = (typeof geography.upazilas)[number];
export type DistrictItem = (typeof geography.districts)[number];

/** District / upazila / union for a users.union_id, using the bundled gazetteer. */
export function locationForUnion(unionId: number | null | undefined): {
  district?: DistrictItem;
  upazila?: UpazilaItem;
  union?: UnionItem;
} {
  if (unionId == null) return {};
  const union = geography.unions.find((u) => u.id === String(unionId));
  if (!union) return {};
  const upazila = geography.upazilas.find((u) => u.code === union.upazila);
  const district = upazila ? geography.districts.find((d) => d.id === upazila.district) : undefined;
  return { district, upazila, union };
}

/** The signed-in backend user, shaped as a marketplace participant. */
export function personFromAccount(user: ApiUser & { role: MarketRole }): Person {
  return {
    id: user.user_id,
    name: user.full_name,
    role: user.role,
    location: locationForUnion(user.union_id).district?.name ?? "",
    phone: user.phone,
  };
}

/**
 * Vehicle capacity as typed in a form: null when empty or valid, else the message to show.
 * Mirrors the backend (driver_profiles.capacity_kg NUMERIC(10,2), never negative), so the
 * person sees the problem before submitting instead of a server validation error.
 */
export function capacityError(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  if (!/^\d+(\.\d+)?$/.test(value)) return "Enter the capacity in kilograms, for example 1500.";
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return "Capacity can have at most 2 decimal places.";
  if (Number(value) > 99_999_999.99) return "Capacity is too large.";
  return null;
}
