// The crop-post review screens shared by administrators (/admin/listings) and district agents
// (/agent/listings): a card per post waiting for review and a detail panel with everything the
// reviewer needs (all fields, every photo and video) before approving or rejecting it. The data
// comes from the server, which only returns posts the reviewer may see; the decision is
// authorised again by the backend.
import { ProductDetailsList } from "../listing/ProductDetails";
import { DATE_LABELS, groupOfCategory } from "../../lib/product-groups";
import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Check,
  Eye,
  Image as ImageIcon,
  MapPin,
  Phone,
  ShieldAlert,
  Video,
  X,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ListingPhoto } from "../buyer/ListingPhoto";
import { ListingImageGallery } from "../listing/ListingImageGallery";
import { PostMediaSection } from "../media/PostMediaSection";
import { DetailPanel, Fact, Pill, Section } from "../admin/AdminKit";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import { formatDay, formatWhen } from "../../lib/admin-api";
import {
  mediaCounts,
  reviewCategory,
  reviewCover,
  reviewCropName,
  reviewPlace,
} from "../../lib/listing-review-format";
import type { SellingUnit } from "../../lib/marketplace-types";
import type { PendingListingItem } from "../../types/districtAgent";

export type ReviewDecision = "active" | "rejected";
export type DecideHandler = (item: PendingListingItem, status: ReviewDecision, reason: string) => void;

const STATUS_TONE: Record<string, "good" | "warn" | "bad" | "info" | "muted"> = {
  pending_review: "warn",
  active: "good",
  rejected: "bad",
  reserved: "info",
};

const STATUS_LABEL: Record<string, string> = {
  pending_review: "Waiting for review",
  active: "Live",
  rejected: "Rejected",
  reserved: "Reserved",
  sold: "Sold",
  expired: "Expired",
  cancelled: "Cancelled",
};

export function ReviewStatusPill({ status }: { status: string | null | undefined }) {
  const { t } = useLanguage();
  const key = status ?? "pending_review";
  return <Pill tone={STATUS_TONE[key] ?? "muted"}>{t(STATUS_LABEL[key] ?? key)}</Pill>;
}

/** Reason box plus the approve and reject buttons (a rejection needs a reason the farmer sees). */
function DecisionBar({
  item,
  busy,
  onDecide,
  idPrefix,
}: {
  item: PendingListingItem;
  busy: boolean;
  onDecide: DecideHandler;
  idPrefix: string;
}) {
  const { t } = useLanguage();
  const [reason, setReason] = useState("");
  const reasonId = `${idPrefix}-${item.listing_id}`;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <label htmlFor={reasonId} className="sr-only">
        {t("Reason for rejecting (the farmer sees it)")}
      </label>
      <input
        id={reasonId}
        type="text"
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("Reason for rejecting (the farmer sees it)")}
        className="h-10 flex-1 rounded-lg border bg-background px-3 text-sm pointer-coarse:h-11"
      />
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => onDecide(item, "active", reason)}>
          <Check className="size-4" aria-hidden />
          {t("Approve")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={busy || !reason.trim()}
          onClick={() => onDecide(item, "rejected", reason)}
        >
          <X className="size-4" aria-hidden />
          {t("Reject")}
        </Button>
      </div>
    </div>
  );
}

/** One post waiting for review: cover photo, the essentials, and the approve / reject actions. */
export function PendingListingReviewCard({
  item,
  busy,
  onDecide,
  onOpen,
}: {
  item: PendingListingItem;
  busy: boolean;
  onDecide: DecideHandler;
  /** Opens the full review panel (all fields, photos and videos). */
  onOpen?: (item: PendingListingItem) => void;
}) {
  const { t, language } = useLanguage();
  const unit = unitOf({ selling_unit: item.selling_unit as SellingUnit });
  const crop = reviewCropName(item, language) ?? t("Product");
  const place = reviewPlace(item, language);
  const counts = mediaCounts(item);

  return (
    <article className="space-y-3 rounded-xl border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex gap-3 sm:gap-4">
        {onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(item)}
            aria-label={`${t("View details")}: ${crop}`}
            className="relative size-20 shrink-0 overflow-hidden rounded-lg border bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-24"
          >
            <ListingPhoto url={reviewCover(item)} alt={crop} category={reviewCategory(item)} className="size-full" />
          </button>
        ) : (
          <div className="relative size-20 shrink-0 overflow-hidden rounded-lg border bg-secondary/40 sm:size-24">
            <ListingPhoto url={reviewCover(item)} alt={crop} category={reviewCategory(item)} className="size-full" />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold">{crop}</h2>
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              <span>{item.farmer_name}</span>
              <span aria-hidden>·</span>
              <span className="tabular">{item.farmer_phone}</span>
              {item.farmer_is_verified && (
                <span className="inline-flex items-center gap-1 text-primary">
                  <BadgeCheck className="size-3.5" aria-hidden />
                  {t("Verified farmer")}
                </span>
              )}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              {place || t("No location on this account")}
            </p>
            {(counts.photos > 0 || counts.videos > 0) && (
              <p className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                {counts.photos > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <ImageIcon className="size-3.5" aria-hidden />
                    {t(counts.photos === 1 ? "1 photo" : `${counts.photos} photos`)}
                  </span>
                )}
                {counts.videos > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Video className="size-3.5" aria-hidden />
                    {t(counts.videos === 1 ? "1 video" : `${counts.videos} videos`)}
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold tabular">{t(formatQuantity(item.quantity_kg, unit))}</p>
            <p className="text-xs text-muted-foreground tabular">
              ৳{String(item.asking_price_per_kg)} {t(perUnitLabel(unit))}
            </p>
          </div>
        </div>
      </div>

      {!item.district_has_active_agent && (
        <p className="inline-flex items-center gap-1.5 rounded-md bg-warning/20 px-2 py-1 text-xs font-medium text-warning-foreground">
          <ShieldAlert className="size-3.5" aria-hidden />
          {t("No agent covers this district")}
        </p>
      )}

      {item.description && <p className="line-clamp-3 text-sm text-muted-foreground">{item.description}</p>}

      {onOpen && (
        <Button type="button" variant="outline" size="sm" onClick={() => onOpen(item)}>
          <Eye className="size-4" aria-hidden />
          {t("View details")}
        </Button>
      )}

      <DecisionBar item={item} busy={busy} onDecide={onDecide} idPrefix="reject-reason" />
    </article>
  );
}

/**
 * Everything about one post, for the reviewer: the photo gallery (photos and videos, with
 * previous / next and thumbnails), the post's videos, every field, and, while it still waits
 * for review, the approve / reject actions.
 */
export function ListingReviewPanel({
  item,
  open,
  onClose,
  busy = false,
  onDecide,
}: {
  item: PendingListingItem | null;
  open: boolean;
  onClose: () => void;
  busy?: boolean;
  /** Omit for a read-only view (e.g. a post that was already decided). */
  onDecide?: DecideHandler;
}) {
  const { t, language } = useLanguage();
  // Keep showing the last post while the panel animates closed.
  const [shown, setShown] = useState<PendingListingItem | null>(item);
  useEffect(() => {
    if (item) setShown(item);
  }, [item]);
  const row = item ?? shown;
  const crop = row ? reviewCropName(row, language) ?? t("Product") : t("Product");

  return (
    <DetailPanel open={open && !!row} onClose={onClose} title={crop} description={row?.farmer_name}>
      {row && (
        <ReviewDetailBody row={row} crop={crop} busy={busy} onDecide={onDecide} />
      )}
    </DetailPanel>
  );
}

function ReviewDetailBody({
  row,
  crop,
  busy,
  onDecide,
}: {
  row: PendingListingItem;
  crop: string;
  busy: boolean;
  onDecide?: DecideHandler;
}) {
  const { t, language } = useLanguage();
  const unit = unitOf({ selling_unit: row.selling_unit as SellingUnit });
  const media = row.photos ?? [];
  const status = row.status ?? "pending_review";
  const pending = status === "pending_review";
  const place = reviewPlace(row, language);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ReviewStatusPill status={status} />
        {row.farmer_is_verified && (
          <Pill tone="good">
            <BadgeCheck className="size-3.5" aria-hidden />
            {t("Verified farmer")}
          </Pill>
        )}
      </div>

      <ListingImageGallery
        key={row.listing_id}
        photos={media.map((m) => ({ media_id: m.media_id, url: m.url, media_type: m.media_type }))}
        alt={crop}
        category={reviewCategory(row)}
      />
      {/* Videos added to the post after it was created (the same media buyers will see). */}
      <PostMediaSection kind="listing" postId={row.listing_id} title="Videos" hideWhenEmpty />

      <Section title="Product and price">
        <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-3 sm:grid-cols-3">
          <Fact label="Quantity">{t(formatQuantity(row.quantity_kg, unit))}</Fact>
          <Fact label="Available">{t(formatQuantity(row.available_qty_kg, unit))}</Fact>
          <Fact label="Asking price">
            ৳{String(row.asking_price_per_kg)} {t(perUnitLabel(unit))}
          </Fact>
          <Fact label="Category">{row.crop_category ? t(row.crop_category) : "—"}</Fact>
          <Fact label={DATE_LABELS[groupOfCategory(row.crop_category)]}>{formatDay(row.harvest_date, language)}</Fact>
          <Fact label="Available from">{formatDay(row.available_from, language)}</Fact>
          <Fact label="Posted">{formatWhen(row.created_at, language)}</Fact>
          <Fact label="Expires">{formatWhen(row.expires_at, language)}</Fact>
          {row.reviewed_at && <Fact label="Reviewed">{formatWhen(row.reviewed_at, language)}</Fact>}
        </dl>
      </Section>

      {row.product_details && (
        <Section title="Product details">
          <ProductDetailsList
            group={groupOfCategory(row.crop_category)}
            details={row.product_details}
            className="rounded-xl border bg-card p-3"
          />
        </Section>
      )}

      {row.description && (
        <Section title="Description">
          <p className="whitespace-pre-line rounded-xl border bg-card p-3 text-sm">{row.description}</p>
        </Section>
      )}

      <Section title="Farmer">
        <div className="space-y-1.5 rounded-xl border bg-card p-3 text-sm">
          <p className="font-semibold">{row.farmer_name}</p>
          <a href={`tel:${row.farmer_phone}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
            <Phone className="size-3.5" aria-hidden />
            <span className="tabular">{row.farmer_phone}</span>
          </a>
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            {place || t("No location on this account")}
          </p>
          {row.farmer_avg_rating != null && (
            <p className="text-muted-foreground">
              {t("Rating")}: <span className="tabular">{t(Number(row.farmer_avg_rating).toFixed(1))}</span>
            </p>
          )}
        </div>
      </Section>

      {status === "rejected" && row.reject_reason && (
        <Section title="Reason for rejecting">
          <p className="rounded-xl bg-clay/10 p-3 text-sm text-clay">{row.reject_reason}</p>
        </Section>
      )}

      {pending && onDecide && (
        <div className="sticky bottom-0 -mx-1 border-t bg-background/95 px-1 pt-3 backdrop-blur-[6px]">
          <DecisionBar item={row} busy={busy} onDecide={onDecide} idPrefix="panel-reject-reason" />
        </div>
      )}
    </>
  );
}
