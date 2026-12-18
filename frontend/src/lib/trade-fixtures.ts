// Realistic example responses for every trade object and state. Used by the tests of
// both the buyer and the farmer screens, and to build screens before the backend runs.
// Shapes match backend/src/schemas/trade.py exactly (checked by tests/trade.test.ts).

import type {
  FarmerListing,
  FarmerPhotoList,
  ListingActivity,
  ListingRef,
  Message,
  MyLocation,
  Offer,
  Order,
  Page,
  Party,
  Sample,
  Thread,
  ThreadDetail,
  TradeSummary,
  UploadPolicy,
} from "./trade-types";

export const fixtureListing: ListingRef = {
  listing_id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
  // The real catalogue row (production crops table): Potato is crop 45, sold by the maund.
  crop: { crop_id: 45, name_en: "Potato", name_bn: "আলু", category: "vegetable", default_unit: "maund" },
  asking_price_per_kg: "25.00",
  available_qty_kg: "1500.00",
  // Potato is usually sold by the maund; Biponi lists maund crops in kg.
  selling_unit: "kg",
  status: "active",
  is_available: true,
  photo_url: null,
};

export const fixtureFarmer: Party = {
  full_name: "Rahima Khatun",
  is_verified: true,
  avg_rating: "4.50",
  review_count: 6,
  community_badges: ["trusted_farmer"],
  // Migration 017: an individual farmer (a registered farm would carry its farm name and type).
  seller_type: "individual",
  farm_name: null,
  farm_type: null,
};
export const fixtureBuyer: Party = {
  full_name: "Dhaka Fresh Mart",
  is_verified: false,
  avg_rating: null,
  review_count: 0,
  community_badges: [],
  seller_type: null, // not a seller
  farm_name: null,
  farm_type: null,
};

export const fixtureBuyerOffer: Offer = {
  offer_id: "a1000000-0000-4000-8000-000000000001",
  parent_offer_id: null,
  proposed_by: "buyer",
  price_per_kg: "24.00",
  quantity_kg: "500.00",
  total_amount: "12000.00",
  delivery_date: "2027-01-10",
  delivery_terms: "Pickup from Sherpur hub",
  payment_terms: null,
  advance_amount: null,
  balance_due_date: null,
  status: "countered",
  created_at: "2026-12-12T09:30:00+06:00",
  expires_at: "2026-12-14T09:30:00+06:00",
};

export const fixtureFarmerCounter: Offer = {
  offer_id: "a1000000-0000-4000-8000-000000000002",
  parent_offer_id: fixtureBuyerOffer.offer_id,
  proposed_by: "farmer",
  price_per_kg: "24.50",
  quantity_kg: "500.00",
  total_amount: "12250.00",
  delivery_date: "2027-01-10",
  delivery_terms: "Pickup from Sherpur hub",
  payment_terms: null,
  advance_amount: null,
  balance_due_date: null,
  status: "pending",
  created_at: "2026-12-12T11:05:00+06:00",
  expires_at: "2026-12-14T11:05:00+06:00",
};

/** The buyer's view of an open negotiation with the farmer's counteroffer waiting. */
export const fixtureThreadBuyer: ThreadDetail = {
  thread_id: "5b0c4a8e-4f3e-4e7e-9a51-2f7d0c9b8a11",
  status: "open",
  my_role: "buyer",
  listing: fixtureListing,
  counterparty: fixtureFarmer,
  latest_offer: fixtureFarmerCounter,
  pending_offer_id: fixtureFarmerCounter.offer_id,
  order_id: null,
  permissions: {
    can_make_offer: true,
    can_accept: true,
    can_reject: true,
    can_withdraw: false,
    can_close: true,
    can_message: true,
  },
  unread_count: 1,
  created_at: "2026-12-12T09:30:00+06:00",
  last_activity_at: "2026-12-12T11:05:00+06:00",
  offers: [fixtureBuyerOffer, fixtureFarmerCounter],
};

/** The same negotiation as the farmer sees it. */
export const fixtureThreadFarmer: ThreadDetail = {
  ...fixtureThreadBuyer,
  my_role: "farmer",
  counterparty: fixtureBuyer,
  permissions: {
    can_make_offer: false,
    can_accept: false,
    can_reject: false,
    can_withdraw: true,
    can_close: true,
    can_message: true,
  },
  unread_count: 0,
};

export const fixtureOrder: Order = {
  order_id: "0d000000-0000-4000-8000-000000000001",
  status: "confirmed",
  my_role: "buyer",
  listing: { ...fixtureListing, available_qty_kg: "1000.00" },
  counterparty: fixtureFarmer,
  quantity_kg: "500.00",
  price_per_kg: "24.50",
  total_amount: "12250.00",
  delivery_address: "House 4, Road 2, Dhanmondi, Dhaka",
  thread_id: fixtureThreadBuyer.thread_id,
  accepted_offer_id: fixtureFarmerCounter.offer_id,
  confirmed_at: "2026-12-12T11:20:00+06:00",
  completed_at: null,
  cancellation: null,
  permissions: { can_cancel: true },
  payment_terms: null,
  advance_amount: null,
  balance_due_date: null,
  confirmation_fee_left: null,
};

/** After the agreement: the thread is agreed and points at the order. */
export const fixtureThreadAgreed: ThreadDetail = {
  ...fixtureThreadBuyer,
  status: "agreed",
  latest_offer: { ...fixtureFarmerCounter, status: "accepted" },
  pending_offer_id: null,
  order_id: fixtureOrder.order_id,
  permissions: {
    can_make_offer: false,
    can_accept: false,
    can_reject: false,
    can_withdraw: false,
    can_close: false,
    can_message: true,
  },
  offers: [fixtureBuyerOffer, { ...fixtureFarmerCounter, status: "accepted" }],
};

export const fixtureOrderCancelled: Order = {
  ...fixtureOrder,
  status: "cancelled",
  listing: fixtureListing,
  cancellation: {
    cancelled_at: "2026-12-13T08:00:00+06:00",
    cancelled_by: "farmer",
    reason: "Crop damaged by rain",
  },
  permissions: { can_cancel: false },
  payment_terms: null,
  advance_amount: null,
  balance_due_date: null,
};

export const fixtureMessages: Message[] = [
  {
    message_id: "e1000000-0000-4000-8000-000000000001",
    sender: "system",
    message_type: "offer_event",
    body: null,
    event: { kind: "offer_created", by: "buyer", reason: null, order_id: null },
    offer_id: fixtureBuyerOffer.offer_id,
    sent_at: "2026-12-12T09:30:00+06:00",
    read_at: "2026-12-12T09:40:00+06:00",
    media: null,
    deleted: false,
    client_message_id: null,
    can_delete: false,
  },
  {
    message_id: "e1000000-0000-4000-8000-000000000002",
    sender: "me",
    message_type: "text",
    body: "Can you do 24?",
    event: null,
    offer_id: null,
    sent_at: "2026-12-12T09:30:05+06:00",
    read_at: "2026-12-12T09:40:00+06:00",
    media: null,
    deleted: false,
    client_message_id: null,
    can_delete: false,
  },
  {
    message_id: "e1000000-0000-4000-8000-000000000003",
    sender: "system",
    message_type: "offer_event",
    body: null,
    event: { kind: "offer_countered", by: "farmer", reason: null, order_id: null },
    offer_id: fixtureFarmerCounter.offer_id,
    sent_at: "2026-12-12T11:05:00+06:00",
    read_at: null,
    media: null,
    deleted: false,
    client_message_id: null,
    can_delete: false,
  },
  {
    message_id: "e1000000-0000-4000-8000-000000000004",
    sender: "counterparty",
    message_type: "text",
    body: "Grade A, freshly harvested. 24.50 is my best price.",
    event: null,
    offer_id: null,
    sent_at: "2026-12-12T11:05:30+06:00",
    read_at: null,
    media: null,
    deleted: false,
    client_message_id: null,
    can_delete: false,
  },
];

export const fixtureSampleBuyer: Sample = {
  sample_id: "5a000000-0000-4000-8000-000000000001",
  status: "requested",
  my_role: "buyer",
  listing: fixtureListing,
  counterparty: fixtureFarmer,
  quantity_kg: "2.00",
  note: "For a quality check before a bulk order",
  requested_at: "2026-12-12T10:00:00+06:00",
  delivered_at: null,
  feedback: null,
  permissions: { can_approve: false, can_reject: false },
};

export const fixtureSampleFarmer: Sample = {
  ...fixtureSampleBuyer,
  my_role: "farmer",
  counterparty: fixtureBuyer,
  permissions: { can_approve: true, can_reject: true },
};

export const fixtureSummaryBuyer: TradeSummary = {
  offers_awaiting_me: 1,
  open_threads: 2,
  unread_messages: 3,
  active_orders: 1,
  samples_awaiting_me: 0,
};

export const fixtureSummaryFarmer: TradeSummary = {
  offers_awaiting_me: 2,
  open_threads: 5,
  unread_messages: 3,
  active_orders: 1,
  samples_awaiting_me: 1,
};

export const fixtureActivity: ListingActivity = {
  open_thread_id: fixtureThreadBuyer.thread_id,
  outstanding_sample: fixtureSampleBuyer,
  orders: [{ order_id: fixtureOrder.order_id, status: "confirmed", confirmed_at: fixtureOrder.confirmed_at }],
};

const PHOTO_BASE = "https://example.supabase.co/storage/v1/object/public/listing-photos/listings";

export const fixturePhotos: FarmerPhotoList = {
  items: [
    {
      media_id: "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      url: `${PHOTO_BASE}/${fixtureListing.listing_id}/0b6c1f9e-2d3a-4c5b-9e8f-7a6b5c4d3e2f.jpg`,
      position: 0,
      content_type: "image/jpeg",
      byte_size: 412_345,
      created_at: "2026-12-01T08:05:00+06:00",
    },
    {
      media_id: "8b2d3c4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
      url: `${PHOTO_BASE}/${fixtureListing.listing_id}/1c7d2e0f-3e4b-4d6c-8f9a-8b7c6d5e4f3a.webp`,
      position: 1,
      content_type: "image/webp",
      byte_size: 198_004,
      created_at: "2026-12-01T08:06:00+06:00",
    },
  ],
  max_photos: 6,
  remaining: 4,
};

export const fixtureUploadPolicy: UploadPolicy = {
  enabled: true,
  can_upload: true,
  max_photos: 6,
  remaining: 4,
  max_bytes: 5 * 1024 * 1024,
  accepted_types: ["image/jpeg", "image/png", "image/webp"],
  upload_url: `/api/farmer/listings/${fixtureListing.listing_id}/photos`,
  reason: null,
};

export const fixtureFarmerListing: FarmerListing = {
  listing_id: fixtureListing.listing_id,
  farmer_id: "40000000-0000-4000-8000-000000000001",
  crop_id: fixtureListing.crop.crop_id,
  crop: fixtureListing.crop,
  union_id: 1001,
  collection_point_id: null,
  selling_unit: "kg",
  description: "হিমাগারে রাখা বড় আকারের আলু। Large potatoes from cold storage, sorted and bagged.",
  product_details: null, // crops have none (migration 016: fish, meat and egg facts)
  quantity_kg: "2000.00",
  available_qty_kg: "1500.00",
  committed_qty_kg: "500.00",
  asking_price_per_kg: "25.00",
  harvest_date: "2026-12-01",
  available_from: null,
  expires_at: null,
  status: "active",
  is_available: true,
  created_at: "2026-12-01T08:00:00+06:00",
  location: {
    union: { id: 1001, name_en: "Khamarkandi", name_bn: "খামারকান্দি" },
    upazila: { id: 100, name_en: "Sherpur", name_bn: "শেরপুর" },
    district: { id: 10, name_en: "Bogura", name_bn: "বগুড়া" },
  },
  photo_url: fixturePhotos.items[0].url,
  photos: fixturePhotos.items.map(({ media_id, url }) => ({ media_id, url, media_type: "photo" as const })),
  counts: { open_threads: 2, pending_offers: 1, outstanding_samples: 1, confirmed_orders: 1 },
  reject_reason: null,
  reviewed_at: "2026-12-01T09:00:00+06:00",
  permissions: { can_edit: true, can_cancel: true },
};

/** A cauliflower listing sold by the piece (crop 56 in the real catalogue). */
export const fixturePieceListing: FarmerListing = {
  ...fixtureFarmerListing,
  listing_id: "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a",
  crop_id: 56,
  crop: { crop_id: 56, name_en: "Cauliflower", name_bn: "ফুলকপি", category: "vegetable", default_unit: "piece" },
  selling_unit: "piece",
  description: null,
  quantity_kg: "120.00",
  available_qty_kg: "120.00",
  committed_qty_kg: "0.00",
  asking_price_per_kg: "35.00",
  photo_url: null,
  photos: [],
  counts: { open_threads: 0, pending_offers: 0, outstanding_samples: 0, confirmed_orders: 0 },
};

export const fixtureMyLocation: MyLocation = { location: fixtureFarmerListing.location };

export function fixturePage<T>(items: T[], total = items.length, page = 1, pageSize = 12): Page<T> {
  return { items, total, page, page_size: pageSize, pages: Math.ceil(total / pageSize) };
}

/** Thread list entries (no `offers` array). */
export function asThread(detail: ThreadDetail): Thread {
  const { offers: _offers, ...thread } = detail;
  void _offers;
  return thread;
}
