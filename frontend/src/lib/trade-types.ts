import type { MediaItem } from "./media-api";
// Milestone 3 trade API contract: TypeScript copies of backend/src/schemas/trade.py.
// Shared by the buyer and farmer screens. Change only together with the backend schema.
//
// Decimals arrive as strings with two places ("24.00") and are sent as strings.
// Every object carries a `permissions` block computed by the server for the caller:
// screens show buttons from it and never re-derive the rules (the backend enforces them).

import type { CropSummary, ListingLocation, ListingGrade, ListingPhoto, SellingUnit } from "./marketplace-types";

export type TradeRole = "buyer" | "farmer";
export type Decimal = string;

export type OfferStatus = "pending" | "countered" | "accepted" | "rejected" | "expired" | "withdrawn" | "cancelled";
export type ThreadStatus = "open" | "agreed" | "closed" | "expired";
export type OrderStatus =
  | "confirmed"
  | "awaiting_driver"
  | "in_transit"
  | "delivered"
  | "completed"
  | "disputed"
  | "cancelled"
  | "pending_payment";
export type SampleStatus = "requested" | "approved" | "shipped" | "delivered" | "rejected" | "cancelled";
/** pending_review and rejected (migration 011): a new listing waits for its district agent. */
export type ListingStatus = "pending_review" | "active" | "rejected" | "reserved" | "sold" | "expired" | "cancelled";
export type EventKind =
  | "offer_created"
  | "offer_countered"
  | "offer_withdrawn"
  | "offer_rejected"
  | "offer_accepted"
  | "offer_expired"
  | "thread_closed"
  | "order_cancelled"
  | "listing_cancelled";

/** The other side of a trade: public profile only (never phone or user id). */
export interface Party {
  full_name: string;
  is_verified: boolean;
  avg_rating: Decimal | null;
  /** Counted (public) reviews of this person. Optional only for older servers. */
  review_count?: number;
  /** Community reputation badges earned from reviews, never identity verification. */
  community_badges?: CommunityBadgeType[];
}

export type CommunityBadgeType = "trusted_farmer" | "trusted_buyer" | "reliable_driver";

export interface ListingRef {
  listing_id: string;
  crop: CropSummary;
  /** Not sent any more: the backend stopped mapping listings.grade (commit 15b348d). */
  grade?: ListingGrade | null;
  asking_price_per_kg: Decimal;
  available_qty_kg: Decimal;
  /** Every quantity and price of this trade (offers, order, sample) is in this unit. */
  selling_unit: SellingUnit;
  /** "expired" also when the end date has passed. */
  status: ListingStatus;
  is_available: boolean;
  photo_url: string | null;
}

export interface Offer {
  offer_id: string;
  parent_offer_id: string | null;
  proposed_by: TradeRole;
  price_per_kg: Decimal;
  quantity_kg: Decimal;
  /** Computed by the server (2 places, half up). */
  total_amount: Decimal;
  delivery_date: string | null;
  delivery_terms: string | null;
  /** Payment arrangement proposed with this offer (migration 012); accepting it agrees to it. */
  payment_terms?: PaymentTermsName | null;
  advance_amount?: Decimal | null;
  balance_due_date?: string | null;
  /** Effective status: a pending offer past its expiry reads "expired". */
  status: OfferStatus;
  created_at: string;
  expires_at: string | null;
}

export interface ThreadPermissions {
  can_make_offer: boolean;
  can_accept: boolean;
  can_reject: boolean;
  can_withdraw: boolean;
  can_close: boolean;
  can_message: boolean;
}

export interface Thread {
  thread_id: string;
  status: ThreadStatus;
  my_role: TradeRole;
  listing: ListingRef;
  counterparty: Party;
  latest_offer: Offer | null;
  pending_offer_id: string | null;
  order_id: string | null;
  permissions: ThreadPermissions;
  unread_count: number;
  created_at: string;
  last_activity_at: string;
}

export interface ThreadDetail extends Thread {
  /** Oldest first. */
  offers: Offer[];
}

export interface MessageEvent {
  kind: EventKind;
  by: TradeRole | null;
  reason: string | null;
  order_id: string | null;
}

export interface Message {
  message_id: string;
  sender: "me" | "counterparty" | "system";
  /** image / video / voice: migration 013 (body is then an optional caption). */
  message_type: "text" | "image" | "video" | "voice" | "offer_event" | "system";
  /** Text messages (and captions). */
  body: string | null;
  event: MessageEvent | null;
  offer_id: string | null;
  sent_at: string;
  read_at: string | null;
  /** The photo, video or voice recording (signed links that expire; see media-api). */
  media?: MediaItem | null;
  /** The sender removed it. */
  deleted?: boolean;
  client_message_id?: string | null;
  can_delete?: boolean;
}

export interface MessagePage {
  /** Oldest to newest. */
  items: Message[];
  has_more: boolean;
}

export interface Cancellation {
  cancelled_at: string | null;
  cancelled_by: TradeRole | null;
  reason: string | null;
}

export interface Order {
  order_id: string;
  status: OrderStatus;
  my_role: TradeRole;
  listing: ListingRef;
  counterparty: Party;
  quantity_kg: Decimal;
  price_per_kg: Decimal;
  total_amount: Decimal;
  delivery_address: string | null;
  thread_id: string | null;
  accepted_offer_id: string | null;
  confirmed_at: string;
  completed_at: string | null;
  cancellation: Cancellation | null;
  permissions: { can_cancel: boolean };
  /** The payment arrangement both sides agreed (migration 012); null = pay any time before delivery. */
  payment_terms?: PaymentTermsName | null;
  advance_amount?: Decimal | null;
  balance_due_date?: string | null;
  /** The Biponi confirmation fee still to pay (order detail only). Transport waits for it. */
  confirmation_fee_left?: Decimal | null;
  payment_due_at?: string | null;
}

export interface AcceptOfferResult {
  order: Order | null;
  thread: ThreadDetail;
}

export interface Sample {
  sample_id: string;
  status: SampleStatus;
  my_role: TradeRole;
  listing: ListingRef;
  counterparty: Party;
  quantity_kg: Decimal;
  note: string | null;
  requested_at: string;
  delivered_at: string | null;
  feedback: string | null;
  permissions: { can_approve: boolean; can_reject: boolean };
  /** Company-provided driver entered by the district agent (absent until one is assigned). */
  delivery?: SampleDelivery | null;
}

export type SampleDeliveryStage = "assigned" | "picked_up" | "in_transit" | "delivered";

export interface SampleDelivery {
  driver_name: string;
  driver_phone: string;
  vehicle_type: string;
  vehicle_reg_no: string | null;
  stage: SampleDeliveryStage;
  assigned_at: string;
  picked_up_at: string | null;
  in_transit_at: string | null;
  delivered_at: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface ListingActivity {
  open_thread_id: string | null;
  outstanding_sample: Sample | null;
  orders: { order_id: string; status: OrderStatus; confirmed_at: string }[];
}

/** GET /api/listings/{id}/summary: one of the calling farmer's own listings. */
export interface FarmerListingSummary {
  listing_id: string;
  listing: ListingRef;
  /** Orders delivered or completed (the farmer dashboard's rule). */
  total_earned_bdt: Decimal;
  /** Orders on the listing that are not cancelled. */
  orders_count: number;
  negotiations_count: number;
  open_negotiations_count: number;
}

export interface TradeSummary {
  offers_awaiting_me: number;
  open_threads: number;
  unread_messages: number;
  active_orders: number;
  /** Farmers only (requests on their listings); always 0 for buyers. */
  samples_awaiting_me: number;
}

// --- farmer listings -------------------------------------------------------
export interface FarmerListing {
  listing_id: string;
  /** The caller's own id. crop_id, union_id and collection_point_id repeat crop / location flat
   *  (the farmer dashboard reads them in that form). */
  farmer_id: string;
  crop_id: number;
  crop: CropSummary;
  union_id: number | null;
  collection_point_id: string | null;
  /** Fixed at creation, like the crop. Unit of every quantity and price below. */
  selling_unit: SellingUnit;
  description: string | null;
  quantity_kg: Decimal;
  available_qty_kg: Decimal;
  /** Quantity in orders that are not cancelled. */
  committed_qty_kg: Decimal;
  asking_price_per_kg: Decimal;
  // No grade: the API stopped sending it here (listings.grade is not mapped, commit 15b348d).
  harvest_date: string | null;
  available_from: string | null;
  expires_at: string | null;
  status: ListingStatus;
  is_available: boolean;
  created_at: string | null;
  location: ListingLocation | null;
  /** The cover: the first photo. */
  photo_url: string | null;
  /** Display order. Editing the listing never changes them. */
  photos: ListingPhoto[];
  counts: { open_threads: number; pending_offers: number; outstanding_samples: number; confirmed_orders: number };
  /** Set when an agent rejects the listing (migration 011); null otherwise. */
  reject_reason: string | null;
  /** When an agent (or an admin) approved or rejected it; null while it waits or if it never needed review. */
  reviewed_at: string | null;
  permissions: { can_edit: boolean; can_cancel: boolean };
}

// --- request bodies (the server rejects any other field) -------------------
export interface OfferTermsBody {
  price_per_kg: Decimal;
  quantity_kg: Decimal;
  delivery_date?: string | null;
  delivery_terms?: string | null;
  payment_terms?: PaymentTermsName | null;
  advance_amount?: Decimal | null;
  balance_due_date?: string | null;
}

export type PaymentTermsName = "full_advance" | "on_delivery" | "partial_on_delivery" | "partial_due_date" | "deferred";

export interface StartNegotiationBody extends OfferTermsBody {
  message?: string | null;
}

export interface MakeOfferBody extends OfferTermsBody {
  /** The latest offer the caller saw (null only when the thread has none). */
  parent_offer_id: string | null;
}

export interface SampleRequestBody {
  quantity_kg: Decimal;
  note?: string | null;
}

export interface ListingCreateBody {
  crop_id: number;
  /** kg (default) or piece; a piece listing uses whole numbers. Cannot be changed later. */
  selling_unit?: SellingUnit;
  /** Up to 2000 characters; blank means none. */
  description?: string | null;
  quantity_kg: Decimal;
  asking_price_per_kg: Decimal;
  harvest_date?: string | null;
  available_from?: string | null;
  expires_at?: string | null;
  union_id?: number | null;
  /** Optional: when sent, they must be the union's own upazila and district (checked, never stored). */
  upazila_id?: number | null;
  district_id?: number | null;
  collection_point_id?: string | null;
}

/** crop_id and selling_unit cannot be changed; description: null clears it. */
export type ListingUpdateBody = Partial<Omit<ListingCreateBody, "crop_id" | "quantity_kg" | "selling_unit">> & {
  /** The quantity still for sale; the total is recalculated by the server. */
  available_qty_kg?: Decimal;
};

// --- listing photos (Milestone 4) -------------------------------------------
export interface FarmerPhoto {
  media_id: string;
  url: string;
  position: number;
  content_type: string | null;
  byte_size: number | null;
  created_at: string | null;
}

export interface FarmerPhotoList {
  /** Display order; the first is the cover on marketplace cards. */
  items: FarmerPhoto[];
  max_photos: number;
  remaining: number;
}

/** GET .../photos/upload-policy: may the caller add a photo now, and what is accepted. */
export interface UploadPolicy {
  /** False until Supabase Storage is configured on the server. */
  enabled: boolean;
  can_upload: boolean;
  max_photos: number;
  remaining: number;
  max_bytes: number;
  accepted_types: string[];
  /** Relative API path for the multipart POST (field "file"). */
  upload_url: string;
  /** Why can_upload is false (a translation key), else null. */
  reason: string | null;
}

// --- the caller's own location (Milestone 4) ---------------------------------
export interface MyLocation {
  location: ListingLocation | null;
}

export interface MyLocationBody {
  district_id: number;
  upazila_id: number;
  union_id: number;
}

/** Limits enforced by the backend (schemas/trade.py); used for client-side checks. */
export const TRADE_LIMITS = {
  minPrice: 0.01,
  maxPrice: 1_000_000,
  minOfferKg: 1,
  maxTotal: 9_999_999_999.99,
  minSampleKg: 0.1,
  maxSampleKg: 5,
  maxDeliveryDays: 90,
  terms: 500,
  message: 1000,
  reason: 500,
  minCancelReason: 3,
  note: 500,
  description: 2000,
  maxPhotos: 6,
  maxPhotoBytes: 5 * 1024 * 1024,
  minSamplePieces: 1,
  maxSamplePieces: 5,
} as const;
