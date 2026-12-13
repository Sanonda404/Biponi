export type NegotiationThreadStatus = "open" | "closed" | "cancelled" | string;
export type NegotiationThreadType = "trade" | "transport" | string;
export type ThreadParticipantRoleInThread = "farmer" | "buyer" | "driver" | string;
export type OfferStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "countered"
  | "superseded"
  | "expired"
  | string;
export type ChatMessageType = "text" | "voice" | "offer" | "system" | string;

export interface NegotiationThreadCreate {
  thread_type: NegotiationThreadType;
  started_by?: string | null; // UUID
  counterparty_id?: string | null; // UUID
  listing_id?: string | null; // UUID
  order_id?: string | null; // UUID
  status?: NegotiationThreadStatus | null;
}

export interface NegotiationThread {
  thread_id: string; // UUID
  thread_type: NegotiationThreadType;
  listing_id: string | null; // UUID
  order_id: string | null; // UUID
  started_by: string; // UUID
  status: NegotiationThreadStatus | null;
  created_at: string | null; // ISO datetime string
}

export interface ThreadParticipant {
  thread_id: string; // UUID
  user_id: string; // UUID
  role_in_thread: ThreadParticipantRoleInThread | null;
}

export interface OfferCreate {
  thread_id?: string; // UUID
  proposed_by?: string; // UUID
  parent_offer_id?: string | null; // UUID
  price_per_kg?: string | number | null;
  quantity_kg?: string | number | null;
  transport_fare?: string | number | null;
  delivery_terms?: string | null;
  delivery_date?: string | null; // YYYY-MM-DD
  status?: OfferStatus | null;
  expires_at?: string | null; // ISO datetime string
}

export interface Offer {
  offer_id: string; // UUID
  thread_id: string; // UUID
  proposed_by: string; // UUID
  parent_offer_id: string | null; // UUID
  price_per_kg: string | null;
  quantity_kg: string | null;
  transport_fare: string | null;
  delivery_terms: string | null;
  delivery_date: string | null; // YYYY-MM-DD
  status: OfferStatus | null;
  created_at: string | null; // ISO datetime string
  expires_at: string | null; // ISO datetime string
}

export interface ChatMessageCreate {
  thread_id?: string; // UUID
  sender_id?: string; // UUID
  message_type?: ChatMessageType | null;
  body?: string | null;
  voice_url?: string | null;
  offer_id?: string | null; // UUID
  read_at?: string | null; // ISO datetime string
}

export interface ChatMessage {
  message_id: string; // UUID
  thread_id: string; // UUID
  sender_id: string; // UUID
  message_type: ChatMessageType | null;
  body: string | null;
  voice_url: string | null;
  offer_id: string | null; // UUID
  sent_at: string | null; // ISO datetime string
  read_at: string | null; // ISO datetime string
}

export interface NegotiationThreadDetail extends NegotiationThread {
  participants: ThreadParticipant[];
  offers: Offer[];
  messages: ChatMessage[];
}

export interface ConfirmedOrderSummary {
  order_id: string; // UUID
  listing_id?: string | null; // UUID
  buyer_id?: string | null; // UUID
  quantity_kg?: string | number | null;
  price_per_kg?: string | number | null;
  total_amount?: string | number | null;
  status?: string | null;
  delivery_address?: string | null;
}

export interface OfferAcceptResponse {
  offer: Offer;
  order: ConfirmedOrderSummary;
}

export interface ListingFarmerSummary {
  listing_id: string;
  total_earned_bdt: number;
  orders_count: number;
  negotiations_count: number;
  open_negotiations_count: number;
}