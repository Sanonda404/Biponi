export type PickupMode =
  | "hub_pickup"
  | "shared_transport"
  | "seller_pickup";

export type GroupStatus =
  | "open"
  | "closed"
  | "fulfilled"
  | "cancelled";

export type GroupMemberStatus =
  | "invited"
  | "requested"
  | "joined"
  | "declined"
  | "withdrawn";

export type GroupDealMode = "sell" | "buy";

export type GroupRelationship =
  | "creator"
  | "joined"
  | "invited"
  | "requested"
  | "near_upazila"
  | "near_district";

export interface NearMemberOut {
  user_id: string;
  full_name?: string | null;
  phone_number?: string | null;
  role?: string | null;
  district_id?: number | null;
  upazila_id?: number | null;
}

export interface GroupDealSummaryOut {
  deal_type: GroupDealMode;
  group_id: string;
  listing_id: string;
  creator_id: string;
  order_id?: string | null;
  max_qty?: number | null;
  cur_qty: number;
  price_limit: number;
  pickup_mode: PickupMode;
  pickup_location?: string | null;
  status: GroupStatus;
  my_relationship: GroupRelationship;
  created_at: string;
}

/* =======================
   GROUP SELL
   ======================= */

export interface GroupSellCreate {
  listing_id: string;
  max_qty?: number | null;
  min_price: number;
  pickup_mode?: PickupMode;
  pickup_location?: string | null;
}

export interface GroupSellUpdate {
  status?: GroupStatus | null;
  max_qty?: number | null;
  pickup_mode?: PickupMode | null;
  pickup_location?: string | null;
}

export interface GroupSellOut {
  group_id: string;
  listing_id: string;
  creator_id: string;
  max_qty?: number | null;
  cur_qty: number;
  min_price: number;
  pickup_mode: PickupMode;
  pickup_location?: string | null;
  status: GroupStatus;
  created_at: string;
}

export interface GroupSellMemberRequest {
  committed_qty_kg: number;
  offered_min_price: number;
  pickup_note?: string | null;
}

export interface GroupSellMemberInvite {
  phone_number?: string | null;
  farmer_id?: string | null;
  committed_qty_kg: number;
  offered_min_price: number;
  pickup_note?: string | null;
}

export interface GroupSellMemberStatusUpdate {
  status: GroupMemberStatus;
}

export interface GroupSellMemberOut {
  group_id: string;
  farmer_id: string;
  phone_number?: string | null;
  full_name?: string | null;
  committed_qty_kg: number;
  offered_min_price: number;
  pickup_note?: string | null;
  status: GroupMemberStatus;
  joined_at: string;
}

export interface GroupSellDetailOut extends GroupSellOut {
  members: GroupSellMemberOut[];
}

export interface GroupSellPreviewOut {
  current_group_min: number | null;
  new_group_min: number | null;
  current_asking: number | null;
  new_asking: number | null;
  asking_will_rise: boolean | null;
  current_qty: number | null;
  max_qty: number | null;
  pickup_mode: PickupMode | null;
  pickup_location: string | null;
}

/* =======================
   GROUP BUY
   ======================= */

export interface GroupBuyCreate {
  listing_id: string;
  initial_qty_kg: number;
  max_price: number;
  max_qty?: number | null;
  pickup_mode?: PickupMode;
  pickup_location?: string | null;
}

export interface GroupBuyUpdate {
  status?: GroupStatus | null;
  order_id?: string | null;
  max_qty?: number | null;
  pickup_mode?: PickupMode | null;
  pickup_location?: string | null;
}

export interface GroupBuyOut {
  group_id: string;
  listing_id: string;
  creator_id: string;
  order_id?: string | null;
  max_qty: number | null;
  cur_qty: number;
  max_price: number;
  pickup_mode: PickupMode;
  pickup_location?: string | null;
  status: GroupStatus;
  created_at: string;
}

export interface GroupBuyMemberRequest {
  qty_kg: number;
  offered_max_price: number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberInvite {
  phone_number: string;
  buyer_id?: string | null;
  qty_kg: number;
  offered_max_price: number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberStatusUpdate {
  status: GroupMemberStatus;
}

export interface GroupBuyMemberOut {
  group_id: string;
  buyer_id: string;
  phone_number?: string | null;
  full_name?: string | null;
  qty_kg: number;
  offered_max_price: number;
  pickup_note?: string | null;
  status: GroupMemberStatus;
  joined_at: string;
}

export interface GroupBuyDetailOut extends GroupBuyOut {
  members: GroupBuyMemberOut[];
}

export interface GroupBuyPreviewOut {
  current_group_max: number | null;
  new_group_max: number | null;
  order_price_conflict: boolean | null;
  current_qty: number | null;
  max_qty: number | null;
  pickup_mode: PickupMode | null;
  pickup_location: string | null;
}

/* =======================
   LISTING PRICE LIMIT
   ======================= */

export interface ListingPriceLimitUpsert {
  min_price_per_kg: number;
}

export interface ListingPriceLimitOut {
  listing_id: string;
  min_price_per_kg: number;
  updated_at: string;
}

/* =======================
   FORM STATE
   ======================= */

export interface GroupSellFormState {
  min_price: string;
  max_qty: string;
  pickup_mode: PickupMode;
  pickup_location: string;
  offered_min_price: string;
  pickup_note: string;
}