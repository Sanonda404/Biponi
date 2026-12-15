export type PickupMode = "hub_pickup" | "shared_transport" | "seller_pickup";

export type GroupStatus = "open" | "closed" | "fulfilled" | "cancelled";

export type GroupMemberStatus =
  | "invited"
  | "requested"
  | "joined"
  | "declined"
  | "withdrawn";

export type GroupDealMode = "sell" | "buy";

/**
 * What a member status update may set. The server decides who may set what:
 * the creator approves (requested -> joined), declines a request, removes a member
 * (joined -> declined) or takes back an invitation (invited -> withdrawn); a member accepts
 * or declines their own invitation and withdraws their own request or membership.
 */
export type GroupMemberAction = "joined" | "declined" | "withdrawn";

/** Someone with your role near you, to invite (name and area only; the server never sends a phone). */
export interface NearMember {
  user_id: string;
  full_name: string;
  role: string;
  district_id: number | null;
  upazila_id: number | null;
}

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
  district_id?: number | string | null;
  upazila_id?: number | string | null;
}

export interface GroupDealSummaryOut {
  deal_type: GroupDealMode;
  group_id: string;
  listing_id: string;
  creator_id: string;
  order_id?: string | null;
  max_qty?: string | number | null;
  cur_qty: string | number;
  price_limit: string | number;
  pickup_mode: PickupMode | string;
  pickup_location?: string | null;
  status: GroupStatus | string;
  my_relationship: GroupRelationship;
  created_at: string;
}

// --- Group Sell ---

export interface GroupSellCreate {
  listing_id: string;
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
  group_id: string;
  listing_id: string;
  creator_id: string;
  max_qty?: string | number | null;
  cur_qty: string | number;
  min_price: string | number;
  pickup_mode: PickupMode | string;
  pickup_location?: string | null;
  status: GroupStatus | string;
  created_at: string;
}

export interface GroupSellMemberRequest {
  committed_qty_kg: string | number;
  offered_min_price: string | number;
  pickup_note?: string | null;
}

export interface GroupSellMemberInvite {
  phone_number?: string | null;
  farmer_id?: string | null;
  committed_qty_kg: string | number;
  offered_min_price: string | number;
  pickup_note?: string | null;
}

export interface GroupSellMemberStatusUpdate {
  status: GroupMemberAction;
}

export interface GroupSellMemberOut {
  group_id: string;
  farmer_id: string;
  phone_number?: string | null;
  full_name?: string | null;
  committed_qty_kg: string | number;
  offered_min_price: string | number;
  pickup_note?: string | null;
  status: GroupMemberStatus | string;
  joined_at: string;
}

export interface GroupSellDetailOut extends GroupSellOut {
  members: GroupSellMemberOut[];
}

/**
 * What adding one farmer would do (computed by the server, changes nothing). The group floor
 * is the highest minimum among the creator and joined farmers. floor_above_asking warns that
 * it would be above the listing's asking price; the price never changes by itself.
 */
export interface GroupSellPreviewOut {
  current_group_min: string;
  new_group_min: string;
  asking_price: string;
  floor_above_asking: boolean;
  current_qty: string;
  new_qty: string;
  max_qty: string | null;
  exceeds_max_qty: boolean;
  pickup_mode: string;
  pickup_location: string | null;
}

// --- Group Buy ---

export interface GroupBuyCreate {
  listing_id: string;
  initial_qty_kg: string | number;
  max_price: string | number;
  max_qty?: string | number | null;
  pickup_mode?: PickupMode;
  pickup_location?: string | null;
}

export interface GroupBuyUpdate {
  status?: GroupStatus | null;
  order_id?: string | null;
  max_qty?: string | number | null;
  pickup_mode?: PickupMode | null;
  pickup_location?: string | null;
}

export interface GroupBuyOut {
  group_id: string;
  listing_id: string;
  creator_id: string;
  order_id?: string | null;
  max_qty?: string | number | null;
  cur_qty: string | number;
  max_price: string | number;
  pickup_mode: PickupMode | string;
  pickup_location?: string | null;
  status: GroupStatus | string;
  created_at: string;
}

export interface GroupBuyMemberRequest {
  qty_kg: string | number;
  offered_max_price: string | number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberInvite {
  phone_number?: string | null;
  buyer_id?: string | null;
  qty_kg: string | number;
  offered_max_price: string | number;
  pickup_note?: string | null;
}

export interface GroupBuyMemberStatusUpdate {
  status: GroupMemberAction;
}

export interface GroupBuyMemberOut {
  group_id: string;
  buyer_id: string;
  phone_number?: string | null;
  full_name?: string | null;
  qty_kg: string | number;
  offered_max_price: string | number;
  pickup_note?: string | null;
  status: GroupMemberStatus | string;
  joined_at: string;
}

export interface GroupBuyDetailOut extends GroupBuyOut {
  members: GroupBuyMemberOut[];
}

/**
 * What adding one buyer would do (computed by the server, changes nothing). The group ceiling
 * is the lowest maximum among joined buyers. order_price_conflict warns that the listing's
 * asking price is above it; the price never changes by itself.
 */
export interface GroupBuyPreviewOut {
  current_group_max: string;
  new_group_max: string;
  asking_price: string;
  order_price_conflict: boolean;
  current_qty: string;
  new_qty: string;
  max_qty: string | null;
  exceeds_max_qty: boolean;
  exceeds_available: boolean;
  pickup_mode: string;
  pickup_location: string | null;
}

// --- Listing Price Limit ---

export interface ListingPriceLimitUpsert {
  min_price_per_kg: string | number;
}

export interface ListingPriceLimitOut {
  listing_id: string;
  min_price_per_kg: string | number;
  updated_at: string;
}

// --- Form State ---

export interface GroupSellFormState {
  min_price: string;
  max_qty: string;
  pickup_mode: PickupMode;
  pickup_location: string;
  offered_min_price: string;
  pickup_note: string;
}
