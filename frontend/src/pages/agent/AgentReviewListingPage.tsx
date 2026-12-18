// /agent/listings — new crop posts from the agent's district waiting for review. Each card shows
// the cover photo and essentials; "View details" opens every field, photo and video before the
// decision. The backend only returns the agent's own district and authorises each decision.
import { useState } from "react";
import { BadgeCheck, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import {
  ListingReviewPanel,
  PendingListingReviewCard,
  type DecideHandler,
} from "../../components/listing-review/ListingReview";
import { Button } from "../../components/ui/button";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";
import { matchesPostSearch } from "../../lib/listing-review-format";

export function AgentReviewListingsPage() {
  const { t } = useLanguage();
  const queue = useLiveResource("agent-listing-review", () => districtAgentApi.listPendingListings(), {
    pollMs: 60_000,
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const decide: DecideHandler = async (item, status, reason) => {
    if (busyId) return;
    if (status === "rejected" && !reason.trim()) return;
    setBusyId(item.listing_id);
    try {
      await districtAgentApi.reviewListing(item.listing_id, {
        status,
        reject_reason: status === "rejected" ? reason.trim() : null,
      });
      toast.success(t(status === "active" ? "Approved: buyers can see it now." : "Rejected: the farmer sees your reason."));
      const rows = queue.state.status === "success" ? queue.state.data : [];
      queue.setData(rows.filter((row) => row.listing_id !== item.listing_id));
      if (openId === item.listing_id) setOpenId(null);
    } catch (error) {
      // 409: an admin decided it first; the list is refreshed.
      toast.error(t(error instanceof ApiError ? error.message : "Could not save the decision. Please try again."));
      if (error instanceof ApiError && error.status === 409) queue.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const all = queue.state.status === "success" ? queue.state.data : [];
  const shown = all.filter((item) => matchesPostSearch(item, search));

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={t("Review Listings")}
        description={t("New product posts from your district wait here. Buyers see them only after you approve them.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={queue.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      {all.length > 3 && (
        <label className="block max-w-sm">
          <span className="sr-only">{t("Search by product, farmer or place")}</span>
          <input
            type="search"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search by product, farmer or place")}
            className="h-10 w-full rounded-lg border bg-card px-3 text-sm pointer-coarse:h-11"
          />
        </label>
      )}

      {queue.state.status === "loading" ? (
        <SkeletonRows rows={3} />
      ) : queue.state.status === "error" ? (
        <ErrorState message={queue.state.error.message} onRetry={queue.reload} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<BadgeCheck />}
          title={all.length ? "No posts match your search" : "Nothing is waiting for review"}
          body={all.length ? undefined : "New product posts from your district appear here."}
        />
      ) : (
        <div className="space-y-4">
          {shown.map((item) => (
            <PendingListingReviewCard
              key={item.listing_id}
              item={item}
              busy={busyId === item.listing_id}
              onDecide={(row, status, reason) => void decide(row, status, reason)}
              onOpen={(row) => setOpenId(row.listing_id)}
            />
          ))}
        </div>
      )}

      <ListingReviewPanel
        item={all.find((row) => row.listing_id === openId) ?? null}
        open={openId !== null}
        onClose={() => setOpenId(null)}
        busy={busyId === openId}
        onDecide={(row, status, reason) => void decide(row, status, reason)}
      />
    </div>
  );
}
