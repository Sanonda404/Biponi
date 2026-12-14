import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, CalendarDays, Clock, MapPin, Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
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
import { ReputationInline } from "../reviews/ReputationInline";

/**
 * One listing in the marketplace grid. The whole card is the target (the "View details" link
 * stretches over it), so there is one link per card for keyboards and screen readers.
 */
export function ListingCard({ listing, returnState }: { listing: ListingCardData; returnState?: ReturnState }) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const place = locationLabel(listing.location, language);
  const grade = gradeLabel(listing.grade);
  const unit = unitOf(listing);

  return (
    <article
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card transition-colors focus-within:border-primary hover:border-primary/50"
      data-testid="listing-card"
    >
      <div className="relative">
        <ListingPhoto
          url={listing.photo_url}
          alt={name}
          category={listing.crop.category}
          className="aspect-[2/1] w-full [&_svg]:size-10"
        />
        <span className="absolute left-2.5 top-2.5 rounded bg-card px-2 py-0.5 text-xs font-medium">
          {t(categoryLabel(listing.crop.category))}
        </span>
        {listing.status && listing.status !== "active" && (
          <ListingStatusBadge status={listing.status} className="absolute bottom-2.5 right-2.5" />
        )}
        {grade && (
          <span className="absolute right-2.5 top-2.5 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
            {t(grade)}
          </span>
        )}
        {isUpcoming(listing.available_from) && (
          <span className="absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
            <Clock className="size-3.5" />
            {t("Available from")} {t(formatDate(listing.available_from))}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-lg font-semibold leading-tight">{name}</h3>
            <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <Sprout className="size-3.5 shrink-0" />
              <span className="truncate">{listing.farmer.full_name}</span>
              {listing.farmer.is_verified && (
                <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-label={t("Verified farmer")} />
              )}
            </p>
            {/* Milestone 7: the whole card is a link, so the badge explanation is its description */}
            <ReputationInline
              className="mt-1"
              average={listing.farmer.avg_rating}
              count={listing.farmer.review_count}
              badges={listing.farmer.community_badges}
              interactive={false}
            />
          </div>
          <p className="shrink-0 text-right text-lg font-semibold leading-tight text-primary">
            {t(formatTaka(listing.asking_price_per_kg))}
            <span className="block text-xs font-normal text-muted-foreground">{t(perUnitLabel(unit))}</span>
          </p>
        </div>

        <p className="text-sm font-medium">
          {t(formatQuantity(listing.available_qty_kg, unit))} {t("available")}
        </p>

        <ListingDescription text={listing.description} variant="short" />

        <div className="mt-auto flex flex-wrap gap-x-3 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">{place || t("Location not set")}</span>
          </span>
          {listing.harvest_date && (
            <span className="flex items-center gap-1">
              <CalendarDays className="size-3.5 shrink-0" />
              {t("Harvested")} {t(formatDate(listing.harvest_date))}
            </span>
          )}
        </div>

        <Link
          to={listingPath(listing.listing_id)}
          state={returnState}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary after:absolute after:inset-0 after:content-[''] focus-visible:outline-none group-hover:underline"
        >
          {t("View details")}
          <ArrowRight className="size-4" />
        </Link>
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
