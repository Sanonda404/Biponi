export type CropCategory = string;
export type CropDefaultUnit = "kg" | "maund" | "piece" | "bunch" | string;
export type ListingStatus = "active" | "paused" | "sold" | "expired" | string;

export interface Crop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category: CropCategory | null;
  default_unit: CropDefaultUnit | null;
  season_start_month: number | null;
  season_end_month: number | null;
  perishability_days: number | null;
}

export interface CropQueryParams {
  search?: string;
  category?: CropCategory;
}

/**
 * Payload used when creating or resolving a crop via lookup-or-create.
 * Either provide `crop_id` (existing crop) or `name_en` / `name_bn` (fallback lookup/create).
 */
export interface CropLookupOrCreateInput {
  crop_id?: number;
  name_en?: string;
  name_bn?: string;
  category?: CropCategory | null;
  default_unit?: CropDefaultUnit | null;
}

/**
 * Form / UI state for listing creation before normalizing numeric fields or crop selection.
 */
export interface CreateListingFormState {
  crop_id: number | "";
  custom_crop_name_en: string;
  custom_crop_name_bn: string;
  union_id: number | "";
  collection_point_id: string;
  quantity_kg: string;
  asking_price_per_kg: string;
  harvest_date: string;
  available_from: string;
  expires_at: string;
}

/**
 * Request payload sent to the backend `POST` listing creation endpoint.
 * Note: `available_qty_kg` can be omitted on create if the backend defaults it to `quantity_kg`.
 */
export interface CreateListingRequest {
  crop_id: number;
  quantity_kg: number;
  available_qty_kg?: number;
  asking_price_per_kg: number;
  union_id?: number | null;
  collection_point_id?: string | null; // UUID
  harvest_date?: string | null; // ISO date: YYYY-MM-DD
  available_from?: string | null; // ISO datetime string
  expires_at?: string | null; // ISO datetime string
}

/**
 * Created listing record returned by the backend.
 */
export interface ListingResponse {
  listing_id: string; // UUID
  farmer_id: string; // UUID
  crop_id: number;
  crop?: Pick<Crop, "crop_id" | "name_en" | "name_bn" | "default_unit"> | null;
  union_id: number | null;
  collection_point_id: string | null; // UUID
  quantity_kg: number;
  available_qty_kg: number;
  asking_price_per_kg: number;
  harvest_date: string | null; // ISO date: YYYY-MM-DD
  available_from: string | null; // ISO datetime string
  expires_at: string | null; // ISO datetime string
  status: ListingStatus | null;
  created_at: string | null; // ISO datetime string
}