// /agent/farmers — the farmers of the agent's district: search, filter, each farmer's posts and
// help requests (counted by the server), a profile panel, and verification. Everything comes
// from GET /api/district-agents/farmers, which only returns the agent's own district.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BadgeCheck,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  LifeBuoy,
  Loader2,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { HScroller } from "../../components/kit/HScroller";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { DetailPanel, Fact, Pill, Section } from "../../components/admin/AdminKit";
import { Button } from "../../components/ui/button";
import { RejectVerification } from "../../components/verification/RejectVerification";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";
import { formatDay, formatWhen } from "../../lib/admin-api";
import {
  FARMER_FILTERS,
  matchesFarmerFilter,
  matchesFarmerSearch,
  type FarmerFilter,
} from "../../lib/agent-format";
import { pickName } from "../../lib/listing-review-format";
import { cn } from "../../lib/utils";
import type { DistrictFarmerSummary } from "../../types/districtAgent";

function placeOf(farmer: DistrictFarmerSummary, language: string): string {
  return [
    pickName(language, farmer.union_name_en || farmer.union?.en, farmer.union_name_bn || farmer.union?.bn),
    pickName(language, farmer.upazila_name_en || farmer.upazila?.en, farmer.upazila_name_bn || farmer.upazila?.bn),
  ]
    .filter(Boolean)
    .join(", ");
}

export function AgentFarmersPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const requested = params.get("filter") as FarmerFilter | null;
  const filter: FarmerFilter = FARMER_FILTERS.some((f) => f.value === requested) ? (requested as FarmerFilter) : "all";
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const farmers = useLiveResource("agent-farmers", () => districtAgentApi.listFarmers());

  const setFilter = (next: FarmerFilter) => {
    const p = new URLSearchParams(params);
    if (next === "all") p.delete("filter");
    else p.set("filter", next);
    setParams(p, { replace: true });
  };

  async function verify(farmerId: string) {
    if (verifyingId) return;
    setVerifyingId(farmerId);
    try {
      const updated = await districtAgentApi.verifyFarmer(farmerId);
      const rows = farmers.state.status === "success" ? farmers.state.data : [];
      // The verify response has no activity counts: keep the ones already shown.
      farmers.setData(rows.map((f) => (f.user_id === farmerId ? { ...f, ...updated, ...pickActivity(f) } : f)));
      toast.success(t("Farmer verified"));
    } catch (error) {
      toast.error(t(error instanceof ApiError ? error.message : "Could not verify farmer."));
    } finally {
      setVerifyingId(null);
    }
  }

  const all = farmers.state.status === "success" ? farmers.state.data : [];
  const counts = Object.fromEntries(
    FARMER_FILTERS.map((f) => [f.value, all.filter((farmer) => matchesFarmerFilter(farmer, f.value)).length]),
  ) as Record<FarmerFilter, number>;
  const shown = all.filter((farmer) => matchesFarmerFilter(farmer, filter) && matchesFarmerSearch(farmer, search));
  const open = all.find((farmer) => farmer.user_id === openId) ?? null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={t("Farmers")}
        description={t("Farmers registered in your district, their crop posts and help requests.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={farmers.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      <div className="space-y-3">
        <label className="relative block max-w-sm">
          <span className="sr-only">{t("Search by name, phone or place")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search by name, phone or place")}
            className="h-10 w-full rounded-lg border bg-card pl-9 pr-3 text-sm pointer-coarse:h-11"
          />
        </label>
        <HScroller label={t("Filter farmers")}>
          {FARMER_FILTERS.map((f) => {
            const active = f.value === filter;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                )}
              >
                {t(f.label)}
                {farmers.state.status === "success" && (
                  <span className={cn("tabular text-xs", active ? "opacity-90" : "text-muted-foreground")}>
                    {t(String(counts[f.value]))}
                  </span>
                )}
              </button>
            );
          })}
        </HScroller>
      </div>

      {farmers.state.status === "loading" ? (
        <SkeletonRows rows={5} />
      ) : farmers.state.status === "error" ? (
        <ErrorState message={farmers.state.error.message} onRetry={farmers.reload} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title={all.length ? "No farmers match" : "No farmers found."}
          body={all.length ? "Try another filter or search." : "Farmers who register in your district appear here."}
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {shown.map((farmer) => (
            <FarmerRow
              key={farmer.user_id}
              farmer={farmer}
              onOpen={() => setOpenId(farmer.user_id)}
              verifying={verifyingId === farmer.user_id}
              onVerify={() => void verify(farmer.user_id)}
            />
          ))}
        </ul>
      )}

      <FarmerPanel
        farmer={open}
        onClose={() => setOpenId(null)}
        verifying={verifyingId === openId}
        onVerify={() => openId && void verify(openId)}
      />
    </div>
  );
}

function pickActivity(f: DistrictFarmerSummary): Partial<DistrictFarmerSummary> {
  return {
    created_at: f.created_at,
    listings_total: f.listings_total,
    listings_live: f.listings_live,
    listings_pending: f.listings_pending,
    listings_rejected: f.listings_rejected,
    last_listing_at: f.last_listing_at,
    help_open: f.help_open,
  };
}

function VerifyButton({ verifying, onVerify }: { verifying: boolean; onVerify: () => void }) {
  const { t } = useLanguage();
  return (
    <Button type="button" size="sm" disabled={verifying} onClick={onVerify}>
      {verifying ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
      {t("Verify")}
    </Button>
  );
}

function FarmerRow({
  farmer,
  onOpen,
  verifying,
  onVerify,
}: {
  farmer: DistrictFarmerSummary;
  onOpen: () => void;
  verifying: boolean;
  onVerify: () => void;
}) {
  const { t, language } = useLanguage();
  const place = placeOf(farmer, language);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <button
        type="button"
        onClick={onOpen}
        className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">
          {farmer.full_name.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{farmer.full_name}</span>
            {farmer.is_verified ? (
              <Pill tone="good">
                <BadgeCheck className="size-3" aria-hidden />
                {t("Verified")}
              </Pill>
            ) : (
              <Pill tone="warn">{t("Not verified")}</Pill>
            )}
            {(farmer.help_open ?? 0) > 0 && <Pill tone="bad">{t("Needs help")}</Pill>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {farmer.phone}
            {place ? ` · ${place}` : ""}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {t(`${farmer.listings_total ?? 0} posts`)} · {t(`${farmer.listings_live ?? 0} live posts`)}
            {(farmer.listings_pending ?? 0) > 0 && ` · ${t(`${farmer.listings_pending} waiting`)}`}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
      {!farmer.is_verified && <VerifyButton verifying={verifying} onVerify={onVerify} />}
    </li>
  );
}

function FarmerPanel({
  farmer,
  onClose,
  verifying,
  onVerify,
}: {
  farmer: DistrictFarmerSummary | null;
  onClose: () => void;
  verifying: boolean;
  onVerify: () => void;
}) {
  const { t, language } = useLanguage();
  if (!farmer) return <DetailPanel open={false} onClose={onClose} title={t("Farmer")}>{null}</DetailPanel>;
  const place = [
    placeOf(farmer, language),
    pickName(language, farmer.district_name_en || farmer.district?.en, farmer.district_name_bn || farmer.district?.bn),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <DetailPanel open onClose={onClose} title={farmer.full_name} description={t("Farmer profile")}>
      <div className="flex flex-wrap items-center gap-2">
        {farmer.is_verified ? (
          <Pill tone="good">
            <BadgeCheck className="size-3.5" aria-hidden />
            {t("Verified")}
          </Pill>
        ) : (
          <Pill tone="warn">{t("Not verified")}</Pill>
        )}
        {farmer.avg_rating != null && (
          <Pill tone="info">
            {t("Rating")}: {t(Number(farmer.avg_rating).toFixed(1))}
          </Pill>
        )}
      </div>

      <Section title="Contact">
        <div className="space-y-1.5 rounded-xl border bg-card p-3 text-sm">
          <a href={`tel:${farmer.phone}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
            <Phone className="size-3.5" aria-hidden />
            <span className="tabular">{farmer.phone}</span>
          </a>
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            {place || t("No location on this account")}
          </p>
          {farmer.created_at && (
            <p className="text-muted-foreground">
              {t("Joined")}: {formatDay(farmer.created_at, language)}
            </p>
          )}
        </div>
      </Section>

      <Section title="Crop posts">
        <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-3 sm:grid-cols-4">
          <Fact label="All posts">{t(String(farmer.listings_total ?? 0))}</Fact>
          <Fact label="Live">{t(String(farmer.listings_live ?? 0))}</Fact>
          <Fact label="Waiting for review">{t(String(farmer.listings_pending ?? 0))}</Fact>
          <Fact label="Rejected">{t(String(farmer.listings_rejected ?? 0))}</Fact>
        </dl>
        <p className="text-xs text-muted-foreground">
          {farmer.last_listing_at
            ? `${t("Last post")}: ${formatWhen(farmer.last_listing_at, language)}`
            : t("No crop posts yet")}
        </p>
      </Section>

      <Section title="Help">
        <div className="flex flex-wrap gap-2">
          {(farmer.listings_pending ?? 0) > 0 && (
            <Button asChild variant="outline" size="sm">
              <Link to="/agent/listings">
                <ClipboardCheck className="size-4" aria-hidden />
                {t("Review their posts")}
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link to="/agent/messages">
              <LifeBuoy className="size-4" aria-hidden />
              {(farmer.help_open ?? 0) > 0
                ? t(`${farmer.help_open} open help requests`)
                : t("Help requests")}
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={`tel:${farmer.phone}`}>
              <Phone className="size-4" aria-hidden />
              {t("Call farmer")}
            </a>
          </Button>
        </div>
      </Section>

      {!farmer.is_verified && (
        <div className="rounded-xl border border-primary/30 bg-secondary/40 p-3">
          <p className="mb-2 text-sm">{t("Verify this farmer after checking their identity in person or by phone.")}</p>
          <div className="flex flex-wrap items-start gap-2">
            <VerifyButton verifying={verifying} onVerify={onVerify} />
            <RejectVerification userId={farmer.user_id} />
          </div>
        </div>
      )}
    </DetailPanel>
  );
}
