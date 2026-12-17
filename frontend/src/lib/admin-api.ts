// Admin workspace API (migration 012). Every call is authorised again by the backend; amounts
// arrive as decimal strings and are shown as they are (never recomputed here).
import { apiRequest } from "./api";

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface DayPoint { day: string; count: number; amount: string }
export interface NamedCount { name: string; count: number; amount?: string | null }

export interface Dashboard {
  generated_at: string;
  users_total: number;
  users_by_role: Record<string, number>;
  users_suspended: number;
  users_verified: number;
  users_unverified: number;
  agents_active: number;
  agents_total: number;
  districts_total: number;
  districts_without_agent: number;
  drivers_pending: number;
  drivers_verified: number;
  listings_active: number;
  listings_pending: number;
  listings_rejected: number;
  orders_total: number;
  orders_by_status: Record<string, number>;
  payments_settled_count: number;
  payments_settled_amount: string;
  deliveries_active: number;
  collections_pending: number;
  outstanding_orders: number;
  outstanding_amount: string;
  overdue_orders: number;
  withdrawals_pending: number;
  reviews_reported: number;
  disputes_open: number;
  /** Fees, transport and agents (backend 17 Dec; older servers leave them out). */
  confirmation_fees_pending_orders?: number;
  confirmation_fees_pending_amount?: string;
  platform_fees_collected?: string;
  transport_requests_open?: number;
  deliveries_completed?: number;
  driver_fees_collected?: string;
  driver_fees_agreed?: string;
  agent_reviews_30d?: number;
  /** Work waiting for an admin (backend 17 Dec, migration 014 work; older servers leave them out). */
  refunds_pending?: number;
  deliveries_need_help?: number;
  agents_awaiting_sign_in?: number;
  registrations: DayPoint[];
  orders_daily: DayPoint[];
  payments_daily: DayPoint[];
  payment_methods: NamedCount[];
  listing_decisions: NamedCount[];
  delivery_outcomes: NamedCount[];
}

export interface AdminUserRow {
  user_id: string;
  full_name: string;
  phone: string;
  role: string;
  account_status: "active" | "suspended";
  is_verified: boolean;
  avg_rating: string | null;
  district_id: number | null;
  district_en: string | null;
  district_bn: string | null;
  upazila_en: string | null;
  upazila_bn: string | null;
  driver_status: string | null;
  created_at: string;
}

export interface AuditEntry {
  audit_id: string;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface AdminOrderBrief {
  order_id: string;
  role: string;
  counterparty: string | null;
  crop_en: string | null;
  crop_bn: string | null;
  total_amount: string | null;
  status: string;
  confirmed_at: string | null;
}

export interface AdminUserDetail extends AdminUserRow {
  suspended_at: string | null;
  suspension_reason: string | null;
  preferred_language: string | null;
  profile: Record<string, unknown>;
  orders_as_buyer: number;
  orders_as_farmer: number;
  deliveries_completed: number;
  listings_total: number;
  bought_amount: string;
  sold_amount: string;
  reviews_received: number;
  community_badges: string[];
  verified_badges: string[];
  outstanding_as_buyer: string;
  receivable_as_farmer: string;
  recent_orders: AdminOrderBrief[];
  audit: AuditEntry[];
  is_self: boolean;
  is_agent: boolean;
}

export type DriverAction = "approve" | "reject" | "suspend" | "restore" | "request_correction";

export interface AdminDriverRow {
  user_id: string;
  full_name: string;
  phone: string;
  account_status: string;
  vehicle_type: string | null;
  vehicle_reg_no: string | null;
  license_no: string | null;
  capacity_kg: string | null;
  verification_status: "pending" | "verified" | "rejected" | "suspended";
  verification_note: string | null;
  verified_at: string | null;
  is_available: boolean | null;
  deliveries_completed: number;
  deliveries_active: number;
  deliveries_cancelled: number;
  avg_rating: string | null;
  reviews_received: number;
  cash_held: string;
  collections_pending: number;
  last_located_at: string | null;
  created_at: string;
}

/** Which decisions a driver in each state can receive (the server checks the same table). */
export const DRIVER_ACTIONS: Record<AdminDriverRow["verification_status"], DriverAction[]> = {
  pending: ["approve", "request_correction", "reject", "suspend"],
  verified: ["request_correction", "suspend"],
  rejected: ["approve", "request_correction"],
  suspended: ["restore"],
};

export interface DistrictCoverage {
  district_id: number;
  name_en: string;
  name_bn: string;
  agent_id: string | null;
  agent_name: string | null;
  agent_phone: string | null;
  agent_active: boolean | null;
  /** Invited (migration 014) and has not signed in with their phone number yet. */
  agent_awaiting_sign_in?: boolean | null;
  farmers: number;
  pending_listings: number;
  open_messages: number;
}

export interface CreatedAgent {
  agent_id: string;
  user_id: string | null;
  name: string;
  phone_number: string;
  status: string;
  is_active: boolean;
  district_id: number;
  district_name_en: string;
  district_name_bn: string;
  created_at: string;
  awaiting_sign_in?: boolean;
}

/** One district agent, current or former (paused agents stay listed to be resumed or moved). */
export interface AgentRow {
  agent_id: string;
  name: string;
  phone_number: string;
  district_id: number;
  district_en: string;
  district_bn: string;
  is_active: boolean;
  awaiting_sign_in: boolean;
  created_at: string;
}

/** Counts of admin work waiting, for the admin menu's badges. */
export interface Attention {
  listings_pending: number;
  drivers_pending: number;
  disputes_open: number;
  reviews_reported: number;
  withdrawals_pending: number;
  refunds_pending: number;
  deliveries_need_help: number;
  districts_without_agent: number;
}

/** "01712345678", "8801712345678" or "+880 1712-345678" -> "+8801712345678"; null if not a BD mobile. */
export function normaliseAgentPhone(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, "");
  const local = digits.replace(/^\+?880/, "0");
  return /^01[3-9]\d{8}$/.test(local) ? `+88${local}` : null;
}

export function validateAgentForm(values: { name: string; phone: string; district: string }): string | null {
  if (values.name.trim().length < 2) return "Enter the agent's full name.";
  if (!normaliseAgentPhone(values.phone)) return "Enter a Bangladesh mobile number, for example 01712345678.";
  if (!values.district) return "Choose the district this agent will cover.";
  return null;
}


export interface Coverage {
  districts: DistrictCoverage[];
  agents_total: number;
  agents_active: number;
  districts_without_agent: number;
  pending_without_agent: number;
  agents?: AgentRow[];
  agents_awaiting_sign_in?: number;
}

export interface AdminListingRow {
  listing_id: string;
  status: string;
  crop_en: string;
  crop_bn: string;
  quantity: string;
  available: string;
  unit: string;
  price_per_unit: string;
  description: string | null;
  farmer_id: string;
  farmer_name: string;
  farmer_verified: boolean;
  district_id: number | null;
  district_en: string | null;
  district_bn: string | null;
  upazila_en: string | null;
  upazila_bn: string | null;
  district_has_active_agent: boolean;
  reject_reason: string | null;
  reviewed_at: string | null;
  reviewer: string | null;
  reviewer_kind: "admin" | "agent" | null;
  photos: string[];
  orders: number;
  created_at: string | null;
}

export interface AdminOrderRow {
  order_id: string;
  status: string;
  crop_en: string | null;
  crop_bn: string | null;
  quantity: string | null;
  unit: string;
  price_per_unit: string | null;
  total_amount: string | null;
  farmer_id: string;
  farmer_name: string;
  buyer_id: string;
  buyer_name: string;
  driver_id: string | null;
  driver_name: string | null;
  delivery_status: string | null;
  payment_terms: string | null;
  advance_amount: string | null;
  balance_due_date: string | null;
  payment_state: string;
  payment_method: string | null;
  paid: string;
  due: string;
  overdue: boolean;
  disputes_open: number;
  confirmed_at: string | null;
}

export interface TimelineEvent { at: string; kind: string; label: string; detail: string | null }

export interface AdminPaymentLine {
  payment_id: string;
  method: string;
  status: string;
  amount: string;
  provider_trx_id: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface Dispute {
  dispute_id: string;
  order_id: string;
  raised_by: string;
  raised_by_name: string | null;
  raised_by_role: string | null;
  reason: string;
  description: string | null;
  status: "open" | "investigating" | "resolved" | "rejected";
  admin_note: string | null;
  resolution: string | null;
  resolved_by_name: string | null;
  created_at: string | null;
  updated_at: string | null;
  resolved_at: string | null;
  crop_en: string | null;
  crop_bn: string | null;
  farmer_name: string | null;
  buyer_name: string | null;
  order_total: string | null;
}

export interface AdminOrderDetail extends AdminOrderRow {
  subtotal: string;
  delivery_fee: string;
  platform_fee: string;
  cod_fee: string;
  total_due: string;
  refunded: string;
  delivery_address: string | null;
  cancellation_reason: string | null;
  payments: AdminPaymentLine[];
  timeline: TimelineEvent[];
  disputes: Dispute[];
  /** The order's current delivery, and whether Biponi support can stop it. */
  delivery_job_id?: string | null;
  delivery_can_stop?: boolean;
}

function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

const post = <T,>(path: string, body: unknown) => apiRequest<T>(path, { method: "POST", body });

export const adminApi = {
  dashboard: (signal?: AbortSignal) => apiRequest<Dashboard>("/api/admin/dashboard", { signal }),
  users: (p: { q?: string; role?: string; status?: string; verified?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminUserRow>>(`/api/admin/users${query({ ...p, page_size: 25 })}`, { signal }),
  user: (id: string, signal?: AbortSignal) => apiRequest<AdminUserDetail>(`/api/admin/users/${id}`, { signal }),
  suspend: (id: string, reason: string) => post<AdminUserDetail>(`/api/admin/users/${id}/suspend`, { reason }),
  reactivate: (id: string, reason: string) => post<AdminUserDetail>(`/api/admin/users/${id}/reactivate`, { reason }),
  verify: (id: string, verified: boolean, reason: string) =>
    post<AdminUserDetail>(`/api/admin/users/${id}/verification`, { verified, reason }),
  drivers: (p: { q?: string; status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminDriverRow>>(`/api/admin/drivers${query({ ...p, page_size: 25 })}`, { signal }),
  decideDriver: (id: string, action: DriverAction, reason?: string) =>
    post<AdminDriverRow>(`/api/admin/drivers/${id}/verification`, { action, reason: reason || null }),
  coverage: (signal?: AbortSignal) => apiRequest<Coverage>("/api/admin/coverage", { signal }),
  /** Admin only: name, phone and district; the server sets up the phone sign-in and the agent role. */
  createAgent: (body: { name: string; phone_number: string; district_id: number }) =>
    post<CreatedAgent>("/api/admin/agents", body),
  setAgentActive: (agentId: string, active: boolean, reason: string) =>
    post<Coverage>(`/api/admin/agents/${agentId}/active`, { active, reason }),
  moveAgent: (agentId: string, districtId: number, reason: string) =>
    post<Coverage>(`/api/admin/agents/${agentId}/district`, { district_id: districtId, reason }),
  attention: (signal?: AbortSignal) => apiRequest<Attention>("/api/admin/attention", { signal }),
  /** Biponi support stops a delivery that cannot be completed (audited); the order goes back to confirmed. */
  stopDelivery: (orderId: string, reason: string) =>
    post<AdminOrderDetail>(`/api/admin/orders/${orderId}/stop-delivery`, { reason }),
  listings: (p: { status?: string; q?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminListingRow>>(`/api/admin/listings${query({ ...p, page_size: 24 })}`, { signal }),
  takeDown: (id: string, reason: string) => post<AdminListingRow>(`/api/admin/listings/${id}/take-down`, { reason }),
  orders: (p: { status?: string; q?: string; payment?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminOrderRow>>(`/api/admin/orders${query({ ...p, page_size: 25 })}`, { signal }),
  order: (id: string, signal?: AbortSignal) => apiRequest<AdminOrderDetail>(`/api/admin/orders/${id}`, { signal }),
  disputes: (p: { status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<Dispute>>(`/api/admin/disputes${query({ ...p, page_size: 25 })}`, { signal }),
  decideDispute: (id: string, status: "investigating" | "resolved" | "rejected", note: string) =>
    post<Dispute>(`/api/admin/disputes/${id}`, { status, note }),
  audit: (p: { target_type?: string; action?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AuditEntry>>(`/api/admin/audit${query({ ...p, page_size: 30 })}`, { signal }),
};

/** The participant side of disputes (buyer, farmer or driver of the order). */
export const disputeApi = {
  list: (orderId: string, signal?: AbortSignal) => apiRequest<Dispute[]>(`/api/orders/${orderId}/disputes`, { signal }),
  raise: (orderId: string, reason: string, description: string) =>
    post<Dispute[]>(`/api/orders/${orderId}/disputes`, { reason, description }),
};

/** "৳12,635" (no decimals when whole). Amount strings come from the server. */
export function taka(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "৳0";
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return `৳${n.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** Picks the Bangla or English name, falling back to the other. */
export function pickName(language: string, en?: string | null, bn?: string | null): string {
  return (language === "bn" ? bn || en : en || bn) || "";
}

/** A readable label for a snake_case value ("partial_due_date" -> "Partial due date"). */
export function humanize(value: string | null | undefined): string {
  if (!value) return "";
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type CoverageShow = "all" | "uncovered" | "waiting";

export function coverageFilter(rows: DistrictCoverage[], show: CoverageShow): DistrictCoverage[] {
  if (show === "uncovered") return rows.filter((r) => !r.agent_active);
  if (show === "waiting") return rows.filter((r) => r.pending_listings > 0 || r.open_messages > 0);
  return rows;
}


export type Tone = "good" | "warn" | "bad" | "info" | "muted";

/** The tone of a status word, shared by every admin list. */
export function toneOf(status: string | null | undefined): Tone {
  switch (status) {
    case "active":
    case "verified":
    case "paid":
    case "completed":
    case "delivered":
    case "resolved":
      return "good";
    case "pending":
    case "pending_review":
    case "open":
    case "investigating":
    case "advance_due":
    case "balance_due":
    case "partially_paid":
    case "cod":
    case "awaiting_driver":
    case "in_transit":
      return "warn";
    case "suspended":
    case "rejected":
    case "overdue":
    case "failed":
    case "cancelled":
    case "refund_due":
      return "bad";
    case "confirmed":
    case "unpaid":
      return "info";
    default:
      return "muted";
  }
}


export function formatWhen(iso: string | null | undefined, language: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(language === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function formatDay(iso: string | null | undefined, language: string): string {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(language === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A district agent's state in words: invited (not signed in yet), active or paused. */
export function agentState(agent: { is_active: boolean | null; awaiting_sign_in?: boolean | null }): {
  label: string;
  tone: "good" | "warn" | "muted" | "info";
} {
  if (!agent.is_active) return { label: "Paused", tone: "muted" };
  if (agent.awaiting_sign_in) return { label: "Waiting for first sign-in", tone: "info" };
  return { label: "Active", tone: "good" };
}

/** Districts an agent may move to: not their own; an active agent needs one without an active agent. */
export function moveTargets(agent: Pick<AgentRow, "district_id" | "is_active">, districts: DistrictCoverage[]): DistrictCoverage[] {
  return districts.filter((d) => d.district_id !== agent.district_id && (!agent.is_active || !d.agent_active));
}
