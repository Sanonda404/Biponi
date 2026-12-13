import type { ReactNode } from "react";
import { MapPin } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { cropName, formatTaka, locationLabel } from "../../lib/marketplace-query";
import type { CropSummary, ListingLocation, ListingStatus, SellingUnit } from "../../lib/marketplace-types";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import { ListingPhoto } from "../buyer/ListingPhoto";
import { ListingDescription } from "./ListingDescription";
import { ListingStatusBadge } from "./ListingStatusBadge";

/** The fields both FarmerListing and the buyer's ListingCard have. */
export interface ListingSummary {
  crop: CropSummary;
  selling_unit?: SellingUnit | null;
  description?: string | null;
  asking_price_per_kg: string;
  available_qty_kg: string;
  status: ListingStatus | null;
  location: ListingLocation | null;
  photo_url: string | null;
}

/**
 * Compact listing summary: cover photo, crop name in the current language, status, price
 * per selling unit, quantity left, location and the start of the description. For farmer
 * "my listings" pages, confirmation steps and previews. `children` adds actions below.
 */
export function ListingSummaryCard({
  listing,
  children,
  className,
}: {
  listing: ListingSummary;
  children?: ReactNode;
  className?: string;
}) {
  const { t, language } = useLanguage();
  const name = cropName(listing.crop, language);
  const unit = unitOf(listing);
  const place = locationLabel(listing.location, language);
  return (
    <article className={cn("flex min-w-0 gap-3 rounded-lg border bg-card p-3", className)} aria-label={name}>
      <ListingPhoto
        url={listing.photo_url}
        alt={name}
        category={listing.crop.category}
        className="size-20 shrink-0 rounded-md [&_svg]:size-8"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="truncate font-display text-lg font-semibold">{name}</h3>
          <ListingStatusBadge status={listing.status} />
        </div>
        <p className="text-sm">
          <span className="font-semibold text-primary">{t(formatTaka(listing.asking_price_per_kg))}</span>{" "}
          <span className="text-xs text-muted-foreground">{t(perUnitLabel(unit))}</span>
          <span className="text-muted-foreground"> · </span>
          {t(formatQuantity(listing.available_qty_kg, unit))} {t("available")}
        </p>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <MapPin className="size-3.5 shrink-0" />
          <span className="truncate">{place || t("Location not set")}</span>
        </p>
        <ListingDescription text={listing.description} variant="short" />
        {children && <div className="flex flex-wrap gap-2 pt-1">{children}</div>}
      </div>
    </article>
  );
}
