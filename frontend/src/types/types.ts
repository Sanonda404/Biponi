export type MarketRole = "farmer" | "buyer" | "driver";
/** agent and admin exist in the backend but cannot be chosen at registration. */
export type AccountRole = MarketRole | "agent" | "admin";
export type PreferredLanguage = "bn" | "en";
export type BuyerType = "retailer" | "restaurant" | "chain" | "wholesaler" | "other";
export type VehicleType = "pickup" | "mini_truck" | "truck" | "van";

export interface ApiUser {
  user_id: string;
  phone: string;
  full_name: string;
  role: AccountRole;
  preferred_language: PreferredLanguage | null;
  has_smartphone: boolean | null;
  union_id: number | null;
  is_verified: boolean | null;
  /** Decimals arrive as strings to keep their precision. */
  avg_rating: string | null;
  created_at: string;
}

export interface FarmerProfile {
  user_id: string;
  land_size_decimal: string | null;
  main_crops: string[] | null;
  uses_informal_credit: boolean | null;
}

export interface BuyerProfile {
  user_id: string;
  business_name: string | null;
  buyer_type: BuyerType | null;
  trade_license_no: string | null;
  delivery_address: string | null;
}

export interface DriverProfile {
  user_id: string;
  license_no: string | null;
  vehicle_type: VehicleType | null;
  vehicle_reg_no: string | null;
  capacity_kg: string | null;
  is_available: boolean | null;
}

export type ApiProfile = FarmerProfile | BuyerProfile | DriverProfile;

export interface AuthUserResponse {
  user: ApiUser;
  profile: ApiProfile | null;
}

export type SessionResponse =
  | { status: "registered"; phone: string; user: ApiUser; profile: ApiProfile | null }
  | { status: "needs_registration"; phone: string; user: null; profile: null };

export interface FarmerProfileInput {
  land_size_decimal?: number | null;
  main_crops?: string[] | null;
  uses_informal_credit?: boolean;
}

export interface BuyerProfileInput {
  business_name?: string | null;
  buyer_type?: BuyerType | null;
  trade_license_no?: string | null;
  delivery_address?: string | null;
}

export interface DriverProfileInput {
  license_no?: string | null;
  vehicle_type?: VehicleType | null;
  vehicle_reg_no?: string | null;
  capacity_kg?: number | null;
  is_available?: boolean;
}

interface RegistrationBase {
  full_name: string;
  preferred_language: PreferredLanguage;
  has_smartphone?: boolean;
  union_id?: number | null;
}

/** Phone and Firebase UID are never sent: the backend reads them from the verified token. */
export type RegisterRequest =
  | (RegistrationBase & { role: "farmer"; profile?: FarmerProfileInput })
  | (RegistrationBase & { role: "buyer"; profile?: BuyerProfileInput })
  | (RegistrationBase & { role: "driver"; profile?: DriverProfileInput });

export interface UserUpdateRequest {
  full_name?: string;
  preferred_language?: PreferredLanguage;
  has_smartphone?: boolean;
  union_id?: number | null;
}

export type ProfileInput = FarmerProfileInput | BuyerProfileInput | DriverProfileInput;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
export type ApiErrorKind =
  | "not_configured"
  | "network"
  | "unauthenticated"
  | "forbidden"
  | "conflict"
  | "validation"
  | "unavailable"
  | "server";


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