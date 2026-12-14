// Pure rules behind the review screens (tested without a browser). Every message returned
// here is an English translation key (see translations-reviews.json).

import type {
  BadgeType,
  OrderReviews,
  Participant,
  ReportReason,
  Reputation,
  Review,
  ReviewCategory,
  ReviewContentBody,
  ReviewRole,
  ReviewSort,
} from "./review-types";
import { REVIEW_LIMITS } from "./review-types";
import { formatDateTime } from "./trade-format";

// ---------------------------------------------------------------------------
// labels
// ---------------------------------------------------------------------------
export const CATEGORY_LABELS: Record<ReviewCategory, string> = {
  crop_quality: "Crop quality",
  product_freshness: "Product freshness",
  quantity_accuracy: "Quantity accuracy",
  packaging: "Packaging",
  communication: "Communication",
  payment_reliability: "Payment reliability",
  order_coordination: "Order coordination",
  professionalism: "Professionalism",
  punctuality: "Punctuality",
  product_handling: "Product handling",
  delivery_reliability: "Delivery reliability",
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category as ReviewCategory] ?? category;
}

export const ROLE_LABELS: Record<ReviewRole, string> = { farmer: "Farmer", buyer: "Buyer", driver: "Driver" };

export function reviewRoleLabel(role: string | null | undefined): string {
  return role ? (ROLE_LABELS[role as ReviewRole] ?? role) : "";
}

export const REPORT_REASONS: readonly { value: ReportReason; label: string; hint: string }[] = [
  { value: "fake", label: "Fake or not a real transaction", hint: "The review does not describe a real experience." },
  { value: "abusive", label: "Abusive or offensive", hint: "Insults, threats or hateful language." },
  { value: "spam", label: "Spam or advertising", hint: "Promotions, links or repeated text." },
  { value: "irrelevant", label: "Not about this transaction", hint: "The review talks about something else." },
  {
    value: "misleading_photographs",
    label: "Misleading photographs",
    hint: "The photos are not from this transaction or misrepresent it.",
  },
  { value: "other", label: "Something else", hint: "Tell the moderators what is wrong." },
];

export function reportReasonLabel(reason: string): string {
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason;
}

export const BADGE_INFO: Record<BadgeType, { label: string; role: ReviewRole }> = {
  trusted_farmer: { label: "Trusted Farmer", role: "farmer" },
  trusted_buyer: { label: "Trusted Buyer", role: "buyer" },
  reliable_driver: { label: "Reliable Driver", role: "driver" },
};

/** The explanation shown with every community badge (same text as the backend). */
export const BADGE_EXPLANATION =
  "This badge is earned through successful transactions and positive reviews from other Biponi users. " +
  "It represents community trust, not identity or document verification.";

export function badgeLabel(type: string): string {
  return BADGE_INFO[type as BadgeType]?.label ?? type;
}

export function isBadgeType(value: string): value is BadgeType {
  return value in BADGE_INFO;
}

export const SORT_OPTIONS: readonly { value: ReviewSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "highest", label: "Highest rated" },
  { value: "lowest", label: "Lowest rated" },
];

// ---------------------------------------------------------------------------
// numbers
// ---------------------------------------------------------------------------
/** "4.8" from "4.80"; null when there is no average yet. */
export function formatAverage(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(1) : null;
}

/** "1 review", "12 reviews" (an English translation key with the number inside). */
export function reviewCountLabel(count: number): string {
  return count === 1 ? "1 review" : `${count} reviews`;
}

export interface DistributionRow {
  stars: number;
  count: number;
  percent: number;
}

/** 5 to 1 stars with their share of all counted reviews (whole percent). */
export function distributionRows(reputation: Pick<Reputation, "distribution" | "review_count">): DistributionRow[] {
  const total = reputation.review_count;
  return [5, 4, 3, 2, 1].map((stars) => {
    const count = Number(reputation.distribution[String(stars)] ?? 0);
    return { stars, count, percent: total > 0 ? Math.round((count / total) * 100) : 0 };
  });
}

/** Share of counted reviews with photos (whole percent). */
export function photoShare(reputation: Pick<Reputation, "photo_review_count" | "review_count">): number {
  if (reputation.review_count <= 0) return 0;
  return Math.round((reputation.photo_review_count / reputation.review_count) * 100);
}

/** Star fill per position for a display value (e.g. 4.5 -> full x4, half x1). */
export function starFill(value: number): ("full" | "half" | "empty")[] {
  return [1, 2, 3, 4, 5].map((position) => {
    if (value >= position - 0.25) return "full";
    if (value >= position - 0.75) return "half";
    return "empty";
  });
}

// ---------------------------------------------------------------------------
// the review form
// ---------------------------------------------------------------------------
export interface ReviewDraft {
  /** 0 until the person chooses. */
  score: number;
  title: string;
  comment: string;
  categories: Partial<Record<ReviewCategory, number>>;
}

export const EMPTY_DRAFT: ReviewDraft = { score: 0, title: "", comment: "", categories: {} };

export function draftFromReview(review: Review): ReviewDraft {
  const categories: Partial<Record<ReviewCategory, number>> = {};
  for (const c of review.categories) categories[c.category] = c.score;
  return { score: review.score, title: review.title ?? "", comment: review.comment ?? "", categories };
}

export type DraftErrors = Partial<Record<"score" | "title" | "comment" | "categories", string>>;

/** Same rules as the backend: stars required, lengths after trimming, categories that fit. */
export function validateDraft(draft: ReviewDraft, allowed: readonly ReviewCategory[]): DraftErrors {
  const errors: DraftErrors = {};
  if (!Number.isInteger(draft.score) || draft.score < 1 || draft.score > 5) errors.score = "Choose 1 to 5 stars.";
  if (draft.title.trim().length > REVIEW_LIMITS.title) errors.title = "The title can be at most 80 characters.";
  if (draft.comment.trim().length > REVIEW_LIMITS.comment) errors.comment = "The review can be at most 2000 characters.";
  for (const [category, score] of Object.entries(draft.categories)) {
    if (!allowed.includes(category as ReviewCategory)) {
      errors.categories = "This rating category does not apply to this review.";
    } else if (!Number.isInteger(score) || (score as number) < 1 || (score as number) > 5) {
      errors.categories = "Each category is rated with 1 to 5 stars.";
    }
  }
  return errors;
}

export const hasErrors = (errors: DraftErrors) => Object.keys(errors).length > 0;

/** What is sent: trimmed text, blank text as null, only categories that were rated. */
export function draftBody(draft: ReviewDraft, allowed: readonly ReviewCategory[]): ReviewContentBody {
  const categories: Partial<Record<ReviewCategory, number>> = {};
  for (const category of allowed) {
    const score = draft.categories[category];
    if (score) categories[category] = score;
  }
  return {
    score: draft.score,
    title: draft.title.trim() || null,
    comment: draft.comment.trim() || null,
    categories,
  };
}

/** Rate a category; 0 clears it (categories are optional). */
export function setCategory(draft: ReviewDraft, category: ReviewCategory, score: number): ReviewDraft {
  const categories = { ...draft.categories };
  if (score >= 1 && score <= 5) categories[category] = score;
  else delete categories[category];
  return { ...draft, categories };
}

export interface Counter {
  used: number;
  max: number;
  over: boolean;
  /** Within 10% of the limit. */
  near: boolean;
  label: string;
}

export function counter(text: string, max: number): Counter {
  const used = text.trim().length;
  return { used, max, over: used > max, near: used >= max * 0.9, label: `${used}/${max}` };
}

// ---------------------------------------------------------------------------
// photos
// ---------------------------------------------------------------------------
export const REVIEW_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

export interface PhotoPick<F extends FileLike> {
  accepted: F[];
  errors: string[];
}

/** Which chosen files may be uploaded: JPEG, PNG or WebP, at most 5 MB, 3 per review. */
export function pickPhotos<F extends FileLike>(files: readonly F[], alreadyUsed: number): PhotoPick<F> {
  const accepted: F[] = [];
  const errors = new Set<string>();
  let free = Math.max(0, REVIEW_LIMITS.photos - alreadyUsed);
  for (const file of files) {
    if (!(REVIEW_PHOTO_TYPES as readonly string[]).includes(file.type)) errors.add("Use a JPEG, PNG or WebP photo.");
    else if (file.size > REVIEW_LIMITS.photoBytes) errors.add("Each photo can be at most 5 MB.");
    else if (free <= 0) errors.add("A review can have at most 3 photos. Remove one first.");
    else {
      accepted.push(file);
      free -= 1;
    }
  }
  return { accepted, errors: [...errors] };
}

export type PhotoStatus = "waiting" | "uploading" | "done" | "failed";

export interface PendingPhoto {
  key: string;
  name: string;
  size: number;
  status: PhotoStatus;
  progress: number;
  error: string | null;
}

export type PhotoAction =
  | { type: "add"; photos: PendingPhoto[] }
  | { type: "remove"; key: string }
  | { type: "progress"; key: string; progress: number }
  | { type: "start"; key: string }
  | { type: "done"; key: string }
  | { type: "failed"; key: string; error: string }
  | { type: "clear" };

/** Photos chosen in the form, before and while they are uploaded. */
export function photoReducer(state: PendingPhoto[], action: PhotoAction): PendingPhoto[] {
  switch (action.type) {
    case "add":
      return [...state, ...action.photos];
    case "remove":
      return state.filter((p) => p.key !== action.key);
    case "start":
      return state.map((p) => (p.key === action.key ? { ...p, status: "uploading", progress: 0, error: null } : p));
    case "progress":
      return state.map((p) =>
        p.key === action.key ? { ...p, progress: Math.max(p.progress, Math.min(1, action.progress)) } : p,
      );
    case "done":
      return state.map((p) => (p.key === action.key ? { ...p, status: "done", progress: 1 } : p));
    case "failed":
      return state.map((p) => (p.key === action.key ? { ...p, status: "failed", error: action.error } : p));
    case "clear":
      return [];
  }
}

/** Overall upload progress (0..1) across the photos being sent. */
export function overallProgress(photos: readonly PendingPhoto[]): number {
  const sending = photos.filter((p) => p.status !== "failed");
  if (sending.length === 0) return 0;
  return sending.reduce((sum, p) => sum + (p.status === "done" ? 1 : p.progress), 0) / sending.length;
}

// ---------------------------------------------------------------------------
// duplicate submissions
// ---------------------------------------------------------------------------
/**
 * Lets one submission run at a time: a second click while the first is in flight returns
 * null instead of sending again (the backend also refuses duplicates).
 */
export function createSubmitGuard() {
  let running = false;
  return {
    get busy() {
      return running;
    },
    async run<T>(task: () => Promise<T>): Promise<T | null> {
      if (running) return null;
      running = true;
      try {
        return await task();
      } finally {
        running = false;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// eligibility, editing and responses
// ---------------------------------------------------------------------------
export interface ParticipantInfo {
  label: string;
  tone: "action" | "done" | "wait" | "closed";
  /** Plain-words reason (translation key). */
  detail: string | null;
}

export function participantInfo(participant: Participant): ParticipantInfo {
  switch (participant.state) {
    case "can_review":
      return { label: "Ready to review", tone: "action", detail: null };
    case "reviewed":
      return { label: "You reviewed", tone: "done", detail: null };
    case "not_yet":
      return { label: "Not yet", tone: "wait", detail: participant.reason ?? "You can review once the order is delivered." };
    case "closed":
      return { label: "Reviews closed", tone: "closed", detail: participant.reason };
  }
}

/** "Edits close in 5 hours" while the reviewer may still change the review. */
export function editWindowLabel(deadline: string | null, now: Date = new Date()): string | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return hours === 1 ? "You can edit this review for 1 more hour." : `You can edit this review for ${hours} more hours.`;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return minutes === 1 ? "You can edit this review for 1 more minute." : `You can edit this review for ${minutes} more minutes.`;
}

/** Why the reviewer can no longer change their review (null when they can). */
export function lockedReason(review: Review): string | null {
  if (!review.is_mine || review.permissions.can_edit) return null;
  if (review.status === "hidden") return "This review has been hidden by a moderator.";
  if (review.response) return "This review has a response and can no longer be changed.";
  return "A review can be changed only within 24 hours of writing it.";
}

/** Summary line for an order: "1/2 reviews written". */
export function progressLabel(status: Pick<OrderReviews, "reviews_written" | "reviews_possible">): string {
  return `${status.reviews_written}/${status.reviews_possible} reviews written`;
}

// ---------------------------------------------------------------------------
// links
// ---------------------------------------------------------------------------
export const reviewPath = (reviewId: string) => `/reviews/${encodeURIComponent(reviewId)}`;
export const REPUTATION_PATH = "/reputation";
export const ADMIN_REVIEWS_PATH = "/admin/reviews";

/** Where a review or badge notification leads; null for other notifications. */
export function reviewNotificationTarget(note: { ref_type: string | null; ref_id: string | null }): string | null {
  if (note.ref_type === "review" && note.ref_id) return reviewPath(note.ref_id);
  if (note.ref_type === "community_badge") return REPUTATION_PATH;
  return null;
}

// ---------------------------------------------------------------------------
// categories per relationship (the backend checks the same table)
// ---------------------------------------------------------------------------
const PAIR_CATEGORIES: Record<string, readonly ReviewCategory[]> = {
  "buyer>farmer": ["crop_quality", "product_freshness", "quantity_accuracy", "packaging", "communication"],
  "driver>farmer": ["packaging", "communication", "professionalism"],
  "farmer>buyer": ["payment_reliability", "communication", "order_coordination", "professionalism"],
  "driver>buyer": ["communication", "order_coordination", "professionalism"],
  "buyer>driver": ["punctuality", "product_handling", "communication", "delivery_reliability"],
  "farmer>driver": ["punctuality", "product_handling", "communication", "delivery_reliability"],
};

/** Which categories a reviewer in one role rates when reviewing another role. */
export function categoriesFor(raterRole: string | null | undefined, rateeRole: string | null | undefined): ReviewCategory[] {
  return [...(PAIR_CATEGORIES[`${raterRole}>${rateeRole}`] ?? [])];
}

/** "14 Dec 2026" in Bangladesh time. */
export function reviewDate(value: string | null | undefined): string {
  return formatDateTime(value).split(",")[0] ?? "";
}

// ---------------------------------------------------------------------------
// moderation (the backend checks every action again; admins only)
// ---------------------------------------------------------------------------
export const REPORT_STATUS_OPTIONS = [
  { value: "open" as const, label: "Pending" },
  { value: "actioned" as const, label: "Actioned" },
  { value: "dismissed" as const, label: "Dismissed" },
  { value: "all" as const, label: "All reports" },
];

export function reportStatusLabel(status: string): string {
  return status === "open" ? "Pending" : status === "actioned" ? "Actioned" : status === "dismissed" ? "Dismissed" : status;
}

/** What a moderator can do with one report and its review now. */
export function moderationActions(report: { status: string; review: { status: string | null } }) {
  const hidden = report.review.status === "hidden";
  return { canHide: !hidden, canRestore: hidden, canDismiss: report.status === "open" };
}

export function moderationActionLabel(action: string): string {
  return action === "hide" ? "Hidden" : action === "restore" ? "Restored" : action;
}

/** A hide reason is required (1 to 500 characters after trimming). */
export function hideReasonError(reason: string): string | null {
  const text = reason.trim();
  if (!text) return "Give a reason for hiding this review.";
  if (text.length > REVIEW_LIMITS.hideReason) return "The reason can be at most 500 characters.";
  return null;
}

/** Which reviewer roles review a person in this role (for the reviewer filter). */
export function reviewerRolesFor(role: string | null | undefined): ReviewRole[] {
  if (role === "farmer") return ["buyer", "driver"];
  if (role === "buyer") return ["farmer", "driver"];
  if (role === "driver") return ["buyer", "farmer"];
  return [];
}
