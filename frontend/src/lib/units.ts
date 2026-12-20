// Selling units. A listing is sold by the kg, maund, or piece; the unit is chosen when the
// listing is created and never changes. Every quantity and price of the listing, and of its
// offers, orders and sample requests, is in that unit. The API keeps the historical field
// names (quantity_kg, asking_price_per_kg, price_per_kg): read them as "quantity in the
// selling unit" and "price per selling unit".
//
// Every returned label is an English translation key for t().

import type { CropUnit, SellingUnit } from "./marketplace-types";

export const SELLING_UNITS: readonly SellingUnit[] = ["kg", "maund", "piece"];

/** The selling unit of a listing (older responses without the field are kg). */
export function unitOf(listing: { selling_unit?: SellingUnit | null } | null | undefined): SellingUnit {
  if (listing?.selling_unit === "piece") return "piece";
  if (listing?.selling_unit === "maund") return "maund";
  return "kg";
}

/** Unit to preselect for a crop: its catalogue unit when that is a selling unit, else kg. */
export function suggestedUnit(cropUnit: CropUnit | null | undefined): SellingUnit {
  if (cropUnit === "piece") return "piece";
  if (cropUnit === "maund") return "maund";
  return "kg";
}

function grouped(n: number): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
}

/** "1,500 kg", "12 pieces", "1 piece", "5 maund". */
export function formatQuantity(value: string | number | null | undefined, unit: SellingUnit = "kg"): string {
  if (value == null || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  if (unit === "piece") return `${grouped(n)} ${n === 1 ? "piece" : "pieces"}`;
  if (unit === "maund") return `${grouped(n)} maund`;
  return `${grouped(n)} kg`;
}

export const perUnitLabel = (unit: SellingUnit) => {
  if (unit === "piece") return "per piece";
  if (unit === "maund") return "per maund";
  return "per kg";
};

export const pricePerUnitLabel = (unit: SellingUnit) => {
  if (unit === "piece") return "Price per piece";
  if (unit === "maund") return "Price per maund";
  return "Price per kg";
};

export const priceInputLabel = (unit: SellingUnit) => {
  if (unit === "piece") return "Price per piece (৳)";
  if (unit === "maund") return "Price per maund (৳)";
  return "Price per kg (৳)";
};

export const quantityInputLabel = (unit: SellingUnit) => {
  if (unit === "piece") return "Quantity (pieces)";
  if (unit === "maund") return "Quantity (maund)";
  return "Quantity (kg)";
};

export const unitName = (unit: SellingUnit) => {
  if (unit === "piece") return "Piece";
  if (unit === "maund") return "Maund";
  return "Kilogram (kg)";
};

/** True for "12" or "12.00"; pieces are always whole numbers. */
export function isWholeNumber(value: string): boolean {
  return /^\d+(\.0{1,2})?$/.test(value.trim());
}