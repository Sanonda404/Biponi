import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Handshake, MapPin, MessagesSquare, Plus, RefreshCw, Ruler, Truck } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type { ActiveListingItem, FarmerDashboardResponse } from "../types/types";
import { DashboardStatsGrid } from "../components/farmer/dashboard/DashboardStatsGrid";
import { RecentListingsCard } from "../components/farmer/dashboard/RecentListingsCard";
import { RecentOrdersCard } from "../components/farmer/dashboard/RecentOrdersCard";
import { MarketPricesCard } from "../components/farmer/dashboard/MarketPricesCard";
import { PageHeader } from "../components/kit/PageHeader";
import { ErrorState, SkeletonCards, SkeletonRows } from "../components/kit/States";
import { HScroller } from "../components/kit/HScroller";
import { addCreatedToSummary } from "../lib/farmer-listings";
import { useListingCreated, useShell } from "../lib/shell-context";

/** Greeting for the time of day (the farmer's own clock). */
function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function FarmerDashboardPage() {
  const { t } = useLanguage();
  const { openNewListing } = useShell();
  const [data, setData] = useState<FarmerDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const loadDashboard = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");

    try {
      const response = await farmerApi.getDashboard<FarmerDashboardResponse>();
      setData(response);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load farmer dashboard."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  // A listing created from the shell's "New listing" form appears here straight away.
  useListingCreated((newListing: ActiveListingItem) => {
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        recent_listings: [newListing, ...prev.recent_listings],
        // the new stock goes to its own unit's total (kg and pieces are never added together)
        summary: addCreatedToSummary(prev.summary, newListing),
      };
    });
  });

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <SkeletonRows rows={1} className="max-w-md" />
        <SkeletonCards count={4} className="grid-cols-2 lg:grid-cols-4 xl:grid-cols-4" />
        <div className="grid gap-6 lg:grid-cols-2">
          <SkeletonRows rows={4} />
          <SkeletonRows rows={4} />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <ErrorState message={error} onRetry={() => void loadDashboard(false)} />
      </div>
    );
  }

  if (!data) return null;

  const pending = data.summary.pending_offers_count + data.summary.open_negotiations_count;
  const quickActions = [
    { to: "/negotiations", label: "Offers & messages", icon: MessagesSquare, count: pending },
    { to: "/orders", label: "Orders", icon: Handshake, count: data.summary.active_orders_count },
    { to: "/deliveries", label: "Deliveries", icon: Truck, count: null },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:space-y-8 lg:px-8">
      <PageHeader
        eyebrow={t(greeting(new Date().getHours()))}
        title={data.full_name}
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {data.district_id !== null && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" aria-hidden />
                {t("District")} #{data.district_id}
                {data.union_id !== null ? ` · ${t("Union")} #${data.union_id}` : ""}
              </span>
            )}
            {data.land_size_decimal !== null && (
              <span className="inline-flex items-center gap-1">
                <Ruler className="size-3.5" aria-hidden />
                {t("Land")}: {data.land_size_decimal} {t("decimal")}
              </span>
            )}
          </span>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadDashboard(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
              {refreshing ? t("Refreshing...") : t("Refresh")}
            </Button>
          </>
        }
      />

      {data.main_crops.length > 0 && (
        <div className="-mt-3 flex flex-wrap gap-1.5" aria-label={t("Main crops")}>
          {data.main_crops.map((crop) => (
            <span key={crop} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
              {crop}
            </span>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}

      {/* Phones: the day's jobs as large, thumb-sized shortcuts (desktop has them in the sidebar). */}
      <HScroller label={t("Quick actions")} className="lg:hidden" trackClassName="gap-2">
        <button
          type="button"
          onClick={openNewListing}
          className="flex min-h-12 shrink-0 snap-start items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-soft transition-transform active:scale-[0.97]"
        >
          <Plus className="size-4" aria-hidden />
          {t("New listing")}
        </button>
        {quickActions.map(({ to, label, icon: Icon, count }) => (
          <Link
            key={to}
            to={to}
            className="flex min-h-12 shrink-0 snap-start items-center gap-2 rounded-xl border bg-card px-4 text-sm font-medium transition-transform active:scale-[0.97]"
          >
            <Icon className="size-4 text-primary" aria-hidden />
            {t(label)}
            {count !== null && count > 0 && (
              <span className="rounded-full bg-clay px-1.5 text-[11px] font-semibold leading-5 text-clay-foreground tabular">{count}</span>
            )}
          </Link>
        ))}
      </HScroller>

      <DashboardStatsGrid summary={data.summary} />

      <div className="grid gap-6 lg:grid-cols-2">
        <RecentListingsCard listings={data.recent_listings} />
        <RecentOrdersCard orders={data.recent_orders} />
      </div>

      <MarketPricesCard prices={data.market_prices} />
    </div>
  );
}
