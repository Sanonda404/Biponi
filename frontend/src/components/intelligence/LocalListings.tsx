import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, CalendarDays, MapPin, PackageOpen, Sprout, Tag } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ErrorNotice, ListingGridSkeleton, Notice } from "../buyer/ListingResults";
import { ListingPhoto } from "../buyer/ListingPhoto";
import { PaginationBar } from "../buyer/PaginationBar";
import { ListingStatusBadge } from "../listing/ListingStatusBadge";
import type { Resource } from "../../hooks/use-api-resource";
import { formatDate, formatTaka, listingPath, locationLabel, SORTS } from "../../lib/marketplace-query";
import type { ListingCard, ListingPage, ListingSort } from "../../lib/marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";

/**
 * One marketplace listing near the selected area. Buyers get the marketplace's own
 * "View details" and "Make an offer" (the listing page opens the offer form); farmers see
 * the market without buying actions. Same data as the marketplace cards: no second market.
 */
export function LocalListingCard({ listing, canBuy }: { listing: ListingCard; canBuy: boolean }) {
  const { t, language } = useLanguage();
  const unit = unitOf(listing);
  const primary = language === "bn" ? listing.crop.name_bn : listing.crop.name_en;
  const secondary = language === "bn" ? listing.crop.name_en : listing.crop.name_bn;
  const place = locationLabel(listing.location, language);
  const posted = listing.harvest_date ?? listing.created_at;

  return (
    <article className="fade-up flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-md">
      <div className="relative">
        <ListingPhoto url={listing.photo_url} alt={primary} category={listing.crop.category} className="aspect-16/10 w-full" />
        <ListingStatusBadge status={listing.status ?? "active"} className="absolute bottom-3 right-3" />
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div className="min-w-0">
          <h3 className="truncate font-display text-lg font-semibold">{primary}</h3>
          <p className="truncate text-sm text-muted-foreground">{secondary}</p>
          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Sprout className="size-3.5 shrink-0" />
            <span className="truncate">{listing.farmer.full_name}</span>
            {listing.farmer.is_verified && <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-label={t("Verified farmer")} />}
          </p>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-lg font-semibold text-primary">
            {t(formatTaka(listing.asking_price_per_kg))}
            <span className="text-xs font-normal text-muted-foreground"> {t(perUnitLabel(unit))}</span>
          </p>
          <p className="text-sm font-medium">
            {t(formatQuantity(listing.available_qty_kg, unit))} {t("available")}
          </p>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-y py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5" />
            {place || t("Location not set")}
          </span>
          {posted && (
            <span className="flex items-center gap-1">
              <CalendarDays className="size-3.5" />
              {t(listing.harvest_date ? "Harvested" : "Listed")} {t(formatDate(posted))}
            </span>
          )}
        </div>
        {canBuy ? (
          <div className="mt-auto grid grid-cols-2 gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={listingPath(listing.listing_id)}>
                {t("View details")}
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link to={listingPath(listing.listing_id)} state={{ offer: true }}>
                <Tag />
                {t("Make an offer")}
              </Link>
            </Button>
          </div>
        ) : (
          <p className="mt-auto text-xs text-muted-foreground">{t("Buyers can view and make offers on this listing.")}</p>
        )}
      </div>
    </article>
  );
}

export function LocalListings({
  state,
  canBuy,
  areaName,
  cropName,
  sort,
  onSort,
  onPage,
  onRetry,
}: {
  state: Resource<ListingPage>;
  canBuy: boolean;
  areaName: string;
  cropName: string;
  sort: ListingSort;
  onSort: (sort: ListingSort) => void;
  onPage: (page: number) => void;
  onRetry: () => void;
}) {
  const { t } = useLanguage();
  return (
    <section aria-labelledby="local-listings-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="local-listings-title" className="font-display text-2xl font-semibold">
            {t("Listings in this area")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {cropName} · {areaName} · {t("available to buy now")}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="shrink-0 text-muted-foreground">{t("Sort by")}</span>
          <select
            value={sort}
            onChange={(event) => onSort(event.target.value as ListingSort)}
            className="rounded-md border bg-background px-2.5 py-1.5 text-sm"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {t(s.label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {state.status === "loading" && <ListingGridSkeleton count={4} />}
      {state.status === "error" && <ErrorNotice error={state.error} onRetry={onRetry} title="Could not load listings" />}
      {state.status === "success" &&
        (state.data.items.length === 0 ? (
          <Notice icon={<PackageOpen className="size-10" />} title={t("No listings here right now")}>
            {t("Try a wider area or another crop.")}
          </Notice>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {state.data.items.map((listing) => (
                <LocalListingCard key={listing.listing_id} listing={listing} canBuy={canBuy} />
              ))}
            </div>
            <PaginationBar
              page={state.data.page}
              pages={state.data.pages}
              pageSize={state.data.page_size}
              total={state.data.total}
              onPage={onPage}
            />
          </>
        ))}
    </section>
  );
}
