import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, CalendarDays, Clock, Hourglass, MapPin, Sprout } from "lucide-react";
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
import { ListingPhotoSlider } from "./ListingPhotoSlider";
import { ReputationInline } from "../reviews/ReputationInline";

export const ListingCard = memo(function ListingCard({
  listing,
  returnState,
}: {
  listing: ListingCardData;
  returnState?: ReturnState;
}) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const place = locationLabel(listing.location, language);
  const grade = gradeLabel(listing.grade);
  const unit = unitOf(listing);

  return (
    <article
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card shadow-2xs transition-all focus-within:border-primary hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md"
      data-testid="listing-card"
    >
      <div className="relative">
        <ListingPhotoSlider
          coverUrl={listing.photo_url}
          photos={listing.photos}
          alt={name}
          category={listing.crop.category}
          className="aspect-[4/3] w-full [&_svg]:size-10"
        />
        <span className="pointer-events-none absolute left-2.5 top-2.5 z-10 rounded-md bg-card/95 px-2 py-0.5 text-xs font-medium shadow-2xs backdrop-blur-xs">
          {t(categoryLabel(listing.crop.category))}
        </span>
        {grade && (
          <span className="pointer-events-none absolute right-2.5 top-2.5 z-10 rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground shadow-2xs">
            {t(grade)}
          </span>
        )}
        {listing.status && listing.status !== "active" && (
          <ListingStatusBadge status={listing.status} className="pointer-events-none absolute bottom-2.5 right-2.5 z-10" />
        )}
        {isUpcoming(listing.available_from) && (
          <span className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
            <Clock className="size-3.5" />
            {t("Available from")} {t(formatDate(listing.available_from))}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-lg font-bold leading-tight">{name}</h3>
            <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <Sprout className="size-3.5 shrink-0 text-primary" />
              <span className="truncate font-medium text-foreground/90">{listing.farmer.full_name}</span>
              {listing.farmer.is_verified && (
                <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-label={t("Verified farmer")} />
              )}
            </p>
            <ReputationInline
              className="mt-1"
              average={listing.farmer.avg_rating}
              count={listing.farmer.review_count}
              badges={listing.farmer.community_badges}
              interactive={false}
            />
          </div>

          <div className="shrink-0 rounded-lg bg-primary/8 px-2.5 py-1.5 text-right">
            <p className="font-display text-lg font-bold leading-none text-primary">
              {t(formatTaka(listing.asking_price_per_kg))}
            </p>
            <span className="mt-0.5 block text-[11px] font-medium text-muted-foreground">
              {t(perUnitLabel(unit))}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-secondary/45 px-2.5 py-1.5 text-xs">
          <span className="font-semibold text-foreground">
            {t(formatQuantity(listing.available_qty_kg, unit))} {t("available")}
          </span>
          {listing.expires_at && (
            <span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
              <Hourglass className="size-3 shrink-0" />
              {t("Expires")} {t(formatDate(listing.expires_at))}
            </span>
          )}
        </div>

        <ListingDescription text={listing.description} variant="short" />

        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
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

        <div className="flex items-center justify-between pt-1">
          <Link
            to={listingPath(listing.listing_id)}
            state={returnState}
            className="inline-flex w-full items-center justify-between rounded-lg bg-primary/10 px-3 py-2 text-sm font-semibold text-primary transition-colors after:absolute after:inset-0 after:content-[''] focus-visible:outline-none group-hover:bg-primary group-hover:text-primary-foreground"
          >
            <span>{t("View & buy")}</span>
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </article>
  );
});

export const ListingTile = memo(function ListingTile({
  listing,
  returnState,
}: {
  listing: ListingCardData;
  returnState?: ReturnState;
}) {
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
});