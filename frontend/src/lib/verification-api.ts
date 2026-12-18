// Seller verification API client (backend src/routers/verification_router.py).
import { apiRequest } from "./api";
import { uploadMedia, type UploadOptions } from "./media-api";
import { preparePhoto, uploadName } from "./listing-photos";
import type {
  DecisionAction,
  DocumentKind,
  FarmPayload,
  FarmType,
  RegistrationPayload,
  SellerPayload,
  SellerType,
  VerificationStatus,
} from "./seller-verification";

export interface RegistrationOut {
  registration_id: string;
  kind: string;
  number: string;
  issuing_authority: string | null;
  issued_on: string | null;
  expires_on: string | null;
  expired: boolean;
  /** Always false: Biponi cannot confirm numbers with the issuing office. */
  confirmed_by_issuer: boolean;
}

export interface DocumentOut {
  document_id: string;
  kind: DocumentKind;
  label: string | null;
  mime_type: string;
  size_bytes: number;
  registration_id: string | null;
  created_at: string;
  url: string;
  download_url: string;
}

export interface EventOut {
  action: string;
  from_status: VerificationStatus | null;
  to_status: VerificationStatus | null;
  actor_role: "applicant" | "agent" | "admin" | "system";
  actor_name: string | null;
  message: string | null;
  note: string | null;
  created_at: string;
}

export interface MyVerification {
  seller_type: SellerType;
  status: VerificationStatus;
  is_verified: boolean;
  message: string | null;
  farm_name: string | null;
  farm_type: FarmType | null;
  farm_type_other: string | null;
  farm_address: string | null;
  representative_title: string | null;
  farming_notes: string | null;
  registrations: RegistrationOut[];
  documents: DocumentOut[];
  history: EventOut[];
  can_edit: boolean;
  can_resubmit: boolean;
  can_upgrade: boolean;
  max_documents: number;
}

export interface PlaceOut {
  district_id: number | null;
  district_en: string | null;
  district_bn: string | null;
  upazila_en: string | null;
  upazila_bn: string | null;
  union_en: string | null;
  union_bn: string | null;
}

export interface ApplicationSummary {
  user_id: string;
  full_name: string;
  phone: string;
  seller_type: SellerType;
  farm_name: string | null;
  farm_type: FarmType | null;
  status: VerificationStatus;
  is_verified: boolean;
  place: PlaceOut;
  review_district_id: number | null;
  reviewing_district_en: string | null;
  submitted_at: string | null;
  updated_at: string | null;
  documents: number;
  expired_registrations: number;
}

export interface ApplicationDetail extends ApplicationSummary {
  preferred_language: string | null;
  land_size_decimal: number | null;
  main_crops: string[];
  farming_notes: string | null;
  farm_type_other: string | null;
  farm_address: string | null;
  representative_title: string | null;
  message: string | null;
  registrations: RegistrationOut[];
  documents_list: DocumentOut[];
  history: EventOut[];
  member_since: string | null;
  listings_total: number;
  orders_total: number;
  actions: DecisionAction[];
}

export interface ApplicationPage {
  items: ApplicationSummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface DistrictStat {
  district_id: number;
  district_en: string;
  district_bn: string;
  pending: number;
  verified: number;
  rejected: number;
  has_agent: boolean;
}

export interface VerificationStats {
  individual_total: number;
  farm_total: number;
  by_status: Record<VerificationStatus, number>;
  verified_individuals: number;
  verified_farms: number;
  districts: DistrictStat[];
}

export interface QueueParams {
  status?: VerificationStatus | null;
  seller_type?: SellerType | null;
  farm_type?: FarmType | null;
  district_id?: number | null;
  upazila_id?: number | null;
  q?: string | null;
  page?: number;
  page_size?: number;
}

export function queueQuery(params: QueueParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `?${search}` : "";
}

export interface DecisionBody {
  action: DecisionAction;
  message?: string | null;
  note?: string | null;
}

const id = (value: string) => encodeURIComponent(value);

export const verificationApi = {
  mine: (signal?: AbortSignal) => apiRequest<MyVerification>("/api/me/verification", { signal }),
  update: (body: SellerPayload) => apiRequest<MyVerification>("/api/me/verification", { method: "PUT", body }),
  resubmit: () => apiRequest<MyVerification>("/api/me/verification/resubmit", { method: "POST" }),
  upgrade: (farm: FarmPayload, registrations: RegistrationPayload[]) =>
    apiRequest<MyVerification>("/api/me/verification/upgrade", { method: "POST", body: { farm, registrations } }),
  /** Photos are made smaller on the device first (see MAX_DOCUMENT_BYTES); PDFs go as they are. */
  upload: async (file: File, kind: DocumentKind, label: string | null, options?: UploadOptions) => {
    const query = new URLSearchParams({ kind });
    if (label) query.set("label", label.slice(0, 120));
    const photo = file.type.startsWith("image/");
    const body = photo ? await preparePhoto(file) : file;
    const fileName = photo && body !== file ? uploadName(body.type) : file.name;
    return uploadMedia<MyVerification>(`/api/me/verification/documents?${query}`, { file: body, fileName }, options);
  },
  removeDocument: (documentId: string) =>
    apiRequest<MyVerification>(`/api/me/verification/documents/${id(documentId)}`, { method: "DELETE" }),

  agentQueue: (params: QueueParams, signal?: AbortSignal) =>
    apiRequest<ApplicationPage>(`/api/district-agents/verifications${queueQuery(params)}`, { signal }),
  agentDetail: (userId: string, signal?: AbortSignal) =>
    apiRequest<ApplicationDetail>(`/api/district-agents/verifications/${id(userId)}`, { signal }),
  agentDecide: (userId: string, body: DecisionBody) =>
    apiRequest<ApplicationDetail>(`/api/district-agents/verifications/${id(userId)}/decision`, { method: "POST", body }),
  agentNote: (userId: string, note: string) =>
    apiRequest<ApplicationDetail>(`/api/district-agents/verifications/${id(userId)}/notes`, { method: "POST", body: { note } }),

  adminQueue: (params: QueueParams, signal?: AbortSignal) =>
    apiRequest<ApplicationPage>(`/api/admin/verifications${queueQuery(params)}`, { signal }),
  adminStats: (signal?: AbortSignal) => apiRequest<VerificationStats>("/api/admin/verifications/stats", { signal }),
  adminDetail: (userId: string, signal?: AbortSignal) =>
    apiRequest<ApplicationDetail>(`/api/admin/verifications/${id(userId)}`, { signal }),
  adminDecide: (userId: string, body: DecisionBody) =>
    apiRequest<ApplicationDetail>(`/api/admin/verifications/${id(userId)}/decision`, { method: "POST", body }),
  adminNote: (userId: string, note: string) =>
    apiRequest<ApplicationDetail>(`/api/admin/verifications/${id(userId)}/notes`, { method: "POST", body: { note } }),
  adminReassign: (userId: string, districtId: number | null, reason: string) =>
    apiRequest<ApplicationDetail>(`/api/admin/verifications/${id(userId)}/reassign`, {
      method: "POST",
      body: { district_id: districtId, reason },
    }),
};
