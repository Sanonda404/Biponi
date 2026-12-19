import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Package, Plus, RefreshCw } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { useAuth } from "../hooks/use-auth";
import { farmerApi } from "../api/farmer_api";
import { getApiErrorMessage } from "../api/api";
import type {
  ActiveListingItem,
  Crop,
  FarmerListing,
  ListingStatus,
} from "../types/farmer";
import { LISTING_STATUSES } from "../types/farmer";
import { ListingsFilterBar } from "../components/farmer/listings/ListingFiltersBar";
import { ListingItemCard } from "../components/farmer/listings/ListingItemCard";
import { cancelledVersion, replaceListing } from "../lib/farmer-listings";
import { useListingCreated, useShell } from "../lib/shell-context";

export function ListingsPage() {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const { state: authState } = useAuth();
  const { openNewListing } = useShell();

  const [listings, setListings] = useState<FarmerListing[]>([]);
  const [totalListings, setTotalListings] = useState(0);
  const [crops, setCrops] = useState<Crop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const cancelling = useRef(new Set<string>());
  const [error, setError] = useState("");

  // Simple filters (no union ID filter)
  const [statusFilter, setStatusFilter] = useState<"all" | ListingStatus>("all");
  const [cropFilter, setCropFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  const defaultUnionId =
    authState.status === "authenticated" ? authState.user.union_id : null;

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");

    try {
      const [pageData, cropItems] = await Promise.all([
        farmerApi.listListingsPage({ page: 1, page_size: 100 }),
        farmerApi.listCrops(),
      ]);
      setListings(pageData.items);
      setTotalListings(pageData.total);
      setCrops(cropItems);
    } catch (err) {
      setError(getApiErrorMessage(err, t("Could not load your crop posts.")));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const parsedCropId = cropFilter !== "" ? Number(cropFilter) : null;

    return listings.filter((item) => {
      if (statusFilter !== "all") {
        const currentStatus = item.status ?? "active";
        if (currentStatus !== statusFilter) return false;
      }

      if (parsedCropId !== null && item.crop_id !== parsedCropId) {
        return false;
      }

      if (categoryFilter !== "") {
        const cropMeta = cropMap.get(item.crop_id);
        const itemCategory = (
          item.crop?.category ??
          cropMeta?.category ??
          ""
        )
          .trim()
          .toLowerCase();
        if (itemCategory !== categoryFilter.trim().toLowerCase()) {
          return false;
        }
      }

      if (q) {
        const cropMeta = cropMap.get(item.crop_id);
        const searchable = [
          item.description ?? "",
          item.crop?.name_en ?? "",
          item.crop?.name_bn ?? "",
          cropMeta?.name_en ?? "",
          cropMeta?.name_bn ?? "",
          item.location?.union_name_en ?? "",
          item.location?.union_name_bn ?? "",
          item.location?.upazila_name_en ?? "",
          item.location?.upazila_name_bn ?? "",
        ]
          .join(" ")
          .toLowerCase();

        if (!searchable.includes(q)) return false;
      }

      return true;
    });
  }, [listings, statusFilter, cropFilter, searchQuery, cropMap, categoryFilter]);

  // Posts per status (of the posts loaded on this page), shown on the status filter chips.
  const statusCounts = useMemo(() => {
    const counts: Partial<Record<"all" | ListingStatus, number>> = { all: listings.length };
    for (const status of LISTING_STATUSES) {
      if (status !== "all") counts[status] = 0;
    }
    for (const item of listings) {
      const status = item.status ?? "active";
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }, [listings]);

  async function handleCancelListing(listingId: string) {
    if (cancelling.current.has(listingId)) return;
    cancelling.current.add(listingId);
    setError("");
    setDeletingId(listingId);

    try {
      const answer = await farmerApi.cancelListing(listingId);
      setListings((prev) => {
        const previous = prev.find((item) => item.listing_id === listingId);
        return previous
          ? replaceListing(prev, cancelledVersion(previous, answer))
          : prev;
      });
    } catch (err) {
      setError(
        getApiErrorMessage(
          err,
          t("Could not cancel this post. Please try again."),
        ),
      );
    } finally {
      cancelling.current.delete(listingId);
      setDeletingId((current) => (current === listingId ? null : current));
    }
  }

  useListingCreated((created: ActiveListingItem) => {
    const cropMeta = cropMap.get(created.crop_id);
    const newRecord: FarmerListing = {
      ...created,
      farmer_id:
        created.farmer_id ||
        (authState.status === "authenticated" ? authState.user.user_id : ""),
      crop_id: created.crop_id,
      crop: created.crop ?? {
        crop_id: created.crop_id,
        name_en: created.crop_name_en ?? cropMeta?.name_en ?? "",
        name_bn: created.crop_name_bn ?? cropMeta?.name_bn ?? "",
        default_unit: cropMeta?.default_unit ?? created.selling_unit ?? "kg",
      },
      union_id: created.union_id ?? defaultUnionId,
      collection_point_id: created.collection_point_id ?? null,
      selling_unit: created.selling_unit ?? "kg",
      description: created.description ?? null,
      quantity_kg: created.quantity_kg,
      available_qty_kg: created.available_qty_kg,
      asking_price_per_kg: created.asking_price_per_kg,
      harvest_date: created.harvest_date ?? null,
      available_from: created.available_from ?? null,
      expires_at: created.expires_at ?? null,
      status: created.status ?? "Pending Review",
      is_available: created.is_available ?? true,
      created_at: created.created_at ?? new Date().toISOString(),
      photo_url: created.photos?.[0]?.url ?? created.photo_url ?? null,
      photos: created.photos ?? [],
      counts: created.counts ?? {
        open_threads: 0,
        pending_offers: 0,
        outstanding_samples: 0,
        confirmed_orders: 0,
      },
      reject_reason: null,
      reviewed_at: null,
      permissions: created.permissions ?? {
        can_edit: true,
        can_cancel: true,
      },
    };

    setListings((prev) => [newRecord, ...prev]);
    setTotalListings((prev) => prev + 1);
  });

  function handleResetFilters() {
    setStatusFilter("all");
    setCropFilter("");
    setSearchQuery("");
  }

  const total = Math.max(totalListings, listings.length);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Simple, clear top header */}
      <header className="space-y-4">
        <Link
          to="/"
          className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("Back to home")}
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              {t("My Crop Posts")}
            </h1>
            <p className="mt-1 text-base text-muted-foreground">
              {loading
                ? t("Loading your crop posts...")
                : `${t("Showing")} ${filteredListings.length.toLocaleString(locale)} ${t("of")} ${total.toLocaleString(locale)} ${t("posts")}`}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <Button
              type="button"
              size="lg"
              onClick={openNewListing}
              className="min-h-12 gap-2 rounded-xl px-5 text-base font-semibold"
            >
              <Plus className="size-5" aria-hidden />
              {t("Create a new post")}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={refreshing}
              onClick={() => void loadData(true)}
              className="min-h-12 gap-2 rounded-xl px-4 text-base font-semibold"
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden
              />
              {refreshing ? t("Updating...") : t("Refresh")}
            </Button>
          </div>
        </div>
      </header>

      <ListingsFilterBar
        statusFilter={statusFilter}
        onStatusChange={setStatusFilter}
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        cropFilter={cropFilter}
        onCropChange={setCropFilter}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        crops={crops}
        onResetFilters={handleResetFilters}
        statusCounts={loading ? undefined : statusCounts}
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-base font-medium text-destructive"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-80 animate-pulse rounded-2xl border bg-muted/40"
            />
          ))}
        </div>
      ) : filteredListings.length === 0 ? (
        listings.length === 0 ? (
          <div className="flex flex-col items-center justify-center space-y-4 rounded-2xl border-2 border-dashed bg-card p-8 text-center">
            <div className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Package className="size-7" aria-hidden />
            </div>
            <div className="max-w-md space-y-1">
              <h2 className="text-xl font-bold">
                {t("You have not posted any crops yet")}
              </h2>
              <p className="text-base text-muted-foreground">
                {t("Tap the button below to add your harvest and start receiving offers from buyers.")}
              </p>
            </div>
            <Button
              type="button"
              size="lg"
              onClick={openNewListing}
              className="min-h-12 gap-2 rounded-xl px-6 text-base font-semibold"
            >
              <Plus className="size-5" aria-hidden />
              {t("Create a new post")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center space-y-4 rounded-2xl border bg-card p-8 text-center">
            <h2 className="text-lg font-bold">
              {t("No crop posts match your filter")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("Tap below to see all of your crop posts again.")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={handleResetFilters}
              className="min-h-12 rounded-xl px-6 text-base font-semibold"
            >
              {t("Show all posts")}
            </Button>
          </div>
        )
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
    </div>
  );
}