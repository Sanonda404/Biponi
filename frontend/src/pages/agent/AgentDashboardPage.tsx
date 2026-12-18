// /agent — the district agent's dashboard: who they are, their district's figures (counted by
// the server from real records), quick actions, the newest posts waiting for review and their
// latest actions. GET /api/district-agents/overview; the backend scopes it to the agent's district.
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  BadgeCheck,
  ChevronRight,
  ClipboardCheck,
  LifeBuoy,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sprout,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { StatTile } from "../../components/kit/StatTile";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { ActivityList } from "../../components/agent/AgentActivityList";
import { Pill } from "../../components/admin/AdminKit";
import { ListingReviewPanel, type DecideHandler } from "../../components/listing-review/ListingReview";
import { ListingPhoto } from "../../components/buyer/ListingPhoto";
import { Button } from "../../components/ui/button";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";
import { formatWhen } from "../../lib/admin-api";
import { pickName, reviewCategory, reviewCover, reviewCropName } from "../../lib/listing-review-format";
import type { AgentOverview, PendingListingItem } from "../../types/districtAgent";

const QUICK_ACTIONS = [
  { to: "/agent/farmers", label: "View Farmers", hint: "Profiles, posts and verification", icon: Users },
  { to: "/agent/listings", label: "Review Listings", hint: "Approve or reject new posts", icon: ClipboardCheck },
  { to: "/agent/messages", label: "Help Farmers", hint: "Answer their help requests", icon: LifeBuoy },
  { to: "/agent/activity", label: "View Agent Activity", hint: "Your reviews and replies", icon: Activity },
] as const;

export function AgentDashboardPage() {
  const { t, language } = useLanguage();
  // Loaded once; the menu badges already refresh every minute (AppShell).
  const overview = useLiveResource("agent-overview", (signal) => districtAgentApi.overview(signal));
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const data = overview.state.status === "success" ? overview.state.data : null;
  const agent = data?.agent ?? null;
  const district = agent
    ? pickName(language, agent.district_name_en || agent.district?.en, agent.district_name_bn || agent.district?.bn)
    : null;

  const decide: DecideHandler = async (item, status, reason) => {
    if (busy || (status === "rejected" && !reason.trim())) return;
    setBusy(true);
    try {
      await districtAgentApi.reviewListing(item.listing_id, {
        status,
        reject_reason: status === "rejected" ? reason.trim() : null,
      });
      toast.success(t(status === "active" ? "Approved: buyers can see it now." : "Rejected: the farmer sees your reason."));
      setOpenId(null);
      overview.refresh();
    } catch (error) {
      toast.error(t(error instanceof ApiError ? error.message : "Could not save the decision. Please try again."));
      if (error instanceof ApiError && error.status === 409) overview.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={agent ? `${t("Welcome")}, ${agent.name}` : t("Dashboard")}
        description={
          agent ? (
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" aria-hidden />
                {district ? `${district} ${t("district")}` : t("District")}
              </span>
              <Pill tone={agent.is_active ? "good" : "muted"}>{t(agent.is_active ? "Active" : "Paused")}</Pill>
            </span>
          ) : undefined
        }
        actions={
          <Button type="button" variant="outline" size="sm" onClick={overview.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      {overview.state.status === "loading" ? (
        <SkeletonRows rows={4} />
      ) : overview.state.status === "error" ? (
        <ErrorState message={overview.state.error.message} onRetry={overview.reload} />
      ) : (
        data && <OverviewBody data={data} onOpen={setOpenId} />
      )}

      <ListingReviewPanel
        item={data?.recent_pending.find((row) => row.listing_id === openId) ?? null}
        open={openId !== null}
        onClose={() => setOpenId(null)}
        busy={busy}
        onDecide={(row, status, reason) => void decide(row, status, reason)}
      />
    </div>
  );
}

function OverviewBody({ data, onOpen }: { data: AgentOverview; onOpen: (id: string) => void }) {
  const { t } = useLanguage();
  const n = (value: number) => t(String(value));
  return (
    <>
      <section aria-label={t("District overview")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t("Farmers in district")}
          value={n(data.farmers_total)}
          hint={`${n(data.farmers_verified)} ${t("verified")}`}
          icon={<Users />}
          tone="primary"
          to="/agent/farmers"
        />
        <StatTile
          label={t("Farmers with live posts")}
          value={n(data.farmers_active)}
          hint={`${n(data.listings_live)} ${t("live posts")}`}
          icon={<Sprout />}
          tone="primary"
          to="/agent/farmers?filter=live"
        />
        <StatTile
          label={t("Posts waiting for review")}
          value={n(data.listings_pending)}
          hint={t(data.listings_pending ? "Review them" : "Nothing waiting")}
          icon={<ClipboardCheck />}
          tone={data.listings_pending ? "warning" : "default"}
          to="/agent/listings"
        />
        <StatTile
          label={t("Farmers needing help")}
          value={n(data.farmers_needing_help)}
          hint={`${n(data.help_open)} ${t("open requests")}`}
          icon={<LifeBuoy />}
          tone={data.help_open ? "clay" : "default"}
          to="/agent/messages"
        />
      </section>

      <section aria-label={t("Your reviews")} className="grid grid-cols-2 gap-3">
        <StatTile label={t("Approved by you")} value={n(data.approved_by_me)} icon={<ShieldCheck />} tone="primary" />
        <StatTile label={t("Rejected by you")} value={n(data.rejected_by_me)} icon={<XCircle />} />
      </section>

      <section aria-labelledby="agent-quick-actions" className="space-y-3">
        <h2 id="agent-quick-actions" className="font-display text-lg font-semibold">{t("Quick actions")}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {QUICK_ACTIONS.map(({ to, label, hint, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="group flex min-h-24 flex-col justify-between gap-3 rounded-xl border bg-card p-4 transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <Icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="flex items-center gap-1 font-semibold">
                  {t(label)}
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
                <span className="block text-xs text-muted-foreground">{t(hint)}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="agent-recent-posts" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="agent-recent-posts" className="font-display text-lg font-semibold">{t("Newest posts waiting")}</h2>
            {data.listings_pending > 0 && (
              <Link to="/agent/listings" className="text-sm font-medium text-primary hover:underline">
                {t("See all")}
              </Link>
            )}
          </div>
          {data.recent_pending.length === 0 ? (
            <EmptyState icon={<BadgeCheck />} title="Nothing is waiting for review" body="New product posts from your district appear here." />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {data.recent_pending.map((item) => (
                <RecentPostRow key={item.listing_id} item={item} onOpen={() => onOpen(item.listing_id)} />
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="agent-recent-activity" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="agent-recent-activity" className="font-display text-lg font-semibold">{t("Your recent activity")}</h2>
            <Link to="/agent/activity" className="text-sm font-medium text-primary hover:underline">
              {t("See all")}
            </Link>
          </div>
          {data.recent_activity.length === 0 ? (
            <EmptyState icon={<Activity />} title="No activity yet" body="Your reviews and replies appear here." />
          ) : (
            <ActivityList items={data.recent_activity} />
          )}
        </section>
      </div>
    </>
  );
}

function RecentPostRow({ item, onOpen }: { item: PendingListingItem; onOpen: () => void }) {
  const { t, language } = useLanguage();
  const crop = reviewCropName(item, language) ?? t("Product");
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ListingPhoto url={reviewCover(item)} alt={crop} category={reviewCategory(item)} className="size-12 shrink-0 rounded-lg" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{crop}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {item.farmer_name} · {formatWhen(item.created_at, language)}
          </span>
        </span>
        <span className="text-xs font-medium text-primary">{t("Review")}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
    </li>
  );
}
