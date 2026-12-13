// Farmer dashboard helpers: selling units on the dashboard's own listing shapes, and the
// local state updates after create / cancel. Pure functions, so they are unit tested.
//
// Quantities are shown in the listing's selling unit exactly as stored: nothing is ever
// converted between kg and pieces, and kg and piece stock are never added together.

import type { SellingUnit } from "./marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "./units";

/** Anything that carries the dashboard's optional selling unit (older data: kg). */
export interface HasUnit {
  selling_unit?: SellingUnit | null;
}

export const listingUnit = (item: HasUnit | null | undefined): SellingUnit => unitOf(item);

/** "300 kg" / "12 pieces" / "1 piece" (an English key for t()); "" for a missing value. */
export const quantityText = (value: string | number | null | undefined, item: HasUnit | null | undefined): string =>
  formatQuantity(value, listingUnit(item));

/** "per kg" / "per piece" (an English key for t()). */
export const perUnitText = (item: HasUnit | null | undefined): string => perUnitLabel(listingUnit(item));

export function isCancelled(listing: { status?: string | null }): boolean {
  return listing.status === "cancelled";
}

/** The list with `updated` in place of the item with the same id (order kept; unknown ids change nothing). */
export function replaceListing<T extends { listing_id: string }>(items: readonly T[], updated: T): T[] {
  return items.map((item) => (item.listing_id === updated.listing_id ? updated : item));
}

/**
 * The listing as it should look after a successful cancellation: the server's answer when it
 * has one, otherwise the old listing marked cancelled. A failed request never gets here.
 */
export function cancelledVersion<T extends { listing_id: string; status?: string | null }>(
  previous: T,
  answer: Partial<T> | null | undefined,
): T {
  if (answer && answer.listing_id === previous.listing_id) return { ...previous, ...answer };
  return { ...previous, status: "cancelled" };
}

/** Stock per unit, e.g. ["300 kg", "12 pieces"]; just "0 kg" when there is none. */
export function stockParts(totalKg: number | string | null | undefined, totalPieces: number | string | null | undefined): string[] {
  const kg = Number(totalKg ?? 0) || 0;
  const pieces = Number(totalPieces ?? 0) || 0;
  const parts: string[] = [];
  if (kg > 0 || pieces <= 0) parts.push(formatQuantity(kg, "kg"));
  if (pieces > 0) parts.push(formatQuantity(pieces, "piece"));
  return parts;
}

interface StockSummary {
  active_listings_count: number;
  total_available_kg: number;
  total_available_pieces?: number;
}

/** The dashboard summary after a new active listing: its stock goes to its own unit's total. */
export function addCreatedToSummary<S extends StockSummary>(
  summary: S,
  created: HasUnit & { available_qty_kg: number | string },
): S {
  const amount = Number(created.available_qty_kg) || 0;
  const kg = Number(summary.total_available_kg) || 0;
  const pieces = Number(summary.total_available_pieces ?? 0) || 0;
  const piece = listingUnit(created) === "piece";
  return {
    ...summary,
    active_listings_count: summary.active_listings_count + 1,
    total_available_kg: piece ? kg : kg + amount,
    total_available_pieces: piece ? pieces + amount : pieces,
  };
}
