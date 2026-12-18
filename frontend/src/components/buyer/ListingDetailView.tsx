import type { ReactNode } from "react";
import {
  ExternalLink,
  MapPin,
  Package,
  Sprout,
  Star,
  Warehouse,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { ProductDetailsList } from "../listing/ProductDetails";
import { DATE_LABELS, productGroupOf } from "../../lib/product-groups";
import { Skeleton } from "../ui/skeleton";
import {
  categoryLabel,
  cropName,
  formatDate,
  formatTaka,
  gradeLabel,
  isUpcoming,
  placeName,
} from "../../lib/marketplace-query";
import type { Coordinates, ListingDetail } from "../../lib/marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import { ListingDescription } from "../listing/ListingDescription";
import { ListingImageGallery } from "../listing/ListingImageGallery";
import { ListingStatusBadge } from "../listing/ListingStatusBadge";
import { PostMediaSection } from "../media/PostMediaSection";
import { ReputationDialog } from "../reviews/ReputationPanel";
import { TrustBadges } from "../reviews/TrustBadge";
import { SellerName } from "../verification/SellerBadge";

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

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

/**
 * Full listing information for buyers (presentational: data comes from GET /api/listings/{id}).
 * `actions` is the buying panel (offer, sample, history), supplied by the page.
 */
export function ListingDetailView({ listing, actions }: { listing: ListingDetail; actions?: ReactNode }) {
  const group = productGroupOf(listing.crop);
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const otherName = language === "bn" ? listing.crop.name_en : listing.crop.name_bn;
  const grade = gradeLabel(listing.grade);
  const place = listing.location;
  const point = listing.collection_point;
  const rating = listing.farmer.avg_rating ? Number(listing.farmer.avg_rating) : null;
  const unit = unitOf(listing);

  return (
    // Phones: photo, price, buying panel, details, farmer and place. Desktop: the buying panel sits
    // beside the photo (above the fold), farmer and place below the photo.
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <ListingImageGallery photos={listing.photos} alt={name} category={listing.crop.category} />
        <div className="mt-3">
          <PostMediaSection kind="listing" postId={listing.listing_id} title="Videos" hideWhenEmpty />
        </div>
      </div>

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div>
          <div className="flex flex-wrap gap-2 text-xs font-medium">
            <span className="rounded bg-secondary px-2.5 py-1 text-secondary-foreground">
              {t(categoryLabel(listing.crop.category))}
            </span>
            {listing.status && listing.status !== "active" && <ListingStatusBadge status={listing.status} />}
            {grade && <span className="rounded bg-primary px-2.5 py-1 text-primary-foreground">{t(grade)}</span>}
            {isUpcoming(listing.available_from) && (
              <span className="rounded bg-accent px-2.5 py-1 text-accent-foreground">
                {t("Upcoming harvest")}
              </span>
            )}
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{name}</h1>
          {otherName && otherName !== name && <p className="text-sm text-muted-foreground">{otherName}</p>}
          <p className="mt-2 text-3xl font-semibold text-primary">
            {t(formatTaka(listing.asking_price_per_kg))}
            <span className="text-sm font-normal text-muted-foreground"> {t(perUnitLabel(unit))}</span>
          </p>
        </div>


        {actions}

        {listing.description && (
          <section aria-label={t("Description")} className="rounded-lg border bg-card p-4">
            <h2 className="mb-1 text-sm font-semibold">{t(group === "crops" ? "About this harvest" : "About this product")}</h2>
            <ListingDescription text={listing.description} />
          </section>
        )}

        {listing.product_details && (
          <section aria-label={t("Product details")} className="rounded-lg border bg-card p-4">
            <h2 className="mb-2 text-sm font-semibold">{t("Product details")}</h2>
            <ProductDetailsList group={group} details={listing.product_details} />
          </section>
        )}

        <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4">
          <Fact label={t("Available now")} value={t(formatQuantity(listing.available_qty_kg, unit))} />
          <Fact label={t(group === "crops" ? "Total harvest" : "Total quantity")} value={t(formatQuantity(listing.quantity_kg, unit))} />
          <Fact label={t("Selling unit")} value={t(unit === "piece" ? "By the piece" : "By the kg")} />
          <Fact label={t(DATE_LABELS[group])} value={listing.harvest_date ? t(formatDate(listing.harvest_date)) : t("Not specified")} />
          <Fact label={t("Quality grade")} value={grade ? t(grade) : t("Not specified")} />
          {listing.available_from && (
            <Fact label={t("Available from")} value={t(formatDate(listing.available_from))} />
          )}
          {listing.created_at && <Fact label={t("Listed on")} value={t(formatDate(listing.created_at))} />}
          {listing.expires_at && <Fact label={t("Offer ends")} value={t(formatDate(listing.expires_at))} />}
        </dl>
      </div>

      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-2">
        <Panel title={t(listing.farmer.seller_type === "farm" ? "Seller" : "Farmer")} icon={<Sprout className="size-4" />}>
          <SellerName seller={listing.farmer} />
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {rating !== null && Number.isFinite(rating) && (
              <span className="flex items-center gap-1">
                <Star className="size-3.5 fill-current text-amber-500" />
                {t(rating.toFixed(1))} / {t(5)}
              </span>
            )}
            {/* Milestone 7: number of reviews, opening the farmer's reviews (checked by the backend) */}
            <ReputationDialog
              subject={{ kind: "listing", listing_id: listing.listing_id }}
              name={listing.farmer.full_name}
              count={listing.farmer.review_count}
            />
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
          {listing.farmer.community_badges && listing.farmer.community_badges.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <TrustBadges badges={listing.farmer.community_badges} />
            </div>
          )}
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
