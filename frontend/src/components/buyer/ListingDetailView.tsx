import { useState, type ReactNode } from "react";
import {
  BadgeCheck,
  ExternalLink,
  Info,
  MapPin,
  Package,
  Sprout,
  Star,
  Warehouse,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";
import {
  categoryLabel,
  cropName,
  formatDate,
  formatKg,
  formatTaka,
  gradeLabel,
  isUpcoming,
  placeName,
} from "../../lib/marketplace-query";
import type { Coordinates, ListingDetail, ListingPhoto as Photo } from "../../lib/marketplace-types";
import { ListingPhoto } from "./ListingPhoto";

const mapUrl = ({ lat, lng }: Coordinates) =>
  `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;

function MapLink({ coordinates }: { coordinates: Coordinates }) {
  const { t } = useLanguage();
  return (
    <a
      href={mapUrl(coordinates)}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
    >
      <ExternalLink className="size-3.5" />
      {t("Open in map")}
    </a>
  );
}

function Panel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-primary">{icon}</span>
        {title}
      </h2>
      <div className="mt-2 text-sm">{children}</div>
    </section>
  );
}

function Gallery({ photos, alt, listing }: { photos: Photo[]; alt: string; listing: ListingDetail }) {
  const { t } = useLanguage();
  const [index, setIndex] = useState(0);
  const current = photos[index] ?? null;

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border bg-card">
        {current?.media_type === "video" ? (
          <video src={current.url} controls preload="metadata" className="aspect-4/3 w-full bg-black object-contain">
            <track kind="captions" />
          </video>
        ) : (
          <ListingPhoto
            url={current?.url ?? null}
            alt={alt}
            category={listing.crop.category}
            className="aspect-4/3 w-full"
          />
        )}
      </div>
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={t("Listing photos")}>
          {photos.map((photo, i) => (
            <button
              key={photo.media_id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={t(`Show photo ${i + 1}`)}
              aria-pressed={i === index}
              className={cn(
                "size-16 shrink-0 overflow-hidden rounded-md border-2",
                i === index ? "border-primary" : "border-transparent",
              )}
            >
              {photo.media_type === "video" ? (
                <span className="flex size-full items-center justify-center bg-muted text-xs">{t("Video")}</span>
              ) : (
                <ListingPhoto url={photo.url} alt="" category={listing.crop.category} className="size-full [&_svg]:size-6" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

/** Full listing information for buyers (presentational: data comes from GET /api/listings/{id}). */
export function ListingDetailView({ listing }: { listing: ListingDetail }) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const otherName = language === "bn" ? listing.crop.name_en : listing.crop.name_bn;
  const grade = gradeLabel(listing.grade);
  const place = listing.location;
  const point = listing.collection_point;
  const rating = listing.farmer.avg_rating ? Number(listing.farmer.avg_rating) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <Gallery photos={listing.photos} alt={name} listing={listing} />

      <div className="min-w-0 space-y-5">
        <div>
          <div className="flex flex-wrap gap-2 text-xs font-medium">
            <span className="rounded bg-secondary px-2.5 py-1 text-secondary-foreground">
              {t(categoryLabel(listing.crop.category))}
            </span>
            {grade && <span className="rounded bg-primary px-2.5 py-1 text-primary-foreground">{t(grade)}</span>}
            {isUpcoming(listing.available_from) && (
              <span className="rounded bg-accent px-2.5 py-1 text-accent-foreground">
                {t("Upcoming harvest")}
              </span>
            )}
          </div>
          <h1 className="mt-3 font-display text-3xl font-bold sm:text-4xl">{name}</h1>
          {otherName && otherName !== name && <p className="text-sm text-muted-foreground">{otherName}</p>}
          <p className="mt-3 text-3xl font-semibold text-primary">
            {t(formatTaka(listing.asking_price_per_kg))}
            <span className="text-sm font-normal text-muted-foreground"> {t("per kg")}</span>
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4">
          <Fact label={t("Available now")} value={t(formatKg(listing.available_qty_kg))} />
          <Fact label={t("Total harvest")} value={t(formatKg(listing.quantity_kg))} />
          <Fact label={t("Harvest date")} value={listing.harvest_date ? t(formatDate(listing.harvest_date)) : t("Not specified")} />
          <Fact label={t("Quality grade")} value={grade ? t(grade) : t("Not specified")} />
          {listing.available_from && (
            <Fact label={t("Available from")} value={t(formatDate(listing.available_from))} />
          )}
          {listing.created_at && <Fact label={t("Listed on")} value={t(formatDate(listing.created_at))} />}
          {listing.expires_at && <Fact label={t("Offer ends")} value={t(formatDate(listing.expires_at))} />}
        </dl>

        <Panel title={t("Farmer")} icon={<Sprout className="size-4" />}>
          <p className="flex items-center gap-1.5 font-semibold">
            {listing.farmer.full_name}
            {listing.farmer.is_verified && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                <BadgeCheck className="size-4" />
                {t("Verified farmer")}
              </span>
            )}
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {rating !== null && Number.isFinite(rating) && (
              <span className="flex items-center gap-1">
                <Star className="size-3.5 fill-current text-amber-500" />
                {t(rating.toFixed(1))} / {t(5)}
              </span>
            )}
            {listing.farmer.member_since && (
              <span>
                {t("Member since")} {t(formatDate(listing.farmer.member_since))}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Package className="size-3.5" />
              {t(`${listing.farmer.active_listings} active listings`)}
            </span>
          </div>
        </Panel>

        <Panel title={t("Location")} icon={<MapPin className="size-4" />}>
          {place ? (
            <dl className="grid gap-2 sm:grid-cols-3">
              {place.district && <Fact label={t("District")} value={placeName(place.district, language)} />}
              {place.upazila && <Fact label={t("Upazila")} value={placeName(place.upazila, language)} />}
              {place.union && <Fact label={t("Union")} value={placeName(place.union, language)} />}
            </dl>
          ) : (
            <p className="text-muted-foreground">{t("The farmer has not set a location for this listing.")}</p>
          )}
          {listing.coordinates && <MapLink coordinates={listing.coordinates} />}
        </Panel>

        {point && (
          <Panel title={t("Collection point")} icon={<Warehouse className="size-4" />}>
            <p className="font-semibold">{point.name}</p>
            <p className="text-muted-foreground">
              {[point.union ? placeName(point.union, language) : null, point.is_active === false ? t("Currently closed") : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {point.coordinates && <MapLink coordinates={point.coordinates} />}
          </Panel>
        )}

        <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          {t("Ordering and price negotiation are coming soon. For now, use these details to compare harvests.")}
        </p>
      </div>
    </div>
  );
}

export function ListingDetailSkeleton() {
  const { t } = useLanguage();
  return (
    <div role="status" aria-busy="true" aria-label={t("Loading listing…")} className="grid gap-6 lg:grid-cols-2">
      <Skeleton className="aspect-4/3 w-full" />
      <div className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-9 w-1/3" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
