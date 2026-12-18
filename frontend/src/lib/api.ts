import type { DistrictAgentProfile } from "../types/districtAgent";
import { auth } from "./firebase";
import type { SellerPayload, SellerType, VerificationStatus } from "./seller-verification";

// ---------------------------------------------------------------------------
// Types mirroring backend/src/schemas/user.py
// ---------------------------------------------------------------------------
export type MarketRole = "farmer" | "buyer" | "driver";
/** agent and admin exist in the backend but cannot be chosen at registration. */
export type AccountRole = MarketRole | "agent" | "admin";
export type PreferredLanguage = "bn" | "en";
export type BuyerType = "retailer" | "restaurant" | "chain" | "wholesaler" | "other";
export type VehicleType = "pickup" | "mini_truck" | "truck" | "van";

export interface ApiUser {
  user_id: string;
  phone: string;
  full_name: string;
  role: AccountRole;
  preferred_language: PreferredLanguage | null;
  has_smartphone: boolean | null;
  upazila_id : number | null;
  union_id: number | null;
  is_verified: boolean | null;
  /** Decimals arrive as strings to keep their precision. */
  avg_rating: string | null;
  created_at: string;
  /** Migration 012: an administrator can suspend an account (the reason is shown to its owner). */
  account_status?: "active" | "suspended";
  suspension_reason?: string | null;
}

export interface FarmerProfile {
  user_id: string;
  land_size_decimal: string | null;
  main_crops: string[] | null;
  uses_informal_credit: boolean | null;
  /** Migration 017 (optional only for older servers). */
  seller_type?: SellerType;
  farm_name?: string | null;
  farm_type?: string | null;
  verification_status?: VerificationStatus;
}

export interface BuyerProfile {
  user_id: string;
  business_name: string | null;
  buyer_type: BuyerType | null;
  trade_license_no: string | null;
  delivery_address: string | null;
}

export interface DriverProfile {
  user_id: string;
  license_no: string | null;
  vehicle_type: VehicleType | null;
  vehicle_reg_no: string | null;
  capacity_kg: string | null;
  is_available: boolean | null;
}

export type ApiProfile = FarmerProfile | BuyerProfile | DriverProfile;

export interface Address {
  division_en : string
  division_bn : string
  district_en : string
  district_bn : string
  upazila_en : string
  upazila_bn : string
  union_en : string | null
  union_bn : string | null
}

export interface AuthUserResponse {
  user: ApiUser;
  profile: ApiProfile | null;
  address: Address | null;
}

export type SessionResponse =
  | { status: "registered"; phone: string; user: ApiUser; profile: ApiProfile | null; address : Address | null}
  | { status: "needs_registration"; phone: string; user: null; profile: null; address : null };

export interface FarmerProfileInput {
  land_size_decimal?: number | null;
  main_crops?: string[] | null;
  uses_informal_credit?: boolean;
}

export interface BuyerProfileInput {
  business_name?: string | null;
  buyer_type?: BuyerType | null;
  trade_license_no?: string | null;
  delivery_address?: string | null;
}

export interface DriverProfileInput {
  license_no?: string | null;
  vehicle_type?: VehicleType | null;
  vehicle_reg_no?: string | null;
  capacity_kg?: number | null;
  is_available?: boolean;
}

interface RegistrationBase {
  full_name: string;
  preferred_language: PreferredLanguage;
  has_smartphone?: boolean;
  union_id?: number | null;
  upazila_id: number
}

/** Phone and Firebase UID are never sent: the backend reads them from the verified token. */
export type RegisterRequest =
  | (RegistrationBase & { role: "farmer"; profile?: FarmerProfileInput; seller?: SellerPayload })
  | (RegistrationBase & { role: "buyer"; profile?: BuyerProfileInput })
  | (RegistrationBase & { role: "driver"; profile?: DriverProfileInput });

export interface UserUpdateRequest {
  full_name?: string;
  preferred_language?: PreferredLanguage;
  has_smartphone?: boolean;
  union_id?: number | null;
}

export type ProfileInput = FarmerProfileInput | BuyerProfileInput | DriverProfileInput;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
export type ApiErrorKind =
  | "not_configured"
  | "network"
  | "unauthenticated"
  | "forbidden"
  | "conflict"
  | "validation"
  | "not_found"
  | "unavailable"
  | "server";

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;

  constructor(message: string, status: number, kind: ApiErrorKind) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
  }
}

function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "validation";
  if (status === 404) return "not_found";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  return "server";
}

const DEFAULT_MESSAGES: Record<ApiErrorKind, string> = {
  not_configured: "The Biponi server address is not configured.",
  network: "Cannot reach the Biponi server. Check your internet connection and try again.",
  unauthenticated: "Please sign in to continue.",
  forbidden: "You do not have permission to perform this action.",
  conflict: "Some of these details are already registered to another account.",
  validation: "Please check your details and try again.",
  not_found: "This item could not be found. It may have been removed or is no longer available.",
  // Every API call uses this client, not just sign-in: say what is actually unavailable.
  unavailable: "The Biponi server is temporarily unavailable. Please try again in a moment.",
  server: "Something went wrong. Please try again.",
};

// Readable names for the fields a validation error (422) can point at; others are de-snaked.
const FIELD_LABELS: Record<string, string> = {
  full_name: "Full name",
  preferred_language: "Preferred language",
  upazila_id: "Upazila",
  union_id: "Union",
  license_no: "Driving licence number",
  vehicle_type: "Vehicle type",
  vehicle_reg_no: "Vehicle registration number",
  capacity_kg: "Capacity (kg)",
  business_name: "Business name",
  buyer_type: "Buyer type",
  trade_license_no: "Trade licence",
  delivery_address: "Delivery address",
  land_size_decimal: "Land size (decimal)",
  main_crops: "Main crops",
};

/** "vehicle_reg_no" -> "Vehicle registration number"; unknown names lose their underscores. */
export function fieldLabel(name: string): string {
  return FIELD_LABELS[name] ?? name.replace(/_/g, " ");
}

/** FastAPI sends {detail: string} or, for validation errors, {detail: [{loc, msg}]}. */
function messageFromPayload(payload: unknown, kind: ApiErrorKind): string {
  const detail = typeof payload === "object" && payload !== null ? (payload as { detail?: unknown }).detail : undefined;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { loc?: unknown; msg?: unknown };
    const field = Array.isArray(first.loc) ? first.loc.filter((part) => typeof part === "string" && part !== "body").at(-1) : undefined;
    if (typeof first.msg === "string") return field ? `${fieldLabel(String(field))}: ${first.msg}` : first.msg;
  }
  return DEFAULT_MESSAGES[kind];
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------
function resolveBaseUrl(): string | null {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  // Local development falls back to the default uvicorn address; production must configure it.
  return import.meta.env.DEV ? "http://localhost:8000" : null;
}

const API_BASE_URL = resolveBaseUrl();

/** The API origin, or null when not configured (used by uploads that need XHR progress). */
export function apiBaseUrl(): string | null {
  return API_BASE_URL;
}

/** The signed-in user's Firebase ID token for an upload request; never stored or logged. */
export async function currentIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new ApiError(DEFAULT_MESSAGES.unauthenticated, 401, "unauthenticated");
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    throw new ApiError(DEFAULT_MESSAGES.network, 0, "network");
  }
}

/** ApiError for a finished request that failed (shared with the XHR upload). */
export function apiErrorFrom(status: number, payload: unknown): ApiError {
  const kind = kindForStatus(status);
  return new ApiError(messageFromPayload(payload, kind), status, kind);
}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Authenticated JSON request to the Biponi API. Attaches the current Firebase ID token
 * and, on a 401, forces one token refresh and retries once.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}, isRetry = false): Promise<T> {
  if (!API_BASE_URL) throw new ApiError(DEFAULT_MESSAGES.not_configured, 0, "not_configured");

  const user = auth.currentUser;
  if (!user) throw new ApiError(DEFAULT_MESSAGES.unauthenticated, 401, "unauthenticated");

  let token: string;
  try {
    token = await user.getIdToken(isRetry);
  } catch {
    throw new ApiError(DEFAULT_MESSAGES.network, 0, "network");
  }

  const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${token}` };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(DEFAULT_MESSAGES.network, 0, "network");
  }

  // The token may have expired between getIdToken() and the server check.
  if (response.status === 401 && !isRetry) return apiRequest<T>(path, options, true);

  const payload = await readJson(response);
  if (!response.ok) {
    const kind = kindForStatus(response.status);
    throw new ApiError(messageFromPayload(payload, kind), response.status, kind);
  }
  return payload as T;
}

export const authApi = {
  /** Verify the Firebase session with the backend; links an existing account by phone. */
  session: (signal?: AbortSignal) =>{
    return apiRequest<SessionResponse|DistrictAgentProfile>("/api/auth/session", { method: "POST", signal })},
  register: (body: RegisterRequest) =>
    apiRequest<AuthUserResponse>("/api/auth/register", { method: "POST", body }),
  me: () => apiRequest<AuthUserResponse>("/api/auth/me"),
  updateMe: (body: UserUpdateRequest) =>
    apiRequest<AuthUserResponse>("/api/auth/me", { method: "PATCH", body }),
  updateProfile: (body: ProfileInput) =>
    apiRequest<AuthUserResponse>("/api/auth/me/profile", { method: "PUT", body }),
};
