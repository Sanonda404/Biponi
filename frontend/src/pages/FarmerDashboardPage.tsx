import { useCallback, useEffect, useState } from "react";
import { Loader2, MapPin, RefreshCw, Ruler, Sprout } from "lucide-react";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type { FarmerDashboardResponse } from "../types/farmer";
import { DashboardStatsGrid } from "../components/farmer-dashboard/DashboardStatsGrid";
import { RecentListingsCard } from "../components/farmer-dashboard/RecentListingsCard";
import { RecentOrdersCard } from "../components/farmer-dashboard/RecentOrdersCard";
import { MarketPricesCard } from "../components/farmer-dashboard/MarketPricesCard";

export function FarmerDashboardPage() {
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
      const response = await farmerApi.getDashboard();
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

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="size-5 animate-spin text-primary" />
          <span>Loading farmer dashboard...</span>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm font-medium text-destructive">{error}</p>
          <button
            type="button"
            onClick={() => void loadDashboard(false)}
            className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            <RefreshCw className="size-4" />
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5 shadow-xs">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <Sprout className="size-4" />
            <span>Farmer Dashboard</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {data.full_name}
          </h1>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {data.district_id !== null && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" />
                District #{data.district_id}
                {data.union_id !== null ? ` · Union #${data.union_id}` : ""}
              </span>
            )}
            {data.land_size_decimal !== null && (
              <span className="inline-flex items-center gap-1">
                <Ruler className="size-3.5" />
                Land: {data.land_size_decimal} decimal
              </span>
            )}
          </div>

          {data.main_crops.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {data.main_crops.map((crop) => (
                <span
                  key={crop}
                  className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
                >
                  {crop}
                </span>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadDashboard(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium transition hover:bg-accent disabled:opacity-50"
        >
          <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </header>

      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}

      <DashboardStatsGrid summary={data.summary} />

      <div className="grid gap-6 lg:grid-cols-2">
        <RecentListingsCard listings={data.recent_listings} />
        <RecentOrdersCard orders={data.recent_orders} />
      </div>

      <MarketPricesCard prices={data.market_prices} />
    </div>
  );
}