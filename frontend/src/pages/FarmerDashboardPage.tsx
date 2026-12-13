import { useCallback, useEffect, useState } from "react";
import { Loader2, MapPin, Plus, RefreshCw, Ruler, Sprout } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type {
  ActiveListingItem,
  FarmerDashboardResponse,
} from "../types/farmer";
import { DashboardNavbar } from "../components/farmer/dashboard/DashboardNavbar";
import { CreateListingModal } from "../components/farmer/dashboard/CreateListingModal";
import { DashboardStatsGrid } from "../components/farmer/dashboard/DashboardStatsGrid";
import { RecentListingsCard } from "../components/farmer/dashboard/RecentListingsCard";
import { RecentOrdersCard } from "../components/farmer/dashboard/RecentOrdersCard";
import { MarketPricesCard } from "../components/farmer/dashboard/MarketPricesCard";

export function FarmerDashboardPage() {
  const { t } = useLanguage();
  const [data, setData] = useState<FarmerDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [createOpen, setCreateOpen] = useState<boolean>(false);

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

  function handleListingCreated(newListing: ActiveListingItem) {
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        recent_listings: [newListing, ...prev.recent_listings],
        summary: {
          ...prev.summary,
          active_listings_count: prev.summary.active_listings_count + 1,
          total_available_kg:
            prev.summary.total_available_kg + newListing.available_qty_kg,
        },
      };
    });
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <DashboardNavbar onOpenNewListing={() => setCreateOpen(true)} />
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
            <Loader2 className="size-5 animate-spin text-primary" />
            <span>{t("Loading farmer dashboard...")}</span>
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="min-h-screen bg-background">
        <DashboardNavbar onOpenNewListing={() => setCreateOpen(true)} />
        <div className="mx-auto max-w-xl px-4 py-12">
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/5 p-6 text-center"
          >
            <p className="text-sm font-medium text-destructive">{error}</p>
            <Button
              type="button"
              onClick={() => void loadDashboard(false)}
              className="mt-4"
            >
              <RefreshCw className="size-4" />
              {t("Try Again")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="min-h-screen bg-background">
      <DashboardNavbar onOpenNewListing={() => setCreateOpen(true)} />

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5 shadow-xs">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-primary">
              <Sprout className="size-4" />
              <span>{t("Farmer Dashboard")}</span>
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

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t("New Listing")}
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => void loadDashboard(true)}
              disabled={refreshing}
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              />
              {refreshing ? t("Refreshing...") : t("Refresh")}
            </Button>
          </div>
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

      <CreateListingModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        defaultDistrictId={data.district_id}
        defaultUnionId={data.union_id}
        onCreated={handleListingCreated}
      />
    </div>
  );
}