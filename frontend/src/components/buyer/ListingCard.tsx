import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, CalendarDays, Clock, MapPin, Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  categoryLabel,
  cropName,
  formatDate,
  formatTaka,
  gradeLabel,
  isUpcoming,
  listingPath,
  locationLabel,
  type ReturnState,
} from "../../lib/marketplace-query";
import type { ListingCard as ListingCardData } from "../../lib/marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import { ListingDescription } from "../listing/ListingDescription";
import { ListingStatusBadge } from "../listing/ListingStatusBadge";
import { ListingPhoto } from "./ListingPhoto";

export function ListingCard({ listing, returnState }: { listing: ListingCardData; returnState?: ReturnState }) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const place = locationLabel(listing.location, language);
  const grade = gradeLabel(listing.grade);
  const unit = unitOf(listing);

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card" data-testid="listing-card">
      <div className="relative">
        <ListingPhoto
          url={listing.photo_url}
          alt={name}
          category={listing.crop.category}
          className="aspect-16/10 w-full"
        />
        <span className="absolute left-3 top-3 rounded bg-card px-2.5 py-1 text-xs font-medium">
          {t(categoryLabel(listing.crop.category))}
        </span>
        {listing.status && listing.status !== "active" && (
          <ListingStatusBadge status={listing.status} className="absolute bottom-3 right-3" />
        )}
        {grade && (
          <span className="absolute right-3 top-3 rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground">
            {t(grade)}
          </span>
        )}
        {isUpcoming(listing.available_from) && (
          <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded bg-accent px-2 py-1 text-xs font-medium text-accent-foreground">
            <Clock className="size-3.5" />
            {t("Available from")} {t(formatDate(listing.available_from))}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0">
          <h3 className="truncate font-display text-xl font-semibold">{name}</h3>
          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Sprout className="size-3.5 shrink-0" />
            <span className="truncate">{listing.farmer.full_name}</span>
            {listing.farmer.is_verified && (
              <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-label={t("Verified farmer")} />
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-xl font-semibold text-primary">
            {t(formatTaka(listing.asking_price_per_kg))}
            <span className="text-xs font-normal text-muted-foreground"> {t(perUnitLabel(unit))}</span>
          </p>
          <p className="text-sm font-medium">
            {t(formatQuantity(listing.available_qty_kg, unit))} {t("available")}
          </p>
        </div>

        <ListingDescription text={listing.description} variant="short" />

        <div className="flex flex-wrap gap-x-3 gap-y-1 border-y py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5" />
            {place || t("Location not set")}
          </span>
          {listing.harvest_date && (
            <span className="flex items-center gap-1">
              <CalendarDays className="size-3.5" />
              {t("Harvested")} {t(formatDate(listing.harvest_date))}
            </span>
          )}
        </div>

        <Button asChild className="mt-auto w-full">
          <Link to={listingPath(listing.listing_id)} state={returnState}>
            {t("View details")}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </article>
  );
}

/** Small horizontal tile for the "Recently added" and "Near you" strips. */
export function ListingTile({ listing, returnState }: { listing: ListingCardData; returnState?: ReturnState }) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const place = locationLabel(listing.location, language);
  return (
    <Link
      to={listingPath(listing.listing_id)}
      state={returnState}
      className="flex min-w-0 items-center gap-3 rounded-lg border bg-card p-2.5 transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ListingPhoto
        url={listing.photo_url}
        alt={name}
        category={listing.crop.category}
        className="size-16 shrink-0 rounded-md [&_svg]:size-7"
      />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{name}</span>
        <span className="block text-sm font-medium text-primary">
          {t(formatTaka(listing.asking_price_per_kg))}{" "}
          <span className="text-xs text-muted-foreground">{t(perUnitLabel(unitOf(listing)))}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {place || listing.farmer.full_name}
        </span>
      </span>
    </Link>
  );
}
