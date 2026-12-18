// Product groups of the Biponi catalogue (migration 016), the frontend twin of the server's
// src/core/products.py: crops, fish, meat and eggs. The catalogue's category decides the
// group; the group decides the units a post may use, the label of its date and the few extra
// facts it can carry (listings.product_details). The server checks all of it again.
//
// A new group (dairy, honey, ...) is one entry in each table below and on the server.

export type ProductGroup = "crops" | "fish" | "meat" | "eggs";
export type ProductCategory =
  | "vegetable" | "fruit" | "grain" | "pulse" | "spice" | "other"
  | "fish" | "meat" | "egg";

export const PRODUCT_GROUPS: readonly ProductGroup[] = ["crops", "fish", "meat", "eggs"];

export const GROUP_LABELS: Record<ProductGroup, string> = {
  crops: "Crops",
  fish: "Fish",
  meat: "Meat",
  eggs: "Eggs",
};

/** One-line description of each group (no beef or other cattle meat is listed on Biponi). */
export const GROUP_HINTS: Record<ProductGroup, string> = {
  crops: "Vegetables, fruits, grains, pulses and spices.",
  fish: "Freshwater and farmed fish, hilsa, shrimp and prawn.",
  meat: "Chicken, duck, goat and sheep. No beef.",
  eggs: "Chicken, duck and quail eggs.",
};

const CROP_CATEGORIES = new Set(["vegetable", "fruit", "grain", "pulse", "spice", "other"]);

export function groupOfCategory(category: string | null | undefined): ProductGroup {
  if (category === "fish") return "fish";
  if (category === "meat") return "meat";
  if (category === "egg") return "eggs";
  return "crops"; // the six crop categories, and products without a category
}

/** The group of a catalogue product: the server's product_group when sent, else its category. */
export function productGroupOf(product: { product_group?: string | null; category?: string | null } | null | undefined): ProductGroup {
  const sent = product?.product_group;
  if (sent === "crops" || sent === "fish" || sent === "meat" || sent === "eggs") return sent;
  return groupOfCategory(product?.category);
}

export function isCropCategory(category: string | null | undefined): boolean {
  return !category || CROP_CATEGORIES.has(category);
}

/** Units a post of the group may be sold in. Eggs are counted, never weighed. */
export const GROUP_UNITS: Record<ProductGroup, readonly ("kg" | "piece")[]> = {
  crops: ["kg", "piece"],
  fish: ["kg", "piece"],
  meat: ["kg", "piece"],
  eggs: ["piece"],
};

/** The label of listings.harvest_date for the group. */
export const DATE_LABELS: Record<ProductGroup, string> = {
  crops: "Harvest date",
  fish: "Catch or harvest date",
  meat: "Slaughter or processing date",
  eggs: "Laying date",
};

export interface DetailOption {
  value: string;
  label: string;
}

export interface DetailField {
  key: string;
  label: string;
  /** Choices, or short free text when absent. */
  options?: readonly DetailOption[];
  placeholder?: string;
}

export const MAX_DETAIL_TEXT = 120;

const STORAGE: readonly DetailOption[] = [
  { value: "live", label: "Alive" },
  { value: "fresh", label: "Fresh, not frozen" },
  { value: "frozen", label: "Frozen" },
];

export const DETAIL_FIELDS: Record<ProductGroup, readonly DetailField[]> = {
  crops: [],
  fish: [
    { key: "storage", label: "Condition", options: STORAGE },
    { key: "source", label: "Source", options: [{ value: "farmed", label: "Farmed" }, { value: "wild", label: "Wild caught" }] },
    { key: "farming_method", label: "Farming method", placeholder: "e.g. pond, cage, biofloc" },
  ],
  meat: [
    { key: "storage", label: "Condition", options: STORAGE },
    { key: "packaging", label: "Processing and packaging", placeholder: "e.g. whole dressed bird, 1 kg packs" },
  ],
  eggs: [{ key: "packaging", label: "Packaging", placeholder: "e.g. trays of 30" }],
};

/** The details to send: only the group's keys, trimmed, empty ones dropped (null when none). */
export function cleanProductDetails(group: ProductGroup, values: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const field of DETAIL_FIELDS[group]) {
    const value = (values[field.key] ?? "").replace(/\s+/g, " ").trim();
    if (!value) continue;
    if (field.options && !field.options.some((o) => o.value === value)) continue;
    out[field.key] = value.slice(0, MAX_DETAIL_TEXT);
  }
  return Object.keys(out).length ? out : null;
}

/** [label, value label] pairs to show a post's details, in the group's order. */
export function productDetailRows(
  group: ProductGroup,
  details: Record<string, string> | null | undefined,
): [string, string][] {
  if (!details) return [];
  const rows: [string, string][] = [];
  for (const field of DETAIL_FIELDS[group]) {
    const value = details[field.key];
    if (!value) continue;
    const option = field.options?.find((o) => o.value === value);
    rows.push([field.label, option ? option.label : value]);
  }
  return rows;
}
