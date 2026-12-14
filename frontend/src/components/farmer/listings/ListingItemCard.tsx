import { useState } from "react";
import { Ban, Calendar, ImageIcon, Loader2, MapPin, Scale } from "lucide-react";
import { useLanguage } from "../../../components/language-context";
import { Button } from "../../../components/ui/button";
import { isCancelled, perUnitText, quantityText } from "../../../lib/farmer-listings";
import type { Crop, FarmerListing, ListingStatus } from "../../../types/farmer";

interface ListingItemCardProps {
  listing: FarmerListing;
  cropMeta?: Crop;
  deletingId: string | null;
  /** Cancels the listing (the server keeps it, with its history, as "cancelled"). */
  onDelete: (listingId: string) => Promise<void>;
}

const STATUS_STYLES: Record<ListingStatus, string> = {
  active:
    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  reserved:
    "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  sold: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  expired: "bg-muted text-muted-foreground border-border",
  cancelled: "bg-destructive/15 text-destructive border-destructive/30",
};

function formatLocationLabel(
  listing: FarmerListing,
  language: string,
): string | null {
  const loc = listing.location;
  if (!loc) return null;

  const isBn = language === "bn";
  const parts = [
    isBn ? loc.union_name_bn || loc.union_name_en : loc.union_name_en || loc.union_name_bn,
    isBn ? loc.upazila_name_bn || loc.upazila_name_en : loc.upazila_name_en || loc.upazila_name_bn,
    isBn ? loc.district_name_bn || loc.district_name_en : loc.district_name_en || loc.district_name_bn,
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
  const badgeStyle = STATUS_STYLES[status] ?? STATUS_STYLES.active;

  const cropBn =
    listing.crop?.name_bn ??
    cropMeta?.name_bn ??
    t("Crop");
  const cropEn =
    listing.crop?.name_en ??
    cropMeta?.name_en ??
    t("Crop");
  const primaryCrop = language === "bn" ? cropBn : cropEn;
  const secondaryCrop = language === "bn" ? cropEn : cropBn;

  const coverUrl = listing.photos?.[0]?.url ?? listing.photo_url ?? null;
  const photoCount = listing.photos?.length ?? (coverUrl ? 1 : 0);
  const locationLabel = formatLocationLabel(listing, language);

  // The listing's own selling unit (not the crop's usual unit): kg, piece, or maund.
  const cancelled = isCancelled(listing);
  const canCancel = listing.permissions?.can_cancel ?? !cancelled;
  const price = Number(listing.asking_price_per_kg);

  async function handleConfirmDelete() {
    if (isDeleting) return;
    await onDelete(listing.listing_id);
    setConfirming(false);
  }

  return (
    <article className="flex flex-col justify-between overflow-hidden rounded-xl border bg-card shadow-xs transition hover:border-primary/40">
      <div className="space-y-3 p-5">
        {coverUrl ? (
          <div className="relative -mx-5 -mt-5 mb-3 h-40 overflow-hidden border-b bg-muted/30">
            <img
              src={coverUrl}
              alt={primaryCrop}
              className="h-full w-full object-cover"
            />
            {photoCount > 1 && (
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-xs">
                <ImageIcon className="size-3" />
                {photoCount}
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <ImageIcon className="size-3.5" />
              {t("No photo added yet")}
            </span>
          </div>
        )}

        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold leading-snug">
              {primaryCrop}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                ({secondaryCrop})
              </span>
            </h2>
          </div>

          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${badgeStyle}`}
          >
            {t(status)}
          </span>
        </div>

        {listing.description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {listing.description}
          </p>
        )}

        <div className="rounded-lg bg-muted/40 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {t("Asking Price")}
            </span>
            <strong className="text-lg font-bold text-primary">
              ৳
              {Number.isFinite(price)
                ? price.toLocaleString(locale)
                : listing.asking_price_per_kg}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                {t(perUnitText(listing))}
              </span>
            </strong>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2 text-xs">
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Scale className="size-3.5" />
              {t("Available / Total")}
            </span>
            <span className="font-medium">
              {t(quantityText(listing.available_qty_kg, listing))} /{" "}
              {t(quantityText(listing.quantity_kg, listing))}
            </span>
          </div>
        </div>

        <div className="space-y-1 text-xs text-muted-foreground">
          {locationLabel && (
            <p className="flex items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0" />
              <span>{locationLabel}</span>
            </p>
          )}
          {listing.harvest_date && (
            <p className="flex items-center gap-1.5">
              <Calendar className="size-3.5 shrink-0" />
              <span>
                {t("Harvest")}: {listing.harvest_date}
              </span>
            </p>
          )}
          {listing.expires_at && (
            <p className="flex items-center gap-1.5">
              <Calendar className="size-3.5 shrink-0" />
              <span>
                {t("Expires")}:{" "}
                {new Date(listing.expires_at).toLocaleDateString(locale)}
              </span>
            </p>
          )}
        </div>
      </div>

      <div className="border-t bg-muted/15 px-5 py-3">
        {cancelled ? (
          <p className="flex items-center justify-center gap-1.5 rounded-md bg-muted/60 px-3 py-2 text-center text-xs text-muted-foreground">
            <Ban className="size-3.5 shrink-0" />
            {t("Cancelled: hidden from buyers. Its orders and history are kept.")}
          </p>
        ) : !canCancel ? null : !confirming ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDeleting}
            onClick={() => setConfirming(true)}
            className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Ban className="size-4" />
            {t("Cancel listing")}
          </Button>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-destructive">
              {t("Cancel this listing?")}
            </span>
            <div className="flex gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isDeleting}
                onClick={() => setConfirming(false)}
              >
                {t("Keep it")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
              >
                {isDeleting && <Loader2 className="size-3.5 animate-spin" />}
                {t("Confirm")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}