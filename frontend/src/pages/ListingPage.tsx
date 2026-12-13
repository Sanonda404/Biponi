import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, Package, RefreshCw, Sprout } from "lucide-react";
import { useLanguage, LanguageSelect } from "../components/language-context";
import { Button } from "../components/ui/button";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type { Crop, ListingResponse, ListingStatus } from "../types/farmer";
import { ListingsFilterBar } from "../components/farmer/listings/ListingsFilterBar";
import { ListingItemCard } from "../components/farmer/listings/ListingItemCard";
import { cancelledVersion, replaceListing } from "../lib/farmer-listings";

export function ListingsPage() {
  const { t } = useLanguage();

  const [listings, setListings] = useState<ListingResponse[]>([]);
  const [crops, setCrops] = useState<Crop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Listings with a cancellation in flight: a second click never sends a second request.
  const cancelling = useRef(new Set<string>());
  const [error, setError] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState<"all" | ListingStatus>("all");
  const [cropFilter, setCropFilter] = useState("");
  const [unionFilter, setUnionFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");

    try {
      const [listingItems, cropItems] = await Promise.all([
        farmerApi.listListings(),
        farmerApi.listCrops(),
      ]);
      setListings(listingItems);
      setCrops(cropItems);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load listings."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const cropMap = useMemo(() => {
    const map = new Map<number, Crop>();
    for (const c of crops) {
      map.set(c.crop_id, c);
    }
    return map;
  }, [crops]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const parsedUnion =
      unionFilter.trim() !== "" ? Number(unionFilter.trim()) : null;
    const parsedCropId = cropFilter !== "" ? Number(cropFilter) : null;

    return listings.filter((item) => {
      if (statusFilter !== "all") {
        const currentStatus = item.status ?? "active";
        if (currentStatus !== statusFilter) return false;
      }

      if (parsedCropId !== null && item.crop_id !== parsedCropId) {
        return false;
      }

      if (parsedUnion !== null && item.union_id !== parsedUnion) {
        return false;
      }

      if (q) {
        const cropMeta = cropMap.get(item.crop_id);
        const searchable = [
          item.listing_id,
          item.crop?.name_en ?? "",
          item.crop?.name_bn ?? "",
          cropMeta?.name_en ?? "",
          cropMeta?.name_bn ?? "",
          item.collection_point_id ?? "",
        ]
          .join(" ")
          .toLowerCase();

        if (!searchable.includes(q)) return false;
      }

      return true;
    });
  }, [listings, statusFilter, cropFilter, unionFilter, searchQuery, cropMap]);

  async function handleCancelListing(listingId: string) {
    if (cancelling.current.has(listingId)) return;
    cancelling.current.add(listingId);
    setError("");
    setDeletingId(listingId);

    try {
      const answer = await farmerApi.cancelListing(listingId);
      // Keep it in the list, now cancelled (the server's copy), so the history stays visible.
      setListings((prev) => {
        const previous = prev.find((item) => item.listing_id === listingId);
        return previous ? replaceListing(prev, cancelledVersion(previous, answer)) : prev;
      });
    } catch (err) {
      // Nothing changed on the server: the listing keeps its status.
      setError(getApiErrorMessage(err, t("Failed to cancel the listing. Please try again.")));
    } finally {
      cancelling.current.delete(listingId);
      setDeletingId((current) => (current === listingId ? null : current));
    }
  }

  function handleResetFilters() {
    setStatusFilter("all");
    setCropFilter("");
    setUnionFilter("");
    setSearchQuery("");
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-primary"
            aria-label={t("Biponi home")}
          >
            <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sprout className="size-6" />
            </span>
            <span className="font-display text-3xl font-bold">
              {t("Biponi")}
            </span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <LanguageSelect />
            <Button variant="outline" asChild>
              <Link to="/farmer-dashboard">
                <ArrowLeft />
                {t("Dashboard")}
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Package className="size-4" />
              <span>{t("Listings Management")}</span>
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {t("All Listings")}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Showing")} {filteredListings.length} {t("of")} {listings.length}{" "}
              {t("listings")}
            </p>
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={refreshing}
            onClick={() => void loadData(true)}
          >
            <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? t("Refreshing...") : t("Refresh")}
          </Button>
        </div>

        <ListingsFilterBar
          statusFilter={statusFilter}
          onStatusChange={setStatusFilter}
          cropFilter={cropFilter}
          onCropChange={setCropFilter}
          unionFilter={unionFilter}
          onUnionChange={setUnionFilter}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          crops={crops}
          onResetFilters={handleResetFilters}
        />

        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}

        {loading ? (
          <div className="flex min-h-[35vh] items-center justify-center">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-5 animate-spin text-primary" />
              <span>{t("Loading listings...")}</span>
            </div>
          </div>
        ) : filteredListings.length === 0 ? (
          <div className="rounded-xl border bg-card p-10 text-center">
            <p className="text-sm text-muted-foreground">
              {t("No listings match your current filters.")}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredListings.map((listing) => (
              <ListingItemCard
                key={listing.listing_id}
                listing={listing}
                cropMeta={cropMap.get(listing.crop_id)}
                deletingId={deletingId}
                onDelete={handleCancelListing}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}