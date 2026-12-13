// Selling units (Milestone 4). A listing is sold either by the kg or by the piece; the unit
// is chosen when the listing is created and never changes. Every quantity and price of the
// listing, and of its offers, orders and sample requests, is in that unit. The API keeps
// the historical field names (quantity_kg, asking_price_per_kg, price_per_kg): read them as
// "quantity in the selling unit" and "price per selling unit".
//
// Maund is not a selling unit: crops usually sold by the maund are listed in kg.
// Every returned label is an English translation key for t().

import type { CropUnit, SellingUnit } from "./marketplace-types";

export const SELLING_UNITS: readonly SellingUnit[] = ["kg", "piece"];

/** The selling unit of a listing (older responses without the field are kg). */
export function unitOf(listing: { selling_unit?: SellingUnit | null } | null | undefined): SellingUnit {
  return listing?.selling_unit === "piece" ? "piece" : "kg";
}

/** Unit to preselect for a crop: its catalogue unit when that is a selling unit, else kg. */
export function suggestedUnit(cropUnit: CropUnit | null | undefined): SellingUnit {
  return cropUnit === "piece" ? "piece" : "kg";
}

function grouped(n: number): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
}

/** "1,500 kg", "12 pieces", "1 piece". */
export function formatQuantity(value: string | number | null | undefined, unit: SellingUnit = "kg"): string {
  if (value == null || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  if (unit === "piece") return `${grouped(n)} ${n === 1 ? "piece" : "pieces"}`;
  return `${grouped(n)} kg`;
}

export const perUnitLabel = (unit: SellingUnit) => (unit === "piece" ? "per piece" : "per kg");
export const pricePerUnitLabel = (unit: SellingUnit) => (unit === "piece" ? "Price per piece" : "Price per kg");
export const priceInputLabel = (unit: SellingUnit) => (unit === "piece" ? "Price per piece (৳)" : "Price per kg (৳)");
export const quantityInputLabel = (unit: SellingUnit) => (unit === "piece" ? "Quantity (pieces)" : "Quantity (kg)");
export const unitName = (unit: SellingUnit) => (unit === "piece" ? "Piece" : "Kilogram (kg)");

/** True for "12" or "12.00"; pieces are always whole numbers. */
export function isWholeNumber(value: string): boolean {
  return /^\d+(\.0{1,2})?$/.test(value.trim());
}
