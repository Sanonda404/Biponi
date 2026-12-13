// Ratings, reviews and community trust (Milestone 7). Mirrors backend/src/schemas/review.py:
// change only together with the backend. Responses never carry user ids, phones or
// Firebase UIDs; people are named through records the caller may already see.

export type ReviewRole = "farmer" | "buyer" | "driver";

export type ReviewCategory =
  | "crop_quality"
  | "product_freshness"
  | "quantity_accuracy"
  | "packaging"
  | "communication"
  | "payment_reliability"
  | "order_coordination"
  | "professionalism"
  | "punctuality"
  | "product_handling"
  | "delivery_reliability";

export type ReportReason = "fake" | "abusive" | "spam" | "irrelevant" | "misleading_photographs" | "other";
export type ReportStatus = "open" | "dismissed" | "actioned";
export type BadgeType = "trusted_farmer" | "trusted_buyer" | "reliable_driver";
export type ReviewSort = "newest" | "highest" | "lowest";
export type ModerationAction = "hide" | "restore";

/** Limits enforced by the backend (and the database). */
export const REVIEW_LIMITS = {
  title: 80,
  comment: 2000,
  response: 1000,
  reportDetails: 1000,
  hideReason: 500,
  photos: 3,
  photoBytes: 5 * 1024 * 1024,
  editHours: 24,
} as const;

export interface Reviewer {
  full_name: string;
  role: ReviewRole | null;
  /** Identity verification by staff, never community reputation. */
  is_verified: boolean;
}

export interface CategoryScore {
  category: ReviewCategory;
  score: number;
}

export interface ReviewPhoto {
  media_id: string;
  url: string;
  position: number;
  content_type: string;
  byte_size: number;
}

export interface ReviewResponse {
  text: string;
  responded_at: string;
}

export interface ReviewPermissions {
  can_edit: boolean;
  can_add_photos: boolean;
  can_respond: boolean;
  can_report: boolean;
  edit_deadline: string | null;
}

export interface Review {
  review_id: string;
  score: number;
  title: string | null;
  comment: string | null;
  categories: CategoryScore[];
  photos: ReviewPhoto[];
  reviewer: Reviewer;
  reviewee: Reviewer;
  verified_transaction: boolean;
  created_at: string;
  edited_at: string | null;
  response: ReviewResponse | null;
  order_id: string | null;
  job_id: string | null;
  status: "published" | "hidden" | null;
  is_mine: boolean;
  is_about_me: boolean;
  permissions: ReviewPermissions;
}

export interface ModerationEvent {
  action: ModerationAction;
  reason: string | null;
  moderator: string;
  created_at: string;
}

export interface ModerationInfo {
  hidden_at: string | null;
  hidden_reason: string | null;
  hidden_by: string | null;
  history: ModerationEvent[];
}

export interface ModeratorReview extends Review {
  moderation: ModerationInfo;
}

export type ParticipantState = "can_review" | "reviewed" | "not_yet" | "closed";

export interface Participant {
  role: ReviewRole;
  full_name: string;
  is_verified: boolean;
  avg_rating: string | null;
  job_id: string | null;
  state: ParticipantState;
  reason: string | null;
  my_review_id: string | null;
}

export interface OrderReviews {
  order_id: string;
  order_status: string;
  my_role: ReviewRole;
  reviewable: boolean;
  reason: string | null;
  participants: Participant[];
  reviews_written: number;
  reviews_possible: number;
  categories: Partial<Record<ReviewRole, ReviewCategory[]>>;
}

export interface Badge {
  badge_type: BadgeType;
  earned_at: string;
  review_count: number;
  average_rating: string;
  counterparty_count: number;
  explanation: string;
}

export interface Reputation {
  full_name: string;
  role: ReviewRole | null;
  is_verified: boolean;
  member_since: string | null;
  average_rating: string | null;
  review_count: number;
  /** Stars ("1".."5") to number of reviews. */
  distribution: Record<string, number>;
  category_averages: Partial<Record<ReviewCategory, string>>;
  photo_review_count: number;
  completed_transactions: number;
  badges: Badge[];
  is_me: boolean;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export type ReviewPage = Paged<Review>;

export interface Report {
  report_id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  created_at: string;
  resolved_at: string | null;
  reporter: Reviewer;
  review: ModeratorReview;
}

export type ReportPage = Paged<Report>;

export interface ReportSummary {
  total: number;
  open: number;
  actioned: number;
  dismissed: number;
  hidden_reviews: number;
}

export interface ReportReceipt {
  report_id: string;
  status: ReportStatus;
  created_at: string;
}

/** Whose reputation: always through a record the caller can see, never a user id. */
export type ReputationSubject =
  | { kind: "me" }
  | { kind: "listing"; listing_id: string }
  | { kind: "order"; order_id: string; role: ReviewRole; job_id?: string | null }
  | { kind: "job"; job_id: string }
  | { kind: "transport_offer"; transport_offer_id: string };

export interface ReviewContentBody {
  score: number;
  title: string | null;
  comment: string | null;
  categories: Partial<Record<ReviewCategory, number>>;
}

export interface CreateReviewBody extends ReviewContentBody {
  order_id: string;
  ratee_role: ReviewRole;
  job_id?: string | null;
}

export interface ReviewListQuery {
  stars?: number | null;
  with_photos?: boolean;
  reviewer_role?: ReviewRole | null;
  sort?: ReviewSort;
  page?: number;
  page_size?: number;
}
