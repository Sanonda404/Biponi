// Listing review by administrators (migration 011): every district's queue, for districts
// without an agent. The backend allows admins only and applies the same rules as an agent's
// review (only a listing still waiting can be decided; a rejection needs a reason).
import { apiRequest } from "./api";
import type { ListingReviewPayload, ListingReviewResult, PendingListingItem } from "../types/districtAgent";

const ADMIN = "/api/district-agents/admin/listings";

export const listingReviewAdminApi = {
  pending: (districtId: number | null, signal?: AbortSignal) =>
    apiRequest<PendingListingItem[]>(`${ADMIN}/pending${districtId ? `?district_id=${districtId}` : ""}`, { signal }),
  review: (listingId: string, body: ListingReviewPayload) =>
    apiRequest<ListingReviewResult>(`${ADMIN}/${encodeURIComponent(listingId)}/review`, { method: "POST", body }),
};

/** Only the posts that no agent will see (no active agent in the farmer's district, or no district). */
export function uncovered(items: readonly PendingListingItem[]): PendingListingItem[] {
  return items.filter((item) => !item.district_has_active_agent);
}
