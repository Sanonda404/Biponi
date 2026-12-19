import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Handshake,
  MapPin,
  MessagesSquare,
  Plus,
  RefreshCw,
  Ruler,
  Sprout,
  Truck,
} from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { Button } from "../components/ui/button";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type { ActiveListingItem, FarmerDashboardResponse } from "../types/types";
import { DashboardStatsGrid } from "../components/farmer/dashboard/DashboardStatsGrid";
import { RecentListingsCard } from "../components/farmer/dashboard/RecentListingsCard";
import { ExternalServicesCard } from "../components/external/ExternalServicesCard";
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

/** Pulls a clean, human-readable place string from the authenticated user (no integer IDs). */
function readReadableAddress(user: unknown, language: string): string | null {
  if (!user || typeof user !== "object") return null;
  const u = user as Record<string, unknown>;
  const isBn = language === "bn";

  if (typeof u.address === "string" && u.address.trim()) {
    return u.address.trim();
  }

  const pick = (enKey: string, bnKey: string, plainKey: string): string | null => {
    const bnVal = u[bnKey];
    const enVal = u[enKey];
    const plainVal = u[plainKey];
    const chosen = isBn ? (bnVal ?? enVal ?? plainVal) : (enVal ?? bnVal ?? plainVal);
    if (typeof chosen === "string" && chosen.trim() && !/^\d+$/.test(chosen.trim())) {
      return chosen.trim();
    }
    return null;
  };

  const parts = [
    pick("union_name_en", "union_name_bn", "union_name"),
    pick("upazila_name_en", "upazila_name_bn", "upazila_name"),
    pick("district_name_en", "district_name_bn", "district_name"),
  ].filter((part): part is string => Boolean(part));

  if (parts.length > 0) return parts.join(", ");

  if (u.location && typeof u.location === "object") {
    const loc = u.location as Record<string, unknown>;
    const locParts = [loc.union, loc.upazila, loc.district]
      .map((entry) => {
        if (!entry) return null;
        if (typeof entry === "string" && entry.trim() && !/^\d+$/.test(entry.trim())) {
          return entry.trim();
        }
        if (typeof entry === "object") {
          const obj = entry as Record<string, unknown>;
          const name = isBn ? (obj.name_bn ?? obj.name_en) : (obj.name_en ?? obj.name_bn);
          return typeof name === "string" && name.trim() ? name.trim() : null;
        }
        return null;
      })
      .filter((p): p is string => Boolean(p));
    if (locParts.length > 0) return locParts.join(", ");
  }

  return null;
}

export function FarmerDashboardPage() {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const { state: authState } = useAuth();
  const authUser = authState.status === "authenticated" ? authState.user : null;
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

  const addressText = readReadableAddress(authUser, language);
  const pending = data.summary.pending_offers_count + data.summary.open_negotiations_count;

  const quickActions = [
    {
      to: "/negotiations",
      label: "Orders & Offers",
      icon: MessagesSquare,
      count: pending,
    },
    {
      to: "/orders",
      label: "Orders",
      icon: Handshake,
      count: data.summary.active_orders_count,
    },
    {
      to: "/deliveries",
      label: "Deliveries",
      icon: Truck,
      count: null,
    },
    {
      to: "/crops",
      label: "My crops",
      icon: Sprout,
      count: null,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:space-y-8 lg:px-8">
      <PageHeader
        eyebrow={t(greeting(new Date().getHours()))}
        title={data.full_name}
        description={
          (addressText || data.land_size_decimal !== null) && (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
              {addressText && (
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
                  <span>{addressText}</span>
                </span>
              )}
              {data.land_size_decimal !== null && (
                <span className="inline-flex items-center gap-1.5">
                  <Ruler className="size-4 shrink-0 text-primary" aria-hidden />
                  <span>
                    {t("Land")}:{" "}
                    <strong className="font-semibold text-foreground">
                      {Number(data.land_size_decimal).toLocaleString(locale, {
                        maximumFractionDigits: 2,
                      })}
                    </strong>{" "}
                    {t("decimal")}
                  </span>
                </span>
              )}
            </span>
          )
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => void loadDashboard(true)}
            disabled={refreshing}
            className="min-h-11 rounded-xl font-semibold"
          >
            <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
            {refreshing ? t("Refreshing...") : t("Refresh")}
          </Button>
        }
      />

      {data.main_crops.length > 0 && (
        <div className="-mt-2 flex flex-wrap items-center gap-2" aria-label={t("Main crops")}>
          <span className="text-xs font-semibold text-muted-foreground">
            {t("Crops you grow")}:
          </span>
          {data.main_crops.map((crop) => (
            <span
              key={crop}
              className="rounded-full border bg-secondary/70 px-3 py-1 text-xs font-semibold text-secondary-foreground"
            >
              {t(crop)}
            </span>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      {/* Quick actions bar: easy one-tap shortcuts on mobile and desktop */}
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          {t("Quick actions")}
        </p>
        <HScroller label={t("Quick actions")} trackClassName="gap-2.5">
          <button
            type="button"
            onClick={openNewListing}
            className="flex min-h-12 shrink-0 snap-start items-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-xs transition-transform active:scale-[0.98]"
          >
            <Plus className="size-4" aria-hidden />
            {t("Post a crop")}
          </button>
          {quickActions.map(({ to, label, icon: Icon, count }) => (
            <Link
              key={to}
              to={to}
              className="flex min-h-12 shrink-0 snap-start items-center gap-2 rounded-xl border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:border-primary/50 hover:bg-muted/50 active:scale-[0.98]"
            >
              <Icon className="size-4 text-primary" aria-hidden />
              <span>{t(label)}</span>
              {count !== null && count > 0 && (
                <span className="rounded-full bg-clay px-2 py-0.5 text-xs font-bold leading-4 text-clay-foreground tabular">
                  {count.toLocaleString(locale)}
                </span>
              )}
            </Link>
          ))}
        </HScroller>
      </div>

      <DashboardStatsGrid summary={data.summary} />

      <div className="grid gap-6 lg:grid-cols-2">
        <RecentListingsCard listings={data.recent_listings} />
        <RecentOrdersCard orders={data.recent_orders} />
      </div>

      <MarketPricesCard prices={data.market_prices} />

      {/* Partner services (BRAC): loans, savings, seeds and fertilizers */}
      <ExternalServicesCard audience="farmer" />
    </div>
  );
}