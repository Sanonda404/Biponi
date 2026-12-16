// /admin/listings — new crop posts waiting for review, from every district (migration 011).
// District agents review their own district; administrators cover districts without an agent
// (or whose agent is away). Buyers never see a post before it is approved. The page is behind
// AdminAccess and every request is authorised again by the backend.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BadgeCheck, Check, MapPin, RefreshCw, ShieldAlert, X } from "lucide-react";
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
import { formatQuantity, perUnitLabel, unitOf } from "../lib/units";
import type { SellingUnit } from "../lib/marketplace-types";
import type { PendingListingItem } from "../types/districtAgent";

type Scope = "all" | "uncovered";
type Tab = "pending_review" | "active" | "rejected" | "other";
const TABS: readonly Tab[] = ["pending_review", "active", "rejected", "other"];

function pick(language: string, en?: string | null, bn?: string | null): string | null {
  const first = language === "bn" ? bn || en : en || bn;
  return first && first.trim() ? first : null;
}

/** One post waiting for review, with the approve / reject actions. */
export function PendingListingReviewCard({
  item,
  busy,
  onDecide,
}: {
  item: PendingListingItem;
  busy: boolean;
  onDecide: (item: PendingListingItem, status: "active" | "rejected", reason: string) => void;
}) {
  const { t, language } = useLanguage();
  const [reason, setReason] = useState("");
  const unit = unitOf({ selling_unit: item.selling_unit as SellingUnit });
  const crop = pick(language, item.crop_name_en || item.crop?.en, item.crop_name_bn || item.crop?.bn) ?? t("Crop");
  const place = [
    pick(language, item.union_name_en, item.union_name_bn),
    pick(language, item.upazila_name_en, item.upazila_name_bn),
    pick(language, item.district_name_en, item.district_name_bn),
  ].filter(Boolean).join(", ");
  const reasonId = `reject-reason-${item.listing_id}`;

  return (
    <article className="space-y-3 rounded-xl border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold">{crop}</h2>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span>{item.farmer_name}</span>
            <span aria-hidden>·</span>
            <span className="tabular">{item.farmer_phone}</span>
            {item.farmer_is_verified && (
              <span className="inline-flex items-center gap-1 text-primary">
                <BadgeCheck className="size-3.5" aria-hidden />
                {t("Verified farmer")}
              </span>
            )}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            {place || t("No location on this account")}
          </p>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold tabular">{t(formatQuantity(item.quantity_kg, unit))}</p>
          <p className="text-xs text-muted-foreground tabular">
            ৳{String(item.asking_price_per_kg)} {t(perUnitLabel(unit))}
          </p>
        </div>
      </div>

      {!item.district_has_active_agent && (
        <p className="inline-flex items-center gap-1.5 rounded-md bg-warning/20 px-2 py-1 text-xs font-medium text-warning-foreground">
          <ShieldAlert className="size-3.5" aria-hidden />
          {t("No agent covers this district")}
        </p>
      )}

      {item.description && <p className="text-sm text-muted-foreground">{item.description}</p>}

      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
        <label htmlFor={reasonId} className="sr-only">
          {t("Reason for rejecting (the farmer sees it)")}
        </label>
        <input
          id={reasonId}
          type="text"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("Reason for rejecting (the farmer sees it)")}
          className="h-9 flex-1 rounded-md border bg-background px-3 text-sm"
        />
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={() => onDecide(item, "active", reason)}>
            <Check className="size-4" aria-hidden />
            {t("Approve")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={busy || !reason.trim()}
            onClick={() => onDecide(item, "rejected", reason)}
          >
            <X className="size-4" aria-hidden />
            {t("Reject")}
          </Button>
        </div>
      </div>
    </article>
  );
}

export function AdminListingReviewPage() {
  const { t } = useLanguage();
  const [scope, setScope] = useState<Scope>("uncovered");
  const [busyId, setBusyId] = useState<string | null>(null);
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
        description={t("New crop posts wait here until a district agent or an admin approves them. Buyers cannot see them before that.")}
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
              : t("New crop posts appear here.")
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
            />
          ))}
        </div>
      )}
      </TabPanel>
      )}
    </div>
  );
}
