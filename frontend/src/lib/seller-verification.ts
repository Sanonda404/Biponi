// Individual farmers and registered farms, and their district-agent verification
// (backend migration 017, src/schemas/verification.py). Pure: no React, no network.
//
// Two ideas are never mixed up on screen:
//   * Biponi verification: the district agent reviewed the account ("Verified Farmer",
//     "Verified Farm");
//   * registration numbers a farm gives (DLS, DoF, trade licence, ...): shown as "provided by
//     the farm". Biponi cannot check them with the issuing office, so nothing here says
//     "government verified".

export type SellerType = "individual" | "farm";
export type FarmType = "crop" | "poultry" | "dairy" | "livestock" | "fish" | "mixed" | "other";
export type VerificationStatus = "pending" | "under_review" | "info_required" | "verified" | "rejected" | "suspended";
export type RegistrationKind =
  | "dls_farm" | "dof_hatchery" | "dof_fish_farm" | "trade_licence" | "tin" | "bin"
  | "rjsc" | "cooperative" | "farmer_card" | "other";
export type DocumentKind = "certificate" | "trade_licence" | "farm_photo" | "other";
export type DecisionAction = "start_review" | "request_info" | "approve" | "reject" | "suspend" | "reinstate";

export const FARM_TYPES: readonly { value: FarmType; label: string; hint: string }[] = [
  { value: "crop", label: "Crop farm", hint: "Rice, vegetables, fruit, spices and other crops." },
  { value: "poultry", label: "Poultry farm", hint: "Broiler, layer, duck, quail and hatcheries." },
  { value: "dairy", label: "Dairy farm", hint: "Milking cows or buffaloes." },
  { value: "livestock", label: "Livestock farm", hint: "Cattle fattening, goats and sheep." },
  { value: "fish", label: "Fish farm / aquaculture", hint: "Ponds, hatcheries, shrimp and prawn." },
  { value: "mixed", label: "Mixed agricultural farm", hint: "More than one of the above." },
  { value: "other", label: "Other", hint: "Describe it in your own words." },
];

export const FARM_TYPE_LABELS: Record<FarmType, string> = Object.fromEntries(
  FARM_TYPES.map((f) => [f.value, f.label]),
) as Record<FarmType, string>;

export interface RegistrationInfo {
  label: string;
  /** Who issues it (a suggestion for the "issued by" field). */
  authority: string;
  help: string;
}

export const REGISTRATIONS: Record<RegistrationKind, RegistrationInfo> = {
  dls_farm: {
    label: "DLS farm registration",
    authority: "Department of Livestock Services (Upazila Livestock Office)",
    help: "For poultry, dairy, cattle, goat and sheep farms registered with the livestock office.",
  },
  dof_hatchery: {
    label: "Fish hatchery registration",
    authority: "Department of Fisheries (District Fisheries Office)",
    help: "Hatcheries register under the Fish Hatchery Act 2010 and renew every year.",
  },
  dof_fish_farm: {
    label: "Fish farm registration",
    authority: "Department of Fisheries (Upazila Fisheries Office)",
    help: "If your fish farm is registered with the upazila fisheries office.",
  },
  trade_licence: {
    label: "Trade licence",
    authority: "Union Parishad, Pourashava or City Corporation",
    help: "Issued by your local government office.",
  },
  tin: { label: "TIN (e-TIN)", authority: "National Board of Revenue", help: "Taxpayer identification number." },
  bin: { label: "BIN (VAT registration)", authority: "National Board of Revenue", help: "Business identification number for VAT." },
  rjsc: {
    label: "Company registration (RJSC)",
    authority: "Registrar of Joint Stock Companies and Firms",
    help: "For farms run as a company or registered firm.",
  },
  cooperative: {
    label: "Cooperative registration",
    authority: "Department of Cooperatives",
    help: "For farmers' cooperatives and samities.",
  },
  farmer_card: {
    label: "Farmer Card (Krishi card)",
    authority: "Department of Agricultural Extension",
    help: "The DAE farmer card, if you have one. Not required.",
  },
  other: { label: "Other registration", authority: "", help: "Any other government registration or licence." },
};

const BUSINESS: readonly RegistrationKind[] = ["trade_licence", "tin", "bin", "rjsc", "cooperative", "other"];
const FARM_KINDS: Record<FarmType, readonly RegistrationKind[]> = {
  crop: BUSINESS,
  poultry: ["dls_farm", ...BUSINESS],
  dairy: ["dls_farm", ...BUSINESS],
  livestock: ["dls_farm", ...BUSINESS],
  fish: ["dof_hatchery", "dof_fish_farm", ...BUSINESS],
  mixed: ["dls_farm", "dof_hatchery", "dof_fish_farm", ...BUSINESS],
  other: ["dls_farm", "dof_hatchery", "dof_fish_farm", ...BUSINESS],
};
const INDIVIDUAL_KINDS: readonly RegistrationKind[] = ["farmer_card", "trade_licence", "other"];

/** The registrations that apply (same table as the server's allowed_kinds). */
export function applicableRegistrations(sellerType: SellerType, farmType: FarmType | null): readonly RegistrationKind[] {
  if (sellerType === "farm") return FARM_KINDS[farmType ?? "other"];
  return INDIVIDUAL_KINDS;
}

/** The registrations shown first for a farm type (the sector's own office). */
export function suggestedRegistrations(farmType: FarmType | null): readonly RegistrationKind[] {
  switch (farmType) {
    case "poultry":
    case "dairy":
    case "livestock":
      return ["dls_farm", "trade_licence"];
    case "fish":
      return ["dof_hatchery", "dof_fish_farm", "trade_licence"];
    case "mixed":
      return ["dls_farm", "dof_fish_farm", "trade_licence"];
    default:
      return ["trade_licence"];
  }
}

export const DOCUMENT_KINDS: readonly { value: DocumentKind; label: string }[] = [
  { value: "certificate", label: "Registration certificate" },
  { value: "trade_licence", label: "Trade licence" },
  { value: "farm_photo", label: "Farm photo" },
  { value: "other", label: "Other document" },
];

export const STATUS_INFO: Record<VerificationStatus, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger"; help: string }> = {
  pending: { label: "Pending verification", tone: "neutral", help: "Your district agent will review your details soon." },
  under_review: { label: "Under review", tone: "info", help: "Your district agent is reviewing your details." },
  info_required: { label: "Additional information required", tone: "warning", help: "Read the agent's message, update your details and send them again." },
  verified: { label: "Verified", tone: "success", help: "Your district agent has verified your account." },
  rejected: { label: "Rejected", tone: "danger", help: "Read the reason, correct your details and send them again." },
  suspended: { label: "Suspended", tone: "danger", help: "Your verification badge is paused. Contact your district agent." },
};

export const ACTION_LABELS: Record<DecisionAction, string> = {
  start_review: "Start review",
  request_info: "Request more information",
  approve: "Approve",
  reject: "Reject",
  suspend: "Suspend verification",
  reinstate: "Reinstate verification",
};

/** Actions that need a message to the applicant. */
export const NEEDS_MESSAGE: readonly DecisionAction[] = ["request_info", "reject", "suspend"];

export const EVENT_LABELS: Record<string, string> = {
  submitted: "Application submitted",
  resubmitted: "Sent again after corrections",
  review_started: "Review started",
  info_requested: "More information requested",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Verification suspended",
  reinstated: "Verification reinstated",
  reassigned: "Review moved to another district",
  note: "Internal note",
  upgraded_to_farm: "Changed to a registered farm",
  details_changed: "Details updated",
};

// ---------------------------------------------------------------------------
// badges: who is selling
// ---------------------------------------------------------------------------
export interface SellerIdentity {
  full_name: string;
  is_verified: boolean;
  seller_type?: SellerType | null;
  farm_name?: string | null;
  farm_type?: string | null;
}

export interface SellerDisplay {
  /** The name buyers see first: the farm's name for a farm. */
  name: string;
  /** "Individual farmer" or the farm's type. */
  kind: string;
  /** Badge text, only when the district agent verified the account. */
  badge: "Verified Farmer" | "Verified Farm" | null;
  isFarm: boolean;
  /** For a farm, the person behind it. */
  representative: string | null;
}

export function sellerDisplay(seller: SellerIdentity): SellerDisplay {
  const isFarm = seller.seller_type === "farm" && !!seller.farm_name;
  const farmType = (seller.farm_type ?? null) as FarmType | null;
  return {
    name: isFarm ? seller.farm_name! : seller.full_name,
    kind: isFarm ? (farmType ? FARM_TYPE_LABELS[farmType] ?? "Registered farm" : "Registered farm") : "Individual farmer",
    badge: seller.is_verified ? (isFarm ? "Verified Farm" : "Verified Farmer") : null,
    isFarm,
    representative: isFarm ? seller.full_name : null,
  };
}

// ---------------------------------------------------------------------------
// forms
// ---------------------------------------------------------------------------
export interface RegistrationDraft {
  kind: RegistrationKind;
  number: string;
  issuing_authority: string;
  issued_on: string;
  expires_on: string;
}

export interface FarmDraft {
  farm_name: string;
  farm_type: FarmType | null;
  farm_type_other: string;
  farm_address: string;
  representative_title: string;
}

export const EMPTY_FARM: FarmDraft = {
  farm_name: "",
  farm_type: null,
  farm_type_other: "",
  farm_address: "",
  representative_title: "",
};

export function emptyRegistration(kind: RegistrationKind): RegistrationDraft {
  return { kind, number: "", issuing_authority: REGISTRATIONS[kind].authority, issued_on: "", expires_on: "" };
}

/** The first problem with the farm's own details, or null. */
export function farmError(farm: FarmDraft): string | null {
  if (farm.farm_name.trim().length < 2) return "Enter the registered name of the farm.";
  if (!farm.farm_type) return "Choose the type of farm.";
  if (farm.farm_type === "other" && !farm.farm_type_other.trim()) return "Describe the type of farm.";
  if (farm.farm_address.trim().length < 3) return "Enter the farm's address.";
  return null;
}

/** Registration rows to send: the filled-in ones; an error for a half-filled or wrong one. */
export function cleanRegistrations(
  rows: readonly RegistrationDraft[],
  sellerType: SellerType,
  farmType: FarmType | null,
): { registrations: RegistrationPayload[]; error: string | null } {
  const allowed = applicableRegistrations(sellerType, farmType);
  const out: RegistrationPayload[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const number = row.number.trim();
    if (!number) continue;
    if (!allowed.includes(row.kind)) return { registrations: [], error: "One registration does not apply to this type of farm." };
    if (number.length > 60) return { registrations: [], error: "A registration number can be at most 60 characters." };
    if (row.issued_on && row.expires_on && row.expires_on < row.issued_on)
      return { registrations: [], error: "The expiry date cannot be before the issue date." };
    const key = `${row.kind}:${number.toLowerCase()}`;
    if (seen.has(key)) return { registrations: [], error: "The same registration number is listed twice." };
    seen.add(key);
    out.push({
      kind: row.kind,
      number,
      issuing_authority: row.issuing_authority.trim() || null,
      issued_on: row.issued_on || null,
      expires_on: row.expires_on || null,
    });
  }
  return { registrations: out, error: null };
}

export interface RegistrationPayload {
  kind: RegistrationKind;
  number: string;
  issuing_authority: string | null;
  issued_on: string | null;
  expires_on: string | null;
}

export interface FarmPayload {
  farm_name: string;
  farm_type: FarmType;
  farm_type_other: string | null;
  farm_address: string;
  representative_title: string | null;
}

export interface SellerPayload {
  seller_type: SellerType;
  farm: FarmPayload | null;
  registrations: RegistrationPayload[];
  farming_notes: string | null;
}

export function farmPayload(farm: FarmDraft): FarmPayload {
  return {
    farm_name: farm.farm_name.trim(),
    farm_type: farm.farm_type!,
    farm_type_other: farm.farm_type === "other" ? farm.farm_type_other.trim() || null : null,
    farm_address: farm.farm_address.trim(),
    representative_title: farm.representative_title.trim() || null,
  };
}

/** Is a registration expired (date only, local)? */
export function isExpired(expiresOn: string | null | undefined, today = new Date()): boolean {
  if (!expiresOn) return false;
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return expiresOn < iso;
}

// ---------------------------------------------------------------------------
// documents chosen before the account exists (registered farm sign-up, step 4)
// ---------------------------------------------------------------------------
// The deployed API runs on Vercel, which refuses any request over 4.5 MB before Biponi sees it
// (the browser then reports a bare network error). So a PDF may be at most 4 MB, and a photo
// is made smaller on the device before it is sent (lib/verification-api.ts: at most 1600 px,
// usually well under 1 MB), which lets people pick a large phone photo.
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const MAX_DOCUMENT_PHOTO_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENTS = 12;
const DOCUMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Why a chosen file cannot be sent, or null. */
export function documentFileError(file: { type: string; size: number; name: string }): string | null {
  const byName = /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
  if (!DOCUMENT_TYPES.includes(file.type) && !byName) return "Upload a photo (JPG, PNG or WebP) or a PDF.";
  if (file.size <= 0) return "The file is empty.";
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (pdf && file.size > MAX_DOCUMENT_BYTES) return "A PDF can be at most 4 MB. Send a photo of each page instead.";
  if (!pdf && file.size > MAX_DOCUMENT_PHOTO_BYTES) return "This photo is too large. Choose one under 25 MB.";
  return null;
}

/** The steps of the registered farm sign-up. */
export const FARM_STEPS = ["Account type", "Farm information", "Registration details", "Documents", "Review and submit"] as const;

// ---------------------------------------------------------------------------
// Verification Management (district agents and admins): the queue's tabs
// ---------------------------------------------------------------------------
export interface QueueTab {
  id: string;
  label: string;
  status: VerificationStatus | null;
  seller_type: SellerType | null;
}

export const QUEUE_TABS: readonly QueueTab[] = [
  { id: "pending_individual", label: "Pending farmers", status: "pending", seller_type: "individual" },
  { id: "pending_farm", label: "Pending farms", status: "pending", seller_type: "farm" },
  { id: "under_review", label: "Under review", status: "under_review", seller_type: null },
  { id: "info_required", label: "Information requested", status: "info_required", seller_type: null },
  { id: "verified_individual", label: "Verified farmers", status: "verified", seller_type: "individual" },
  { id: "verified_farm", label: "Verified farms", status: "verified", seller_type: "farm" },
  { id: "rejected", label: "Rejected", status: "rejected", seller_type: null },
  { id: "suspended", label: "Suspended", status: "suspended", seller_type: null },
  { id: "all", label: "All applications", status: null, seller_type: null },
];

/** The tab named in the URL, or the first (pending farmers). */
export function queueTab(id: string | null | undefined): QueueTab {
  return QUEUE_TABS.find((tab) => tab.id === id) ?? QUEUE_TABS[0];
}

/** What a decision needs: a message the applicant reads, and (admins approving or rejecting:
 *  an override recorded in the audit log) a reason. Same rules as the server. */
export function decisionNeeds(action: DecisionAction, scope: "agent" | "admin"): { message: boolean; reason: boolean } {
  return {
    message: NEEDS_MESSAGE.includes(action),
    reason: scope === "admin" && (action === "approve" || action === "reject"),
  };
}

/** "320 KB", "2.4 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Where Verification Management lives for each reviewer. */
export const verificationBase = (scope: "agent" | "admin") =>
  scope === "agent" ? "/agent/verifications" : "/admin/verifications";
