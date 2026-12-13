// Pure helpers for the trade screens: labels, event text, expiry, money preview and
// form validation. Every returned string is an English translation key for t().
// Totals shown here are previews only: the server computes the amounts it stores.

import type {
  EventKind,
  MakeOfferBody,
  MessageEvent,
  OfferStatus,
  OrderStatus,
  SampleRequestBody,
  SampleStatus,
  StartNegotiationBody,
  ThreadStatus,
  TradeRole,
} from "./trade-types";
import { TRADE_LIMITS } from "./trade-types";
import type { SellingUnit } from "./marketplace-types";

// ---------------------------------------------------------------------------
// statuses
// ---------------------------------------------------------------------------
export type StatusKind = "offer" | "thread" | "order" | "sample";
export type Tone = "neutral" | "active" | "success" | "warning" | "danger";

const STATUS: Record<StatusKind, Record<string, { label: string; tone: Tone }>> = {
  offer: {
    pending: { label: "Waiting for answer", tone: "active" },
    countered: { label: "Countered", tone: "neutral" },
    accepted: { label: "Accepted", tone: "success" },
    rejected: { label: "Rejected", tone: "danger" },
    expired: { label: "Expired", tone: "warning" },
    withdrawn: { label: "Withdrawn", tone: "neutral" },
    cancelled: { label: "Cancelled", tone: "danger" },
  },
  thread: {
    open: { label: "Negotiating", tone: "active" },
    agreed: { label: "Agreed", tone: "success" },
    closed: { label: "Closed", tone: "neutral" },
    expired: { label: "Expired", tone: "warning" },
  },
  order: {
    confirmed: { label: "Confirmed", tone: "success" },
    awaiting_driver: { label: "Awaiting driver", tone: "active" },
    in_transit: { label: "In transit", tone: "active" },
    delivered: { label: "Delivered", tone: "success" },
    completed: { label: "Completed", tone: "success" },
    disputed: { label: "Disputed", tone: "warning" },
    cancelled: { label: "Cancelled", tone: "danger" },
  },
  sample: {
    requested: { label: "Requested", tone: "active" },
    approved: { label: "Approved", tone: "success" },
    shipped: { label: "Shipped", tone: "active" },
    delivered: { label: "Delivered", tone: "success" },
    rejected: { label: "Rejected", tone: "danger" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  },
};

export function statusInfo(kind: StatusKind, status: string): { label: string; tone: Tone } {
  return STATUS[kind][status] ?? { label: status, tone: "neutral" };
}

export const THREAD_TABS: readonly { value: ThreadStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "agreed", label: "Agreed" },
  { value: "closed", label: "Closed" },
];

export const ORDER_FILTERS: readonly { value: OrderStatus | null; label: string }[] = [
  { value: null, label: "All orders" },
  { value: "confirmed", label: "Confirmed" },
  { value: "cancelled", label: "Cancelled" },
];

export const SAMPLE_FILTERS: readonly { value: SampleStatus | null; label: string }[] = [
  { value: null, label: "All requests" },
  { value: "requested", label: "Requested" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

export const roleLabel = (role: TradeRole) => (role === "buyer" ? "Buyer" : "Farmer");

export function isOfferStatus(value: string): value is OfferStatus {
  return value in STATUS.offer;
}

// ---------------------------------------------------------------------------
// events in the conversation
// ---------------------------------------------------------------------------
const EVENT_TEXT: Record<EventKind, { you: string; buyer: string; farmer: string }> = {
  offer_created: { you: "You made an offer", buyer: "The buyer made an offer", farmer: "The farmer made an offer" },
  offer_countered: {
    you: "You sent a counteroffer",
    buyer: "The buyer sent a counteroffer",
    farmer: "The farmer sent a counteroffer",
  },
  offer_withdrawn: {
    you: "You withdrew your offer",
    buyer: "The buyer withdrew their offer",
    farmer: "The farmer withdrew their offer",
  },
  offer_rejected: {
    you: "You rejected the offer",
    buyer: "The buyer rejected the offer",
    farmer: "The farmer rejected the offer",
  },
  offer_accepted: {
    you: "You accepted the offer. An order was created.",
    buyer: "The buyer accepted the offer. An order was created.",
    farmer: "The farmer accepted the offer. An order was created.",
  },
  offer_expired: { you: "Your offer expired", buyer: "The buyer's offer expired", farmer: "The farmer's offer expired" },
  thread_closed: {
    you: "You ended the negotiation",
    buyer: "The buyer ended the negotiation",
    farmer: "The farmer ended the negotiation",
  },
  order_cancelled: {
    you: "You cancelled the order",
    buyer: "The buyer cancelled the order",
    farmer: "The farmer cancelled the order",
  },
  listing_cancelled: {
    you: "You cancelled this listing. The negotiation was closed.",
    buyer: "The listing was cancelled. The negotiation was closed.",
    farmer: "The farmer cancelled this listing. The negotiation was closed.",
  },
};

/** "You sent a counteroffer" / "The farmer sent a counteroffer", from the caller's side. */
export function eventText(event: MessageEvent, myRole: TradeRole): string {
  const text = EVENT_TEXT[event.kind];
  if (!text) return "Negotiation updated";
  if (event.by === null) return event.kind === "offer_expired" ? "An offer expired" : "Negotiation updated";
  return event.by === myRole ? text.you : text[event.by];
}

// ---------------------------------------------------------------------------
// time
// ---------------------------------------------------------------------------
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Bangladesh has no daylight saving time

/** "12 Dec 2026, 09:30" in Bangladesh time (fixed month names so each has a translation). */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "";
  const d = new Date(time + DHAKA_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Today's date in Bangladesh, "YYYY-MM-DD" (what the server checks delivery dates against). */
export function dhakaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface TimeLeft {
  /** Translation key with a number, e.g. "Expires in 5 hours". */
  label: string;
  expired: boolean;
  /** Less than 6 hours left. */
  urgent: boolean;
}

export function timeLeft(expiresAt: string | null | undefined, now: Date = new Date()): TimeLeft | null {
  if (!expiresAt) return null;
  const end = new Date(expiresAt).getTime();
  if (Number.isNaN(end)) return null;
  const minutes = Math.floor((end - now.getTime()) / 60_000);
  if (minutes <= 0) return { label: "Expired", expired: true, urgent: false };
  if (minutes < 60)
    return { label: minutes === 1 ? "Expires in 1 minute" : `Expires in ${minutes} minutes`, expired: false, urgent: true };
  const hours = Math.floor(minutes / 60);
  return { label: hours === 1 ? "Expires in 1 hour" : `Expires in ${hours} hours`, expired: false, urgent: hours < 6 };
}

// ---------------------------------------------------------------------------
// money (exact, in hundredths, for previews)
// ---------------------------------------------------------------------------
const DECIMAL = /^\d{1,12}(\.\d{1,2})?$/;

/** "24.5" -> 2450n; null when not a plain number with at most two decimals. */
export function toHundredths(value: string): bigint | null {
  const text = value.trim();
  if (!DECIMAL.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}

export function fromHundredths(value: bigint): string {
  const whole = value / 100n;
  const fraction = (value % 100n).toString().padStart(2, "0");
  return `${whole}.${fraction}`;
}

/** price x quantity, rounded half up to 2 places, as the server computes it. */
export function totalPreview(price: string, quantity: string): string | null {
  const p = toHundredths(price);
  const q = toHundredths(quantity);
  if (p === null || q === null) return null;
  return fromHundredths((p * q + 50n) / 100n);
}

// ---------------------------------------------------------------------------
// form validation (the server checks the same rules again)
// ---------------------------------------------------------------------------
export interface OfferForm {
  price: string;
  quantity: string;
  deliveryDate: string;
  terms: string;
  message?: string;
}

export type FieldError = { field: "price" | "quantity" | "deliveryDate" | "terms" | "message" | "reason" | "note"; message: string };
export type Validated<T> = { ok: true; value: T } | ({ ok: false } & FieldError);

const fail = (field: FieldError["field"], message: string): { ok: false } & FieldError => ({ ok: false, field, message });

/** Offer terms in the listing's selling unit (price per kg or per piece; pieces are whole). */
export function validateOfferTerms(
  form: OfferForm,
  limits: { availableKg: string | number; today: string; unit?: SellingUnit },
): Validated<StartNegotiationBody> {
  const piece = limits.unit === "piece";
  const price = toHundredths(form.price);
  if (price === null) return fail("price", "Enter a price with at most two decimal places.");
  if (price < 1n || price > BigInt(TRADE_LIMITS.maxPrice * 100))
    return fail(
      "price",
      piece ? "The price must be between ৳0.01 and ৳10,00,000 per piece." : "The price must be between ৳0.01 and ৳10,00,000 per kg.",
    );
  const quantity = toHundredths(form.quantity);
  if (quantity === null) return fail("quantity", "Enter a quantity with at most two decimal places.");
  if (piece && quantity % 100n !== 0n) return fail("quantity", "This crop is sold by the piece: use a whole number.");
  if (quantity < BigInt(TRADE_LIMITS.minOfferKg * 100))
    return fail("quantity", piece ? "The quantity must be at least 1 piece." : "The quantity must be at least 1 kg.");
  const available = toHundredths(String(limits.availableKg));
  if (available !== null && quantity > available) return fail("quantity", "You cannot ask for more than is available.");
  if ((price * quantity + 50n) / 100n > 999_999_999_999n) return fail("quantity", "The total amount is too large.");
  const date = form.deliveryDate.trim();
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < limits.today || date > addDays(limits.today, TRADE_LIMITS.maxDeliveryDays))
      return fail("deliveryDate", "Choose a delivery date between today and 90 days from now.");
  }
  const terms = form.terms.trim();
  if (terms.length > TRADE_LIMITS.terms) return fail("terms", "Delivery terms can be at most 500 characters.");
  const message = (form.message ?? "").trim();
  if (message.length > TRADE_LIMITS.message) return fail("message", "Messages can be at most 1000 characters.");
  return {
    ok: true,
    value: {
      price_per_kg: fromHundredths(price),
      quantity_kg: fromHundredths(quantity),
      delivery_date: date || null,
      delivery_terms: terms || null,
      ...(message ? { message } : {}),
    },
  };
}

export function validateCounterOffer(
  form: OfferForm,
  limits: { availableKg: string | number; today: string; parentOfferId: string | null; unit?: SellingUnit },
): Validated<MakeOfferBody> {
  const result = validateOfferTerms({ ...form, message: "" }, limits);
  if (!result.ok) return result;
  return { ok: true, value: { ...result.value, parent_offer_id: limits.parentOfferId } };
}

export function validateSample(
  form: { quantity: string; note: string },
  availableKg: string | number,
  unit: SellingUnit = "kg",
): Validated<SampleRequestBody> {
  const quantity = toHundredths(form.quantity);
  if (quantity === null) return fail("quantity", "Enter a quantity with at most two decimal places.");
  if (unit === "piece") {
    if (quantity % 100n !== 0n || quantity < 100n || quantity > 500n)
      return fail("quantity", "A sample can be 1 to 5 whole pieces.");
  } else if (quantity < 10n || quantity > 500n) return fail("quantity", "A sample must be between 0.1 kg and 5 kg.");
  const available = toHundredths(String(availableKg));
  if (available !== null && quantity > available) return fail("quantity", "You cannot ask for more than is available.");
  const note = form.note.trim();
  if (note.length > TRADE_LIMITS.note) return fail("note", "The note can be at most 500 characters.");
  return { ok: true, value: { quantity_kg: fromHundredths(quantity), note: note || null } };
}

export function validateCancelReason(reason: string): Validated<string> {
  const text = reason.trim();
  if (text.length < TRADE_LIMITS.minCancelReason || text.length > TRADE_LIMITS.reason)
    return fail("reason", "Give a reason of 3 to 500 characters.");
  return { ok: true, value: text };
}

export function validateMessage(body: string): Validated<string> {
  const text = body.trim();
  if (!text) return fail("message", "Write a message first.");
  if (text.length > TRADE_LIMITS.message) return fail("message", "Messages can be at most 1000 characters.");
  return { ok: true, value: text };
}

/** A count for a nav badge: hidden at 0, "9+" above 9. */
export function badgeCount(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  return n > 9 ? "9+" : String(n);
}

// ---------------------------------------------------------------------------
// list pages: ?status=…&page=… in the URL
// ---------------------------------------------------------------------------
/** Read a list page's status filter and page number, ignoring anything unexpected. */
export function listParams<S extends string>(
  params: URLSearchParams,
  statuses: readonly (S | null)[],
  fallback: S | null,
): { status: S | null; page: number } {
  const raw = params.get("status");
  const status = statuses.find((s) => s !== null && s === raw) ?? (raw === "all" && statuses.includes(null) ? null : fallback);
  const page = Number(params.get("page"));
  return { status, page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1 };
}

export function listSearch(status: string | null, page: number): URLSearchParams {
  const params = new URLSearchParams();
  params.set("status", status ?? "all");
  if (page > 1) params.set("page", String(page));
  return params;
}
