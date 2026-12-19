// Farmer dashboard helpers: selling units on the dashboard's own listing shapes, and the
// local state updates after create / cancel. Pure functions, so they are unit tested.
//
// Quantities are shown in the listing's selling unit exactly as stored: nothing is ever
// converted between kg and pieces, and kg and piece stock are never added together.

import type { SellingUnit } from "./marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "./units";
import type { Crop } from "../types/farmer";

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

import type { ListingStatus } from "../types/farmer";

export interface FriendlyListingStatus {
  label: string;
  explanation: string;
  badgeClass: string;
  panelClass: string;
}

export function getFriendlyListingStatus(
  status: ListingStatus,
): FriendlyListingStatus {
  switch (status) {
    case "pending_review":
      return {
        label: "Waiting for agent approval",
        explanation:
          "Sent to your local agent for checking. Buyers will see it once approved.",
        badgeClass:
          "border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200",
        panelClass:
          "border-amber-500/30 bg-amber-500/10 text-amber-950 dark:text-amber-100",
      };
    case "active":
      return {
        label: "Live for buyers",
        explanation: "Buyers can see this crop post and send you offers.",
        badgeClass:
          "border-emerald-600/40 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
        panelClass:
          "border-emerald-600/30 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100",
      };
    case "rejected":
      return {
        label: "Not approved by agent",
        explanation:
          "The agent did not approve this post. Read the reason below and update or create a new post.",
        badgeClass:
          "border-destructive/40 bg-destructive/15 text-destructive",
        panelClass:
          "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "reserved":
      return {
        label: "Reserved for a buyer",
        explanation:
          "Held for a specific buyer while the order is being finalized.",
        badgeClass:
          "border-sky-600/40 bg-sky-500/15 text-sky-900 dark:text-sky-200",
        panelClass:
          "border-sky-600/30 bg-sky-500/10 text-sky-950 dark:text-sky-100",
      };
    case "sold":
      return {
        label: "Sold out",
        explanation: "All stock in this post has been sold.",
        badgeClass:
          "border-blue-600/40 bg-blue-500/15 text-blue-900 dark:text-blue-200",
        panelClass:
          "border-blue-600/30 bg-blue-500/10 text-blue-950 dark:text-blue-100",
      };
    case "expired":
      return {
        label: "Date ended",
        explanation:
          "This post reached its end date and is no longer shown to buyers.",
        badgeClass: "border-border bg-muted text-foreground",
        panelClass: "border-border bg-muted/60 text-foreground",
      };
    case "cancelled":
    default:
      return {
        label: "Cancelled by you",
        explanation:
          "Hidden from buyers. Past orders and records are still saved.",
        badgeClass: "border-border bg-muted text-muted-foreground",
        panelClass: "border-border bg-muted/50 text-muted-foreground",
      };
  }
}

const BN_MONTHS = [
  "জানুয়ারি",
  "ফেব্রুয়ারি",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টেম্বর",
  "অক্টোবর",
  "নভেম্বর",
  "ডিসেম্বর",
];

function toBengaliDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)] ?? d);
}

/**
 * Formats a date string (YYYY-MM-DD or ISO timestamp) as "21 January 2027" in English
 * and "২১ জানুয়ারি ২০২৭" in Bengali.
 */
export function formatLongDate(
  dateInput: string | Date | null | undefined,
  language: string,
): string | null {
  if (!dateInput) return null;

  let year: number;
  let monthIndex: number;
  let day: number;

  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) return null;
    year = dateInput.getFullYear();
    monthIndex = dateInput.getMonth();
    day = dateInput.getDate();
  } else {
    const trimmed = dateInput.trim();
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnlyMatch) {
      year = Number(dateOnlyMatch[1]);
      monthIndex = Number(dateOnlyMatch[2]) - 1;
      day = Number(dateOnlyMatch[3]);
    } else {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return trimmed;
      year = parsed.getFullYear();
      monthIndex = parsed.getMonth();
      day = parsed.getDate();
    }
  }

  if (language === "bn") {
    const bnMonth = BN_MONTHS[monthIndex] ?? "";
    return `${toBengaliDigits(day)} ${bnMonth} ${toBengaliDigits(year)}`.trim();
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(year, monthIndex, day));
}

const CATEGORY_LABELS_BN: Record<string, string> = {
  grain: "শস্য ও ধান",
  grains: "শস্য ও ধান",
  cereal: "শস্য ও ধান",
  vegetable: "সবজি",
  vegetables: "সবজি",
  fruit: "ফল",
  fruits: "ফল",
  spice: "মসলা",
  spices: "মসলা",
  pulse: "ডাল",
  pulses: "ডাল",
  oilseed: "তৈলবীজ",
  oilseeds: "তৈলবীজ",
  tuber: "কন্দ ও আলু",
  tubers: "কন্দ ও আলু",
  fish: "মাছ",
  other: "অন্যান্য",
};

export function formatCropCategory(
  category: string | null | undefined,
  language: string,
): string {
  if (!category) return "";
  const normalized = category.trim().toLowerCase();
  const enLabel = normalized
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  if (language === "bn") {
    return CATEGORY_LABELS_BN[normalized] ?? enLabel;
  }
  return enLabel;
}

export function extractCropCategories(crops: Crop[]): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const crop of crops) {
    const raw = crop.category?.trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      categories.push(raw);
    }
  }
  return categories.sort((a, b) => a.localeCompare(b));
}
