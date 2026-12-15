import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Package, Plus, RefreshCw } from "lucide-react";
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
import { ListingsFilterBar } from "../components/farmer/listings/ListingsFilterBar";
import { ListingItemCard } from "../components/farmer/listings/ListingItemCard";
import { cancelledVersion, replaceListing } from "../lib/farmer-listings";
import { PageHeader } from "../components/kit/PageHeader";
import { EmptyState, SkeletonCards } from "../components/kit/States";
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

  // Listings with a cancellation in flight: a second click never sends a second request.
  const cancelling = useRef(new Set<string>());
  const [error, setError] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState<"all" | ListingStatus>("all");
  const [cropFilter, setCropFilter] = useState("");
  const [unionFilter, setUnionFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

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
      setError(getApiErrorMessage(err, t("Failed to load listings.")));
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
          item.description ?? "",
          item.crop?.name_en ?? "",
          item.crop?.name_bn ?? "",
          cropMeta?.name_en ?? "",
          cropMeta?.name_bn ?? "",
          item.location?.union_name_en ?? "",
          item.location?.union_name_bn ?? "",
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
          t("Failed to cancel the listing. Please try again."),
        ),
      );
    } finally {
      cancelling.current.delete(listingId);
      setDeletingId((current) => (current === listingId ? null : current));
    }
  }

  // A listing created from the shell's "New listing" form joins the list straight away.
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
      status: created.status ?? "active",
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
    setUnionFilter("");
    setSearchQuery("");
  }

  const total = Math.max(totalListings, listings.length);

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-8 lg:space-y-6 lg:px-8">
      <PageHeader
        back={{ to: "/", label: "Back to dashboard" }}
        eyebrow={t("Listings Management")}
        title={t("All Listings")}
        description={
          loading
            ? undefined
            : `${t("Showing")} ${filteredListings.length.toLocaleString(locale)} ${t("of")} ${total.toLocaleString(locale)} ${t("listings")}`
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void loadData(true)}
            >
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
              {refreshing ? t("Refreshing...") : t("Refresh")}
            </Button>
          </>
        }
      />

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
        <SkeletonCards count={6} className="lg:grid-cols-3" />
      ) : filteredListings.length === 0 ? (
        listings.length === 0 ? (
          <EmptyState
            icon={<Package />}
            title={t("No listings yet")}
            body={t("List a harvest and buyers across Bangladesh can send you offers.")}
            action={
              <Button type="button" onClick={openNewListing}>
                <Plus className="size-4" aria-hidden />
                {t("New listing")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t("No listings match your current filters.")}
            action={
              <Button type="button" variant="outline" onClick={handleResetFilters}>
                {t("Reset filters")}
              </Button>
            }
          />
        )
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {filteredListings.map((listing, index) => (
            <div
              key={listing.listing_id}
              className="animate-rise-in [animation-fill-mode:both]"
              style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
            >
              <ListingItemCard
                listing={listing}
                cropMeta={cropMap.get(listing.crop_id)}
                deletingId={deletingId}
                onDelete={handleCancelListing}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
