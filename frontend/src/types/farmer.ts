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
export type CropCategory = "vegetable" | "fruit" | "grain" | "pulse" | "spice" | "other" | "fish" | "meat" | "egg";
export type CropDefaultUnit = "kg" | "maund" | "piece" | "bunch" | string;

export interface Crop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category?: CropCategory | null;
  default_unit?: CropDefaultUnit | null;
  season_start_month?: number | null;
  season_end_month?: number | null;
  perishability_days?: number | null;
  /** migration 016: crops, fish, meat or eggs (derived from the category by the server). */
  product_group?: "crops" | "fish" | "meat" | "eggs";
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
  available_qty_kg: number;
  asking_price_per_kg: number;
  union_id?: number | null;
  collection_point_id?: string | null; // UUID
  harvest_date?: string | null; // ISO date: YYYY-MM-DD
  available_from?: string | null; // ISO datetime string
  expires_at?: string | null; // ISO datetime string
  /** migration 016: facts of a fish, meat or egg post (keys per product group). */
  product_details?: Record<string, string> | null;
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
  | "pending_review"
  | "active"
  | "rejected"
  | "reserved"
  | "sold"
  | "expired"
  | "cancelled";

export interface ListingCreate {
  crop_id: number;
  union_id?: number | null;
  collection_point_id?: string | null; // UUID
  quantity_kg: number;
  available_qty_kg: number;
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
export const LISTING_STATUSES: ("all" | ListingStatus)[] = [
  "all",
  "active",
  "pending_review",
  "rejected",
  "reserved",
  "sold",
  "expired",
  "cancelled",
];

export type SellingUnit = "kg" | "piece";

export interface Crop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category?: CropCategory | null;
  default_unit?: string | null;
  season_start_month?: number | null;
  season_end_month?: number | null;
  perishability_days?: number | null;
}

export interface CreateCropRequest {
  name_en: string;
  name_bn: string;
  category?: CropCategory;
  default_unit?: string;
}

export interface CreateListingRequest {
  crop_id: number;
  selling_unit?: SellingUnit;
  description?: string | null;
  quantity_kg: number;
  available_qty_kg: number;
  asking_price_per_kg: number;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
}

export interface CreateListingFormState {
  crop_id: number | "";
  custom_crop_name_en: string;
  custom_crop_name_bn: string;
  selling_unit: SellingUnit;
  description: string;
  quantity_kg: string;
  asking_price_per_kg: string;
  harvest_date: string;
  available_from: string;
  expires_at: string;
}

export interface ListingPhotoItem {
  media_id: string;
  url: string;
  position: number;
  content_type?: string | null;
  byte_size?: number | null;
  created_at?: string | null;
}

export interface FarmerPhotoListResponse {
  items: ListingPhotoItem[];
  max_photos: number;
  remaining: number;
}

export interface UploadPolicyResponse {
  enabled: boolean;
  can_upload: boolean;
  max_photos: number;
  remaining: number;
  max_bytes: number;
  accepted_types: string[];
  upload_url: string;
  reason?: string | null;
}

export interface FarmerListingResponse {
  listing_id: string;
  farmer_id: string;
  crop_id: number;
  crop: Crop;
  selling_unit: SellingUnit;
  description?: string | null;
  quantity_kg: string | number;
  available_qty_kg: number;
  asking_price_per_kg: string | number;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
  status: ListingStatus;
  is_available: boolean;
  created_at?: string | null;
  photo_url?: string | null;
  photos: ListingPhotoItem[];
  reject_reason?: string|null;
  reviewed_at: string|null;
}

export interface ActiveListingItem extends FarmerListingResponse {
  crop_name_en?: string;
  crop_name_bn?: string;
}

export interface Crop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category?: CropCategory | null;
  default_unit?: string | null;
  season_start_month?: number | null;
  season_end_month?: number | null;
  perishability_days?: number | null;
}

export interface CreateCropRequest {
  name_en: string;
  name_bn: string;
  category?: CropCategory;
  default_unit?: string;
}

export interface ListingPhoto {
  media_id: string;
  url: string;
  position: number;
  content_type?: string | null;
  byte_size?: number | null;
  created_at?: string | null;
}

export interface FarmerPhotoList {
  items: ListingPhoto[];
  max_photos: number;
  remaining: number;
}

export interface UploadPolicy {
  enabled: boolean;
  can_upload: boolean;
  max_photos: number;
  remaining: number;
  max_bytes: number;
  accepted_types: string[];
  upload_url: string;
  reason?: string | null;
}

export interface ListingLocation {
  union_id?: number | null;
  union_name_en?: string | null;
  union_name_bn?: string | null;
  upazila_id?: number | null;
  upazila_name_en?: string | null;
  upazila_name_bn?: string | null;
  district_id?: number | null;
  district_name_en?: string | null;
  district_name_bn?: string | null;
}

export interface FarmerListingCounts {
  open_threads: number;
  pending_offers: number;
  outstanding_samples: number;
  confirmed_orders: number;
}

export interface FarmerListingPermissions {
  can_edit: boolean;
  can_cancel: boolean;
}

export interface FarmerListing {
  listing_id: string;
  farmer_id: string;
  crop_id: number;
  crop: Crop;
  union_id?: number | null;
  collection_point_id?: string | null;
  selling_unit: SellingUnit;
  description?: string | null;
  quantity_kg: string | number;
  available_qty_kg: number;
  asking_price_per_kg: string | number;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
  status: ListingStatus;
  is_available: boolean;
  created_at?: string | null;
  location?: ListingLocation | null;
  photo_url?: string | null;
  photos: ListingPhoto[];
  counts: FarmerListingCounts;
  permissions: FarmerListingPermissions;
  reject_reason?: string|null;
  reviewed_at: string|null;
  product_details?: Record<string, string> | null;
}

export interface PageResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface FarmerListingsQuery {
  status?: ListingStatus;
  crop_id?: number;
  union_id?: number;
  search?: string;
  page?: number;
  page_size?: number;
}

export interface CreateListingRequest {
  crop_id: number;
  selling_unit?: "kg" | "piece";
  description?: string | null;
  quantity_kg: number;
  available_qty_kg: number;
  asking_price_per_kg: number;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
}

export interface CreateListingFormState {
  crop_id: number | "";
  custom_crop_name_en: string;
  custom_crop_name_bn: string;
  selling_unit: "kg" | "piece";
  description: string;
  quantity_kg: string;
  asking_price_per_kg: string;
  harvest_date: string;
  available_from: string;
  expires_at: string;
}

export interface ActiveListingItem extends FarmerListing {
  crop_name_en?: string;
  crop_name_bn?: string;
}