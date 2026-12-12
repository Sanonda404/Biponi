export interface DashboardSummary {
  active_listings_count: number;
  total_available_kg: number;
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