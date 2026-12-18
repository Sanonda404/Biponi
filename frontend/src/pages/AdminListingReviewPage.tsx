// /admin/listings — new crop posts waiting for review, from every district (migration 011).
// District agents review their own district; administrators cover districts without an agent
// (or whose agent is away). Buyers never see a post before it is approved. The page is behind
// AdminAccess and every request is authorised again by the backend.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BadgeCheck, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { PageHeader } from "../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { SegmentedControl } from "../components/kit/SegmentedControl";
import { TabPanel, UnderlineTabs } from "../components/kit/UnderlineTabs";
import { AdminListingsTab } from "../components/admin/AdminListingsTab";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { listingReviewAdminApi, uncovered } from "../lib/listing-review-api";
import type { PendingListingItem } from "../types/districtAgent";
import { ListingReviewPanel, PendingListingReviewCard } from "../components/listing-review/ListingReview";

// The card is shared with the district agents' review page; existing imports of it keep working.
export { PendingListingReviewCard };

type Scope = "all" | "uncovered";
type Tab = "pending_review" | "active" | "rejected" | "other";
const TABS: readonly Tab[] = ["pending_review", "active", "rejected", "other"];

export function AdminListingReviewPage() {
  const { t } = useLanguage();
  const [scope, setScope] = useState<Scope>("uncovered");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const queue = useLiveResource("admin-listing-review", (signal) => listingReviewAdminApi.pending(null, signal), {
    pollMs: 60_000,
  });

  async function decide(item: PendingListingItem, status: "active" | "rejected", reason: string) {
    if (busyId) return;
    if (status === "rejected" && !reason.trim()) return;
    setBusyId(item.listing_id);
    try {
      await listingReviewAdminApi.review(item.listing_id, {
        status,
        reject_reason: status === "rejected" ? reason.trim() : null,
      });
      toast.success(t(status === "active" ? "Approved: buyers can see it now." : "Rejected: the farmer sees your reason."));
      const rows = queue.state.status === "success" ? queue.state.data : [];
      queue.setData(rows.filter((row) => row.listing_id !== item.listing_id));
      if (openId === item.listing_id) setOpenId(null);
    } catch (error) {
      // 409: someone else (the district's agent) decided it first; the list is refreshed.
      toast.error(t(error instanceof ApiError ? error.message : "Could not save the decision. Please try again."));
      if (error instanceof ApiError && error.status === 409) queue.refresh();
    } finally {
      setBusyId(null);
    }
  }

  const all = queue.state.status === "success" ? queue.state.data : [];
  const shown = scope === "uncovered" ? uncovered(all) : all;
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "pending_review";
  const setTab = (next: Tab) => {
    const p = new URLSearchParams(params);
    if (next === "pending_review") p.delete("tab");
    else p.set("tab", next);
    setParams(p, { replace: true });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("Admin")}
        title={t("Listings")}
        description={t("New product posts wait here until a district agent or an admin approves them. Buyers cannot see them before that.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={queue.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />
      <UnderlineTabs<Tab>
        label={t("Listings by status")}
        idPrefix="admin-listings"
        value={tab}
        onChange={setTab}
        items={[
          { value: "pending_review", label: t("Waiting for review"), badge: all.length ? t(String(all.length)) : undefined },
          { value: "active", label: t("Live") },
          { value: "rejected", label: t("Rejected") },
          { value: "other", label: t("Sold or closed") },
        ]}
      />
      {tab !== "pending_review" ? (
        <TabPanel idPrefix="admin-listings" value={tab}>
          <AdminListingsTab key={tab} status={tab} />
        </TabPanel>
      ) : (
      <TabPanel idPrefix="admin-listings" value={tab}>
      <SegmentedControl<Scope>
        label={t("Which posts")}
        value={scope}
        onChange={setScope}
        options={[
          { value: "uncovered", label: `${t("Districts without an agent")} (${t(String(uncovered(all).length))})` },
          { value: "all", label: `${t("All districts")} (${t(String(all.length))})` },
        ]}
      />

      {queue.state.status === "loading" ? (
        <SkeletonRows rows={3} />
      ) : queue.state.status === "error" ? (
        <ErrorState message={queue.state.error.message} onRetry={queue.reload} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<BadgeCheck />}
          title={t("Nothing is waiting for review")}
          body={
            scope === "uncovered" && all.length > 0
              ? t("Every waiting post is in a district with an agent.")
              : t("New product posts appear here.")
          }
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
      </TabPanel>
      )}
    </div>
  );
}
