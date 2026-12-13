// The crop catalogue as stored in the database (GET /api/crops): the single source of
// truth for crop ids, names, categories and units. Nothing here invents or renumbers crops.

import type { CropCategory, CropSummary, CropUnit } from "./marketplace-types";
import { CATEGORIES } from "./marketplace-query";
import { tradeApi } from "./trade-api";

/**
 * Search text in the same form the API uses: Unicode NFC (Bangla য় / ড় / ঢ় typed either
 * way match the stored names), no zero-width joiners (some Bangla keyboards insert them),
 * single spaces, lower case.
 */
export function normalizeCropText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFC")
    .replace(/[\u200c\u200d]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Crops whose English or Bangla name contains `query`, optionally in one category. Keeps the API's order. */
export function filterCrops(
  crops: readonly CropSummary[],
  query: string | null | undefined,
  category: CropCategory | null = null,
): CropSummary[] {
  const needle = normalizeCropText(query);
  return crops.filter(
    (crop) =>
      (category === null || crop.category === category) &&
      (!needle ||
        normalizeCropText(crop.name_en).includes(needle) ||
        normalizeCropText(crop.name_bn).includes(needle)),
  );
}

/** The categories the catalogue actually uses, in the marketplace's order, with their labels. */
export function categoriesIn(crops: readonly CropSummary[]): { value: CropCategory; label: string }[] {
  const present = new Set(crops.map((crop) => crop.category));
  return CATEGORIES.filter((c) => present.has(c.value));
}

export function findCrop(crops: readonly CropSummary[], cropId: number | null | undefined): CropSummary | null {
  return cropId == null ? null : (crops.find((crop) => crop.crop_id === cropId) ?? null);
}

/**
 * A listing is sold by the kg or by the piece (Milestone 4, see units.ts). Maund is not a
 * selling unit: say so for maund crops instead of converting silently.
 */
export function unitNote(unit: CropUnit | null | undefined): string | null {
  if (unit === "maund") return "Usually sold by the maund. On Biponi it is listed in kg.";
  if (unit === "piece") return "Usually sold by the piece. You can list it by the piece or by the kg.";
  return null;
}

export const UNIT_LABELS: Record<CropUnit, string> = { kg: "kg", maund: "maund", piece: "piece" };

// One request per page load: the catalogue changes rarely and every form shares it.
let cached: Promise<CropSummary[]> | null = null;

/** The catalogue, fetched once and shared; a failed request is retried on the next call. */
export function loadCrops(): Promise<CropSummary[]> {
  cached ??= tradeApi.crops().catch((error: unknown) => {
    cached = null;
    throw error;
  });
  return cached;
}

/** Test hook: forget the shared catalogue. */
export function resetCropCache(): void {
  cached = null;
}
