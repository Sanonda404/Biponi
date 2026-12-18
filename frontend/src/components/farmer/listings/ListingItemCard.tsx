import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Calendar,
  ImageIcon,
  Loader2,
  MapPin,
  Video,
} from "lucide-react";
import { ListingPhoto } from "../../buyer/ListingPhoto";
import { mediaCounts, reviewCover } from "../../../lib/listing-review-format";
import { useLanguage } from "../../../components/language-context";
import { Button } from "../../../components/ui/button";
import {
  getFriendlyListingStatus,
  isCancelled,
  perUnitText,
  quantityText,
} from "../../../lib/farmer-listings";
import type { Crop, FarmerListing, ListingStatus } from "../../../types/farmer";
import { formatLongDate } from "../../../lib/farmer-listings";
interface ListingItemCardProps {
  listing: FarmerListing;
  cropMeta?: Crop;
  deletingId: string | null;
  onDelete: (listingId: string) => Promise<void>;
}

function formatLocationLabel(
  listing: FarmerListing,
  language: string,
): string | null {
  const loc = listing.location;
  if (!loc) return null;

  const isBn = language === "bn";
  const parts = [
    isBn
      ? loc.union_name_bn || loc.union_name_en
      : loc.union_name_en || loc.union_name_bn,
    isBn
      ? loc.upazila_name_bn || loc.upazila_name_en
      : loc.upazila_name_en || loc.upazila_name_bn,
    isBn
      ? loc.district_name_bn || loc.district_name_en
      : loc.district_name_en || loc.district_name_bn,
  ].filter((part): part is string => Boolean(part && part.trim()));

  return parts.length > 0 ? parts.join(", ") : null;
}

export function ListingItemCard({
  listing,
  cropMeta,
  deletingId,
  onDelete,
}: ListingItemCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const [confirming, setConfirming] = useState(false);

  const isDeleting = deletingId === listing.listing_id;
  const status: ListingStatus = listing.status ?? "active";
  const friendlyStatus = getFriendlyListingStatus(status);

  const cropBn = listing.crop?.name_bn ?? cropMeta?.name_bn ?? t("Product");
  const cropEn = listing.crop?.name_en ?? cropMeta?.name_en ?? t("Product");
  const primaryCrop = language === "bn" ? cropBn : cropEn;
  const secondaryCrop = language === "bn" ? cropEn : cropBn;

  // The same media buyers see: the server's cover photo (never a video), then the counts.
  const coverUrl = reviewCover(listing);
  const counts = mediaCounts(listing);
  const photoCount = counts.photos || (coverUrl ? 1 : 0);
  const videoCount = counts.videos;
  const locationLabel = formatLocationLabel(listing, language);

  const cancelled = isCancelled(listing);
  const canCancel = listing.permissions?.can_cancel ?? !cancelled;
  const price = Number(listing.asking_price_per_kg);
  const detailsPath = `/listings/${listing.listing_id}`;

  const formattedHarvestDate = formatLongDate(listing.harvest_date, language);
  const formattedExpiresDate = formatLongDate(listing.expires_at, language);

  async function handleConfirmDelete() {
    if (isDeleting) return;
    await onDelete(listing.listing_id);
    setConfirming(false);
  }

  return (
    <article className="flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-border bg-card shadow-xs transition hover:border-primary/50">
      <div className="space-y-4 p-5">
        {/* Photo */}
        <Link to={detailsPath} className="block focus-visible:outline-none">
          {coverUrl || videoCount > 0 ? (
            <div className="relative -mx-5 -mt-5 mb-2 h-44 overflow-hidden border-b bg-muted/30">
              {/* Falls back to the crop's icon when the photo is missing or fails to load. */}
              <ListingPhoto
                url={coverUrl}
                alt={primaryCrop}
                category={listing.crop?.category ?? cropMeta?.category}
                className="h-full w-full"
              />
              {(photoCount > 1 || videoCount > 0) && (
                <span className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                  {photoCount > 1 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-background/95 px-3 py-1 text-xs font-semibold text-foreground shadow-xs">
                      <ImageIcon className="size-3.5" aria-hidden />
                      {t(String(photoCount))} {t("photos")}
                    </span>
                  )}
                  {videoCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-background/95 px-3 py-1 text-xs font-semibold text-foreground shadow-xs">
                      <Video className="size-3.5" aria-hidden />
                      {t(String(videoCount))} {t(videoCount === 1 ? "video" : "videos")}
                    </span>
                  )}
                </span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-dashed bg-muted/30 px-3.5 py-2.5 text-xs font-medium text-muted-foreground">
              <ImageIcon className="size-4 shrink-0" aria-hidden />
              <span>{t("No photo added yet")}</span>
            </div>
          )}
        </Link>

        {/* Crop title */}
        <div>
          <Link
            to={detailsPath}
            className="text-xl font-bold leading-snug text-foreground hover:text-primary hover:underline"
          >
            {primaryCrop}
          </Link>
          {secondaryCrop && secondaryCrop !== primaryCrop && (
            <p className="text-sm text-muted-foreground">{secondaryCrop}</p>
          )}
        </div>

        {/* Plain-English status explanation box */}
        <div
          className={`space-y-1 rounded-xl border p-3.5 ${friendlyStatus.panelClass}`}
        >
          <p className="text-sm font-bold">{t(friendlyStatus.label)}</p>
          <p className="text-xs leading-relaxed opacity-90">
            {t(friendlyStatus.explanation)}
          </p>

          {status === "rejected" && listing.reject_reason && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-background/90 p-2.5 text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div>
                <p className="font-bold">{t("Agent's reason:")}</p>
                <p className="mt-0.5">{listing.reject_reason}</p>
              </div>
            </div>
          )}
        </div>

        {/* Price & quantity in plain words */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/30 p-3.5">
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              {t("Your price")}
            </p>
            <p className="mt-0.5 text-lg font-bold text-primary">
              ৳
              {Number.isFinite(price)
                ? price.toLocaleString(locale)
                : listing.asking_price_per_kg}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(perUnitText(listing))}
            </p>
          </div>

          <div className="border-l pl-3">
            <p className="text-xs font-medium text-muted-foreground">
              {t("Left to sell")}
            </p>
            <p className="mt-0.5 text-lg font-bold text-foreground">
              {t(quantityText(listing.available_qty_kg, listing))}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("Out of")} {t(quantityText(listing.quantity_kg, listing))}
            </p>
          </div>
        </div>

        {/* Location & Dates */}
        <div className="space-y-1.5 text-sm text-muted-foreground">
          {locationLabel && (
            <p className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
              <span>{locationLabel}</span>
            </p>
          )}
          {formattedHarvestDate && (
            <p className="flex items-center gap-2">
              <Calendar className="size-4 shrink-0" aria-hidden />
              <span>
                {t("Harvest date")}: {formattedHarvestDate}
              </span>
            </p>
          )}
          {formattedExpiresDate && (
            <p className="flex items-center gap-2">
              <Calendar className="size-4 shrink-0" aria-hidden />
              <span>
                {t("Available until")}: {formattedExpiresDate}
              </span>
            </p>
          )}
        </div>
      </div>

      {/* Large, clear actions */}
      <div className="space-y-2.5 border-t bg-muted/20 p-4">
        <Link to={detailsPath} className="block">
          <Button
            type="button"
            size="lg"
            className="min-h-12 w-full justify-between rounded-xl text-base font-semibold"
          >
            <span>{t("Open post details")}</span>
            <ArrowRight className="size-5" aria-hidden />
          </Button>
        </Link>

        {canCancel && !cancelled && (
          <>
            {!confirming ? (
              <Button
                type="button"
                variant="outline"
                disabled={isDeleting}
                onClick={() => setConfirming(true)}
                className="min-h-11 w-full rounded-xl text-sm font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Ban className="size-4" aria-hidden />
                {t("Cancel this post")}
              </Button>
            ) : (
              <div className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                <p className="text-center text-sm font-semibold text-destructive">
                  {t("Are you sure you want to cancel this post?")}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isDeleting}
                    onClick={() => setConfirming(false)}
                    className="min-h-11 rounded-xl font-semibold"
                  >
                    {t("No, keep it")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={isDeleting}
                    onClick={() => void handleConfirmDelete()}
                    className="min-h-11 rounded-xl font-semibold"
                  >
                    {isDeleting && (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    )}
                    {t("Yes, cancel")}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}