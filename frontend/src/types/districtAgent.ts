import type { SampleDelivery, SampleDeliveryStage } from "../lib/trade-types";
import type { ListingPhoto } from "../lib/marketplace-types";

export type ListingModerationDecision = "active" | "rejected";
export type MessageStatus = "open" | "in_progress" | "resolved";
export type FarmerMessageStatus = "open" | "in_progress" | "resolved";

export interface BilingualName {
  en?: string | null;
  bn?: string | null;
}
export interface DistrictAgentInfo {
  agent_id: string;
  user_id?: string | null;
  name: string;
  phone_number: string;
  status: string;
  is_active: boolean;
  district_id: number;
  district_name_en: string;
  district_name_bn: string;
  district: BilingualName;
  created_at: string;
}

export interface FarmerMessageCreatePayload {
  subject?: string | null;
  message_text: string;
}

export interface FarmerMessageItem {
  message_id: string;
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  agent_name?: string | null;
  district_name_en?: string | null;
  district_name_bn?: string | null;
  district: BilingualName;
  upazila_name_en?: string | null;
  upazila_name_bn?: string | null;
  upazila: BilingualName;
  subject?: string | null;
  message_text: string;
  status: FarmerMessageStatus | string;
  reply?: string | null;
  replied_at?: string | null;
  created_at: string;
}

export interface DistrictAgentProfile {
  agent_id: string;
  user_id?: string | null;
  name: string;
  phone_number: string;
  status : string
  is_active: boolean;
  district_id: number;
  district_name_en: string;
  district_name_bn: string;
  district: BilingualName;
  created_at: string;
}

export interface DistrictFarmerSummary {
  user_id: string;
  full_name: string;
  phone: string;
  is_verified: boolean;
  avg_rating?: number | null;
  upazila_name_en?: string | null;
  upazila_name_bn?: string | null;
  upazila: BilingualName;
  union_name_en?: string | null;
  union_name_bn?: string | null;
  union: BilingualName;
  district_name_en?: string | null;
  district_name_bn?: string | null;
  district: BilingualName;
  /** The farmer's activity, counted from their own posts and help requests. */
  created_at?: string | null;
  listings_total?: number;
  listings_live?: number;
  listings_pending?: number;
  listings_rejected?: number;
  last_listing_at?: string | null;
  help_open?: number;
  /** Agent verification: "farmer" (default) or "buyer" (Premium Verification), with a buyer's business details. */
  role?: "farmer" | "buyer";
  business_name?: string | null;
  buyer_type?: string | null;
  trade_license_no?: string | null;
  delivery_address?: string | null;
}

export interface PendingListingItem {
  listing_id: string;
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  farmer_is_verified: boolean;
  farmer_avg_rating?: number | null;
  crop_name_en: string;
  crop_name_bn: string;
  crop: BilingualName;
  union_name_en?: string | null;
  union_name_bn?: string | null;
  union: BilingualName;
  upazila_name_en?: string | null;
  upazila_name_bn?: string | null;
  upazila: BilingualName;
  district_name_en?: string | null;
  district_name_bn?: string | null;
  district: BilingualName;
  quantity_kg: number | string;
  available_qty_kg: number | string;
  asking_price_per_kg: number | string;
  selling_unit: string;
  description?: string | null;
  status?: string | null;
  created_at?: string | null;
  /** The farmer's home district (null when the account has no location). */
  district_id?: number | null;
  /** Whether an active agent covers that district (the admin queue shows every district). */
  district_has_active_agent?: boolean | null;
  crop_category?: string | null;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
  reject_reason?: string | null;
  reviewed_at?: string | null;
  /** Cover photo (first photo; never a video). */
  photo_url?: string | null;
  /** Every photo and video attached to the post, in order. */
  photos?: ListingPhoto[];
}

export type AgentActivityKind = "listing_approved" | "listing_rejected" | "help_replied";

export interface AgentActivityItem {
  kind: AgentActivityKind;
  at: string;
  farmer_id: string;
  farmer_name: string;
  listing_id?: string | null;
  message_id?: string | null;
  crop?: BilingualName | null;
  detail?: string | null;
}

export interface AgentOverview {
  agent: DistrictAgentProfile;
  farmers_total: number;
  farmers_verified: number;
  farmers_active: number;
  listings_pending: number;
  listings_live: number;
  approved_by_me: number;
  rejected_by_me: number;
  help_open: number;
  farmers_needing_help: number;
  recent_pending: PendingListingItem[];
  recent_activity: AgentActivityItem[];
}

export interface ListingReviewPayload {
  status: ListingModerationDecision;
  reject_reason?: string | null;
}

export interface ListingReviewResult {
  listing_id: string;
  crop_name_en: string;
  crop_name_bn: string;
  crop: BilingualName;
  farmer_name: string;
  status: string;
  reject_reason?: string | null;
  reviewed_at?: string | null;
}

export interface FarmerMessageItem {
  message_id: string;
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  agent_name?: string | null;
  district_name_en?: string | null;
  district_name_bn?: string | null;
  district: BilingualName;
  upazila_name_en?: string | null;
  upazila_name_bn?: string | null;
  upazila: BilingualName;
  subject?: string | null;
  message_text: string;
  status: MessageStatus | string;
  reply?: string | null;
  replied_at?: string | null;
  created_at: string;
}

export interface FarmerMessageReplyPayload {
  reply: string;
  status?: MessageStatus;
}
/** A sample request of the agent's district and its company-provided driver (migration 017). */
export interface AgentSampleParty {
  user_id: string;
  full_name: string;
  phone?: string | null;
  business_name?: string | null;
}

export interface AgentSample {
  sample_id: string;
  status: string;
  requested_at: string | null;
  quantity_kg: string | null;
  note: string | null;
  listing_id: string;
  product_en: string;
  product_bn: string;
  buyer: AgentSampleParty;
  farmer: AgentSampleParty;
  pickup_location: string;
  delivery_address: string;
  delivery: SampleDelivery | null;
  can_assign: boolean;
  next_stages: SampleDeliveryStage[];
}

export interface SampleDriverBody {
  driver_name: string;
  driver_phone: string;
  vehicle_type: string;
  vehicle_reg_no?: string | null;
}
