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
    <div className="min-w-0 rounded-lg border bg-card px-4 py-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:shrink-0">
        {icon}
        <span className="truncate">{t(label)}</span>
      </p>
      <p className="mt-1 text-xl font-semibold sm:text-2xl">{t(value)}</p>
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
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-labelledby="driver-profile">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id="driver-profile" className="text-lg font-semibold">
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
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Button
            className="col-span-2 sm:col-auto"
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

/** Earnings come only from completed deliveries (agreed fares); work counts sit on the tabs below. */
export function DriverDashboardSummary({ dashboard }: { dashboard: DriverDashboard }) {
  const { t } = useLanguage();
  const { counts: c, earnings: e } = dashboard;
  const wallet = <Wallet className="size-4" />;
  return (
    <section aria-labelledby="driver-earnings" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="driver-earnings" className="text-sm font-semibold">
          {t("Earnings")}
        </h2>
        <p className="text-xs text-muted-foreground">{t("From completed deliveries only")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Earned this month" value={formatTaka(e.this_month_bdt)} icon={wallet} />
        <Stat label="Total earnings" value={formatTaka(e.total_bdt)} icon={wallet} />
        <Stat label="Completed deliveries" value={String(c.completed)} icon={<BadgeCheck className="size-4" />} />
        <Stat label="Average fare" value={e.average_fare_bdt ? formatTaka(e.average_fare_bdt) : "—"} icon={wallet} />
      </div>
    </section>
  );
}

const TAB_COUNT: Record<DriverTab, (c: DriverDashboard["counts"]) => number> = {
  requests: (c) => c.available_requests,
  offers: (c) => c.pending_offers,
  assigned: (c) => c.assigned,
  in_progress: (c) => c.active,
  completed: (c) => c.completed,
  cancelled: (c) => c.cancelled,
};

/** Work in progress first: an active delivery, then one waiting to start, else open requests. */
function firstTab(c: DriverDashboard["counts"] | null): DriverTab {
  if (c?.active) return "in_progress";
  if (c?.assigned) return "assigned";
  return "requests";
}

function DriverTabs({
  value,
  counts,
  onChange,
}: {
  value: DriverTab;
  counts: DriverDashboard["counts"] | null;
  onChange: (tab: DriverTab) => void;
}) {
  const { t } = useLanguage();
  return (
    <div
      role="group"
      aria-label={t("Delivery lists")}
      className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
    >
      {DRIVER_TABS.map((option) => {
        const active = option.value === value;
        const count = counts ? TAB_COUNT[option.value](counts) : null;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
              active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(option.label)}
            {count !== null && count > 0 && (
              <span
                className={`rounded-full px-1.5 text-[11px] font-semibold leading-5 ${
                  active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {t(String(count))}
              </span>
            )}
          </button>
        );
      })}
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
          <Skeleton key={i} className="h-48 w-full" />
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
  const [chosen, setChosen] = useState<DriverTab | null>(null);
  const dashboard = useLiveResource("driver-dashboard", (signal) => transportApi.driverDashboard(signal), {
    pollMs: 60_000,
  });
  const counts = dashboard.state.status === "success" ? dashboard.state.data.counts : null;
  const tab = chosen ?? firstTab(counts);

  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">{t("Driver dashboard")}</h1>
      {dashboard.state.status === "loading" && (
        <div role="status" aria-label={t("Loading dashboard…")} className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
      {dashboard.state.status === "error" && (
        <ErrorNotice error={dashboard.state.error} onRetry={dashboard.reload} title="Could not load your dashboard" />
      )}
      {dashboard.state.status === "success" && (
        <DriverProfileCard profile={dashboard.state.data.profile} onChanged={dashboard.refresh} />
      )}
      {/* Lists wait for the counts so the first list shown is the right one (errors fall back to requests). */}
      {dashboard.state.status !== "loading" && (
        <section aria-label={t("Deliveries")} className="space-y-4">
          <DriverTabs
            value={tab}
            counts={counts}
            onChange={(value) => {
              setChosen(value);
              dashboard.refresh();
            }}
          />
          <JobList key={tab} tab={tab} />
        </section>
      )}
      {dashboard.state.status === "success" && <DriverDashboardSummary dashboard={dashboard.state.data} />}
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
