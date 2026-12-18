export type WholesaleSellingUnit = "kg" | "piece" | "maund";
export type CatchmentLevel =
  | "country"
  | "division"
  | "district"
  | "upazila"
  | "union";

export type BuyRequestStatus =
  | "open"
  | "full"
  | "closed"
  | "fulfilled"
  | "cancelled";

export type BidStatus =
  | "submitted"
  | "accepted"
  | "rejected"
  | "withdrawn"
  | "expired"
  | "cancelled";

export type BidDecisionAction = "accept" | "reject" | "withdraw" | "resubmit";

export interface CatalogCrop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category?: string | null;
  default_unit?: string | null;
  season_start_month?: number | null;
  season_end_month?: number | null;
  perishability_days?: number | null;
}

export interface FarmerCrop {
  farmer_id: string;
  crop_id: number;
  crop_name_en?: string | null;
  crop_name_bn?: string | null;
  created_at: string;
}

export interface FarmerCropCreatePayload {
  crop_id: number;
}

export interface BuyRequestItem {
  request_id: string;
  buyer_id: string;
  buyer_name?: string | null;
  buyer_company?:string | null;
  buyer_type?: string | null;
  selling_unit:WholesaleSellingUnit;
  crop_id: number;
  crop_name_en?: string | null;
  crop_name_bn?: string | null;
  quantity_kg: string | number;
  filled_qty_kg: string | number;
  remaining_qty_kg: string | number;
  price_low: string | number;
  price_high: string | number;
  delivery_union_id: number;
  delivery_union_en: string;
  delivery_union_bn: string;
  delivery_address: string;
  needed_by: string;
  bids_close_at: string;
  quality_notes?: string | null;
  catchment_level: CatchmentLevel | string;
  catchment_division_id?: number | null;
  catchment_district_id?: number | null;
  catchment_upazila_id?: number | null;
  catchment_union_id?: number | null;
  catchment_label_en?: string | null;
  catchment_label_bn?: string | null;
  status: BuyRequestStatus | string;
  created_at: string;
}

export interface BidItem {
  bid_id: string;
  request_id: string;
  farmer_id: string;
  farmer_name: string;
  offered_qty_kg: string | number;
  price_per_kg: string | number;
  ready_by: string;
  pickup_union_id: number;
  pickup_union_en: string;
  pickup_union_bn: string;
  pickup_address: string;
  note?: string | null;
  accepted_qty_kg?: string | number | null;
  status: BidStatus | string;
  created_at: string;
  updated_at: string;
}

export interface BuyRequestDetail extends BuyRequestItem {
  bids: BidItem[];
}

export interface BuyRequestCreatePayload {
  crop_id: number;
  quantity_kg: number;
  price_low?: number;
  price_high: number;
  delivery_union_id: number;
  delivery_address: string;
  selling_unit: WholesaleSellingUnit;
  needed_by: string;
  bids_close_at: string;
  quality_notes?: string | null;
  catchment_level: CatchmentLevel;
  catchment_division_id?: number | null;
  catchment_district_id?: number | null;
  catchment_upazila_id?: number | null;
  catchment_union_id?: number | null;
}

export interface BuyRequestUpdatePayload {
  bids_close_at?: string;
  status?: "open" | "closed" | "cancelled";
  quality_notes?: string | null;
  catchment_level?: CatchmentLevel;
  catchment_division_id?: number | null;
  catchment_district_id?: number | null;
  catchment_upazila_id?: number | null;
  catchment_union_id?: number | null;
}

export interface BidCreatePayload {
  offered_qty_kg: number;
  price_per_kg: number;
  ready_by: string;
  pickup_union_id?: number | null;
  pickup_address: string;
  note?: string | null;
}

export interface BidUpdatePayload {
  offered_qty_kg?: number;
  price_per_kg?: number;
  ready_by?: string;
  pickup_union_id?: number | null;
  pickup_address?: string;
  note?: string | null;
}

export interface BidDecisionPayload {
  action: BidDecisionAction;
  accepted_qty_kg?: number | null;
}

export interface ChosenBidItem extends BidItem {
  chosen_qty_kg: number | string;
  farmer_rating?: number | string | null;
  distance_km: number | string;
  distance_is_estimate?: boolean;
  goods_cost: number | string;
  delivery_cost: number | string;
  line_total: number | string;
  landed_cost_per_kg: number | string;
}

export interface BestBidsResponse {
  fulfilled: number | string;
  remaining: number | string;
  choosen_bids: ChosenBidItem[];
  needed_qty_kg: number | string;
  goods_cost: number | string;
  delivery_cost: number | string;
  total_cost: number | string;
  avg_cost_per_kg?: number | string | null;
  notes: string[];
}

export interface OptimizeBidsParams {
  alpha?: number;
  include_new_farmers?: boolean;
  cutoff_rating?: number;
}