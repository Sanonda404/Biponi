export interface DashboardSummary {
  active_listings_count: number;
  total_available_kg: number;
  /** Stock of active piece listings: kg and pieces are never added together. */
  total_available_pieces?: number;
  open_negotiations_count: number;
  pending_offers_count: number;
  active_orders_count: number;
  completed_orders_count: number;
  total_sales_amount_bdt: number;
  unread_notifications_count: number;
  avg_rating: number | null;
}

export interface MarketPriceSnapshot {
  crop_id: number;
  crop_name_en: string;
  crop_name_bn: string;
  district_id: number;
  district_name_en: string;
  price_per_kg: number | null;
  recorded_on: string | null; // ISO date string (YYYY-MM-DD)
  latest_forecast_price: number | null;
  forecast_date: string | null; // ISO date string (YYYY-MM-DD)
}

export interface ActiveListingItem {
  listing_id: string; // UUID
  crop_id: number;
  crop_name_en: string;
  crop_name_bn: string;
  /** Unit of the quantities and prices below ("kg" when absent). Never converted. */
  selling_unit?: "kg" | "piece";
  quantity_kg: number;
  available_qty_kg: number;
  asking_price_per_kg: number;
  status: string | null;
  harvest_date: string | null; // ISO date string (YYYY-MM-DD)
  expires_at: string | null; // ISO datetime string
}

export interface RecentOrderItem {
  order_id: string; // UUID
  listing_id: string; // UUID
  crop_name_en: string;
  crop_name_bn: string;
  buyer_id: string; // UUID
  buyer_name: string;
  /** Unit of the quantities and prices below ("kg" when absent). Never converted. */
  selling_unit?: "kg" | "piece";
  quantity_kg: number | null;
  price_per_kg: number | null;
  total_amount: number | null;
  status: string | null;
  confirmed_at: string | null; // ISO datetime string
}

export interface FarmerDashboardResponse {
  user_id: string; // UUID
  full_name: string;
  union_id: number | null;
  district_id: number | null;
  land_size_decimal: number | null;
  main_crops: string[];
  summary: DashboardSummary;
  recent_listings: ActiveListingItem[];
  recent_orders: RecentOrderItem[];
  market_prices: MarketPriceSnapshot[];
}

export interface FarmerDashboardQueryParams {
  district_id?: number;
  limit?: number;
}

// ---------------------------------------------------------------------------
// Crops & Listing Creation Types
// ---------------------------------------------------------------------------
export type CropCategory = string;
export type CropDefaultUnit = "kg" | "maund" | "piece" | "bunch" | string;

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
  /** kg (default) or piece; fixed for the listing's life. */
  selling_unit?: "kg" | "piece";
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
  /** Unit of the quantities and prices below ("kg" when absent). Never converted. */
  selling_unit?: "kg" | "piece";
  description?: string | null;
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

export type ListingStatus =
  | "active"
  | "reserved"
  | "sold"
  | "expired"
  | "cancelled";

export interface ListingCreate {
  crop_id: number;
  union_id?: number | null;
  collection_point_id?: string | null; // UUID
  quantity_kg: number;
  available_qty_kg?: number | null;
  asking_price_per_kg: number;
  harvest_date?: string | null; // ISO date: YYYY-MM-DD
  available_from?: string | null; // ISO datetime string
  expires_at?: string | null; // ISO datetime string
  status?: ListingStatus | null;
}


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

export interface ListingsFilterParams {
  status?: ListingStatus | "all";
  crop_id?: number;
  union_id?: number;
  search?: string;
}
export const LISTING_STATUSES: Array<"all" | ListingStatus> = [
  "all",
  "active",
  "reserved",
  "sold",
  "expired",
  "cancelled",
];