export type PickupMode = "hub_pickup" | "shared_transport" | "seller_pickup";

export type GroupStatus = "open" | "closed" | "fulfilled" | "cancelled";

export type GroupMemberStatus =
  | "invited"
  | "requested"
  | "joined"
  | "declined"
  | "withdrawn";

export type GroupDealMode = "sell" | "buy";

// --- Group Sell ---

export interface GroupSellCreate {
  listing_id: string; // UUID
  max_qty?: string | number | null;
  min_price: string | number;
  pickup_mode?: PickupMode;
  pickup_location?: string | null;
}

export interface GroupSellUpdate {
  status?: GroupStatus | null;
  max_qty?: string | number | null;
  pickup_mode?: PickupMode | null;
  pickup_location?: string | null;
}

export interface GroupSellOut {
  group_id: string; // UUID
  listing_id: string; // UUID
  creator_id: string; // UUID
  max_qty: string | null;
  cur_qty: string;
  min_price: string;
  pickup_mode: PickupMode | string;
  pickup_location: string | null;
  status: GroupStatus | string;
  created_at: string;
}

export interface GroupSellMemberRequest {
  committed_qty_kg: string | number;
  offered_min_price: string | number;
  pickup_note?: string | null;
}

export interface GroupSellMemberInvite {
  farmer_id: string; // UUID
  committed_qty_kg: string | number;
  offered_min_price: string | number;
  pickup_note?: string | null;
}

export interface GroupSellMemberStatusUpdate {
  status: GroupMemberStatus;
}

export interface GroupSellMemberOut {
  group_id: string; // UUID
  farmer_id: string; // UUID
  committed_qty_kg: string;
  offered_min_price: string;
  pickup_note: string | null;
  status: GroupMemberStatus | string;
  joined_at: string;
}

export interface GroupSellDetailOut extends GroupSellOut {
  members: GroupSellMemberOut[];
}

export interface GroupSellPreviewOut {
  current_group_min: string | null;
  new_group_min: string | null;
  current_asking: string | null;
  new_asking: string | null;
  asking_will_rise: boolean | null;
  current_qty: string | null;
  max_qty: string | null;
  pickup_mode: string | null;
  pickup_location: string | null;
}

// --- Group Buy ---

export interface GroupBuyCreate {
  listing_id: string; // UUID
  initial_qty_kg: string | number;
  max_price: string | number;
  max_qty?: string | number | null;
  pickup_mode?: PickupMode;
  pickup_location?: string | null;
}

export interface GroupBuyUpdate {
  status?: GroupStatus | null;
  order_id?: string | null; // UUID
  max_qty?: string | number | null;
  pickup_mode?: PickupMode | null;
  pickup_location?: string | null;
}

export interface GroupBuyOut {
  group_id: string; // UUID
  listing_id: string; // UUID
  creator_id: string; // UUID
  order_id: string | null; // UUID
  max_qty: string | null;
  cur_qty: string;
  max_price: string;
  pickup_mode: PickupMode | string;
  pickup_location: string | null;
  status: GroupStatus | string;
  created_at: string;
}

export interface GroupBuyMemberRequest {
  qty_kg: string | number;
  offered_max_price: string | number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberInvite {
  buyer_id: string; // UUID
  qty_kg: string | number;
  offered_max_price: string | number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberStatusUpdate {
  status: GroupMemberStatus;
}

export interface GroupBuyMemberOut {
  group_id: string; // UUID
  buyer_id: string; // UUID
  qty_kg: string;
  offered_max_price: string;
  pickup_note: string | null;
  status: GroupMemberStatus | string;
  joined_at: string;
}

export interface GroupBuyDetailOut extends GroupBuyOut {
  members: GroupBuyMemberOut[];
}

export interface GroupBuyPreviewOut {
  current_group_max: string | null;
  new_group_max: string | null;
  order_price_conflict: boolean | null;
  current_qty: string | null;
  max_qty: string | null;
  pickup_mode: string | null;
  pickup_location: string | null;
}

// --- Listing Price Limit ---

export interface ListingPriceLimitUpsert {
  min_price_per_kg: string | number;
}

export interface ListingPriceLimitOut {
  listing_id: string; // UUID
  min_price_per_kg: string;
  updated_at: string;
}