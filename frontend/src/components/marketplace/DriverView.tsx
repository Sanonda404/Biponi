import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  BadgeCheck,
  FlaskConical,
  Inbox,
  Loader2,
  MapPin,
  Navigation,
  Settings,
  Truck,
  Wallet,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { ErrorNotice, Notice } from "../buyer/ListingResults";
import { ActionError, SuccessNote } from "../trade/TradeBits";
import { StatusChips } from "../trade/TradePageFrame";
import { TransportJobCard } from "../transport/TransportJobCard";
import { useLiveResource } from "../../hooks/use-live-resource";
import { authApi } from "../../lib/api";
import { formatTaka, locationLabel } from "../../lib/marketplace-query";
import { formatDateTime } from "../../lib/trade-format";
import {
  DRIVER_TABS,
  blockerText,
  currentPosition,
  vehicleLabel,
  verificationLabel,
  type DriverTab,
} from "../../lib/transport-format";
import { transportApi } from "../../lib/transport-api";
import type { Page } from "../../lib/trade-types";
import type { DriverDashboard, DriverProfileView, TransportJob } from "../../lib/transport-types";

const PAGE_SIZE = 12;

function loadTab(tab: DriverTab, page: number, signal: AbortSignal): Promise<Page<TransportJob>> {
  const params = { page, page_size: PAGE_SIZE };
  if (tab === "requests") return transportApi.openRequests(params, signal);
  if (tab === "offers") return transportApi.driverOffers(params, signal);
  return transportApi.driverJobs({ ...params, status: tab }, signal);
}

const DRIVER_EMPTY: Record<DriverTab, string> = {
  requests: "No open transport requests fit your vehicle right now.",
  offers: "You have not sent any offers yet.",
  assigned: "No deliveries are waiting for you to start.",
  in_progress: "No delivery is under way.",
  completed: "No completed deliveries yet.",
  cancelled: "No cancelled deliveries.",
};

function Stat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon}
        {t(label)}
      </p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </div>
  );
}

/** Profile, availability and position: what decides which requests the driver sees. */
export function DriverProfileCard({ profile, onChanged }: { profile: DriverProfileView; onChanged: () => void }) {
  const { t, language } = useLanguage();
  const [busy, setBusy] = useState<"availability" | "location" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(kind: "availability" | "location", action: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(t(done));
      onChanged();
    } catch (err) {
      setError(t(err instanceof Error ? err.message : "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  // PUT /api/auth/me/profile replaces the whole driver profile, so send every field back.
  const toggleAvailability = () =>
    act(
      "availability",
      () =>
        authApi.updateProfile({
          license_no: profile.license_no,
          vehicle_type: profile.vehicle_type,
          vehicle_reg_no: profile.vehicle_reg_no,
          capacity_kg: profile.capacity_kg === null ? null : Number(profile.capacity_kg),
          is_available: !profile.is_available,
        }),
      profile.is_available ? "You are now unavailable for new work." : "You are now available for work.",
    );

  const verified = profile.verification_status === "verified";
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-5" aria-labelledby="driver-profile">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="driver-profile" className="font-display text-xl font-semibold">
            {profile.full_name}
          </h2>
          <p className="mt-1 flex items-center gap-1.5 text-sm">
            {verified ? <BadgeCheck className="size-4 text-primary" /> : <AlertTriangle className="size-4 text-amber-600" />}
            {t(verificationLabel(profile.verification_status))}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(vehicleLabel(profile.vehicle_type))}
            {profile.vehicle_reg_no ? ` · ${profile.vehicle_reg_no}` : ""}
            {profile.capacity_kg ? ` · ${Number(profile.capacity_kg).toLocaleString("en-US")} ${t("kg")}` : ""}
          </p>
          {profile.home_area && <p className="text-xs text-muted-foreground">{locationLabel(profile.home_area, language)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={profile.is_available ? "default" : "outline"}
            disabled={busy !== null}
            onClick={toggleAvailability}
            aria-pressed={profile.is_available}
          >
            {busy === "availability" ? <Loader2 className="animate-spin" /> : <Truck />}
            {t(profile.is_available ? "Available for work" : "Not available")}
          </Button>
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              act("location", async () => transportApi.reportLocation(await currentPosition()), "Your location was shared.")
            }
          >
            {busy === "location" ? <Loader2 className="animate-spin" /> : <Navigation />}
            {t("Share my location")}
          </Button>
          <Button variant="ghost" asChild>
            <Link to="/account">
              <Settings />
              {t("Vehicle details")}
            </Link>
          </Button>
        </div>
      </div>
      {profile.last_location && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <MapPin className="size-3.5" />
          {t("Location last shared")}: {formatDateTime(profile.last_location.reported_at)}
        </p>
      )}
      {profile.blockers.length > 0 && (
        <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-semibold">{t("You cannot receive transport requests yet:")}</p>
          <ul className="mt-1 list-disc pl-5">
            {profile.blockers.map((blocker) => (
              <li key={blocker}>{t(blockerText(blocker))}</li>
            ))}
          </ul>
        </div>
      )}
      <ActionError message={error} />
      <SuccessNote message={notice} />
    </section>
  );
}

export function DriverDashboardSummary({ dashboard }: { dashboard: DriverDashboard }) {
  const { counts: c, earnings: e } = dashboard;
  const wallet = <Wallet className="size-4" />;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Available requests" value={String(c.available_requests)} icon={<Inbox className="size-4" />} />
      <Stat label="Offers waiting" value={String(c.pending_offers)} icon={<Truck className="size-4" />} />
      <Stat label="Assigned / active" value={`${c.assigned} / ${c.active}`} icon={<MapPin className="size-4" />} />
      <Stat label="Completed deliveries" value={String(c.completed)} icon={<BadgeCheck className="size-4" />} />
      <Stat label="Total earnings" value={formatTaka(e.total_bdt)} icon={wallet} />
      <Stat label="Earned this month" value={formatTaka(e.this_month_bdt)} icon={wallet} />
      <Stat label="Average fare" value={e.average_fare_bdt ? formatTaka(e.average_fare_bdt) : "—"} icon={wallet} />
      <Stat label="Cancelled" value={String(c.cancelled)} icon={<AlertTriangle className="size-4" />} />
    </div>
  );
}

function JobList({ tab }: { tab: DriverTab }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const list = useLiveResource(`driver-${tab}-${page}`, (signal) => loadTab(tab, page, signal), { pollMs: 60_000 });

  if (list.state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading deliveries…")} className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-56 w-full" />
        ))}
      </div>
    );
  }
  if (list.state.status === "error") {
    return <ErrorNotice error={list.state.error} onRetry={list.reload} title="Could not load deliveries" />;
  }
  const data = list.state.data;
  if (data.items.length === 0) {
    return (
      <Notice icon={<Inbox className="size-10" />} title={t("Nothing here yet")}>
        {t(DRIVER_EMPTY[tab])}
      </Notice>
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
        {data.items.map((job) => (
          <TransportJobCard key={job.job_id} job={job} />
        ))}
      </div>
      {data.pages > 1 && (
        <div className="flex items-center justify-center gap-3 border-t pt-4">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t("Previous")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {page} / {data.pages}
          </span>
          <Button variant="outline" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            {t("Next")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The driver's dashboard, all from the backend: profile and availability, counts and
 * earnings, open requests that fit the vehicle, offers, and deliveries by status.
 */
export function DriverView() {
  const { t } = useLanguage();
  const [tab, setTab] = useState<DriverTab>("requests");
  const dashboard = useLiveResource("driver-dashboard", (signal) => transportApi.driverDashboard(signal), {
    pollMs: 60_000,
  });

  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-bold">{t("Driver dashboard")}</h1>
      {dashboard.state.status === "loading" && (
        <div role="status" aria-label={t("Loading dashboard…")} className="space-y-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}
      {dashboard.state.status === "error" && (
        <ErrorNotice error={dashboard.state.error} onRetry={dashboard.reload} title="Could not load your dashboard" />
      )}
      {dashboard.state.status === "success" && (
        <>
          <DriverProfileCard profile={dashboard.state.data.profile} onChanged={dashboard.refresh} />
          <DriverDashboardSummary dashboard={dashboard.state.data} />
        </>
      )}
      <StatusChips<DriverTab>
        label="Delivery lists"
        options={DRIVER_TABS}
        value={tab}
        onChange={(value) => {
          setTab(value ?? "requests");
          dashboard.refresh();
        }}
      />
      <JobList key={tab} tab={tab} />
    </div>
  );
}

/** Demo identities have no driver records: the real dashboard needs a signed-in driver account. */
export function DemoDriverNotice() {
  const { t } = useLanguage();
  return (
    <Notice icon={<FlaskConical className="size-10" />} title={t("Demo driver")}>
      {t("Delivery work is live only. Switch back to your own account, or sign in with a driver account, to see real transport requests.")}
    </Notice>
  );
}
