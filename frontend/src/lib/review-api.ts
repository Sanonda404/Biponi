// Milestone 7 reviews API: one function per endpoint. The backend decides who may review
// whom, what counts and who is a moderator; the browser never sends a user id, a rating
// average or a badge. Photos go through the Biponi backend (never straight to storage).

import { ApiError, apiBaseUrl, apiErrorFrom, apiRequest, currentIdToken } from "./api";
import type { UploadDeps, XhrLike } from "./listing-photos";
import type {
  CreateReviewBody,
  ModeratorReview,
  OrderReviews,
  ReportPage,
  ReportReason,
  ReportReceipt,
  ReportStatus,
  ReportSummary,
  Reputation,
  ReputationSubject,
  Review,
  ReviewContentBody,
  ReviewListQuery,
  ReviewPage,
} from "./review-types";

const id = encodeURIComponent;

export function queryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "" || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** Query parameters naming the person (never a user id). */
export function subjectParams(subject: ReputationSubject): Record<string, string> {
  switch (subject.kind) {
    case "me":
      return {};
    case "listing":
      return { listing_id: subject.listing_id };
    case "order":
      return subject.job_id
        ? { order_id: subject.order_id, role: subject.role, job_id: subject.job_id }
        : { order_id: subject.order_id, role: subject.role };
    case "job":
      return { job_id: subject.job_id };
    case "transport_offer":
      return { transport_offer_id: subject.transport_offer_id };
  }
}

/** A stable key for caching and effects. */
export function subjectKey(subject: ReputationSubject): string {
  return `${subject.kind}:${Object.values(subjectParams(subject)).join(":")}`;
}

const post = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  apiRequest<T>(path, { method: "POST", ...(body === undefined ? {} : { body }), signal });

export const reviewApi = {
  orderReviews: (orderId: string, signal?: AbortSignal) =>
    apiRequest<OrderReviews>(`/api/orders/${id(orderId)}/reviews`, { signal }),
  create: (body: CreateReviewBody) => post<Review>("/api/reviews", body),
  get: (reviewId: string, signal?: AbortSignal) => apiRequest<Review>(`/api/reviews/${id(reviewId)}`, { signal }),
  mine: (page = 1, pageSize = 10, signal?: AbortSignal) =>
    apiRequest<ReviewPage>(`/api/reviews/mine${queryString({ page, page_size: pageSize })}`, { signal }),
  edit: (reviewId: string, body: ReviewContentBody) =>
    apiRequest<Review>(`/api/reviews/${id(reviewId)}`, { method: "PUT", body }),
  respond: (reviewId: string, text: string) => post<Review>(`/api/reviews/${id(reviewId)}/response`, { text }),
  report: (reviewId: string, reason: ReportReason, details: string | null) =>
    post<ReportReceipt>(`/api/reviews/${id(reviewId)}/reports`, { reason, details }),
  removePhoto: (reviewId: string, mediaId: string) =>
    apiRequest<Review>(`/api/reviews/${id(reviewId)}/photos/${id(mediaId)}`, { method: "DELETE" }),

  reputation: (subject: ReputationSubject, signal?: AbortSignal) =>
    apiRequest<Reputation>(`/api/reputation${queryString(subjectParams(subject))}`, { signal }),
  reviews: (subject: ReputationSubject, query: ReviewListQuery = {}, signal?: AbortSignal) =>
    apiRequest<ReviewPage>(
      `/api/reputation/reviews${queryString({
        ...subjectParams(subject),
        stars: query.stars ?? null,
        with_photos: query.with_photos ?? false,
        reviewer_role: query.reviewer_role ?? null,
        sort: query.sort && query.sort !== "newest" ? query.sort : null,
        page: query.page && query.page > 1 ? query.page : null,
        page_size: query.page_size ?? null,
      })}`,
      { signal },
    ),

  // moderators (the backend refuses everyone else)
  reportSummary: (signal?: AbortSignal) => apiRequest<ReportSummary>("/api/admin/review-reports/summary", { signal }),
  reports: (status: ReportStatus | "all", page = 1, signal?: AbortSignal) =>
    apiRequest<ReportPage>(`/api/admin/review-reports${queryString({ status, page })}`, { signal }),
  moderatorReview: (reviewId: string, signal?: AbortSignal) =>
    apiRequest<ModeratorReview>(`/api/admin/reviews/${id(reviewId)}`, { signal }),
  hide: (reviewId: string, reason: string) =>
    post<ModeratorReview>(`/api/admin/reviews/${id(reviewId)}/hide`, { reason }),
  restore: (reviewId: string, reason: string | null) =>
    post<ModeratorReview>(`/api/admin/reviews/${id(reviewId)}/restore`, reason ? { reason } : undefined),
  dismiss: (reportId: string) => post<unknown>(`/api/admin/review-reports/${id(reportId)}/dismiss`),
};

export type ReviewApi = typeof reviewApi;

export const REVIEW_PHOTO_MESSAGES = {
  type: "Use a JPEG, PNG or WebP photo.",
  size: "Each photo can be at most 5 MB.",
  full: "A review can have at most 3 photos. Remove one first.",
  prepare: "This photo could not be read. Try another one.",
  network: "The upload stopped. Check your connection and try again.",
  aborted: "Upload cancelled.",
} as const;

export interface ReviewUploadOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * One review photo (multipart field "file") with upload progress. Resolves with the review
 * as the server now has it; rejects with ApiError, or an AbortError DOMException.
 */
export async function uploadReviewPhoto(
  reviewId: string,
  file: Blob,
  fileName: string,
  options: ReviewUploadOptions = {},
  deps: UploadDeps = {},
): Promise<Review> {
  const origin = deps.origin === undefined ? apiBaseUrl() : deps.origin;
  if (!origin) throw new ApiError("The Biponi server address is not configured.", 0, "not_configured");
  if (options.signal?.aborted) throw new DOMException(REVIEW_PHOTO_MESSAGES.aborted, "AbortError");
  const token = await (deps.token ?? currentIdToken)();
  const makeXhr = deps.makeXhr ?? (() => new XMLHttpRequest() as unknown as XhrLike);
  const form = new FormData();
  form.append("file", file, fileName);

  return new Promise<Review>((resolve, reject) => {
    const xhr = makeXhr();
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => options.signal?.removeEventListener("abort", onAbort);
    xhr.open("POST", `${origin}/api/reviews/${id(reviewId)}/photos`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) options.onProgress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      done();
      let payload: unknown = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      if (xhr.status === 200 || xhr.status === 201) {
        options.onProgress?.(1);
        resolve(payload as Review);
      } else reject(apiErrorFrom(xhr.status, payload));
    };
    xhr.onerror = () => {
      done();
      reject(new ApiError(REVIEW_PHOTO_MESSAGES.network, 0, "network"));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException(REVIEW_PHOTO_MESSAGES.aborted, "AbortError"));
    };
    xhr.send(form);
  });
}
