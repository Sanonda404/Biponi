import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  Camera,
  Check,
  Coins,
  Handshake,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  SearchX,
  ShoppingBag,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { ListingDetailSkeleton, ListingDetailView } from "../components/buyer/ListingDetailView";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { BuyerTradeActions } from "../components/buyer/BuyerTradeActions";
import { ListingImageGallery } from "../components/listing/ListingImageGallery";
import { ListingPhoto } from "../components/buyer/ListingPhoto";
import { PostMediaSection } from "../components/media/PostMediaSection";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { useApiResource } from "../hooks/use-api-resource";
import { ApiError } from "../lib/api";
import { getApiErrorMessage } from "../api/api";
import {
  farmerListingDetailApi,
  type FarmerPhotoList,
} from "../api/farmerListingDetailApi";
import {
  formatCropCategory,
  formatLongDate,
  getFriendlyListingStatus,
  perUnitText,
  quantityText,
} from "../lib/farmer-listings";
import { marketplaceApi } from "../lib/marketplace-api";
import { backToMarketplace, formatTaka, isListingId } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";
import type { FarmerListing, ListingStatus } from "../types/farmer";
import { useLiveResource } from "../hooks/use-live-resource";
import { paymentApi } from "../lib/payment-api";
import { useMemo } from "react";
import { OrderListItem } from "../components/trade/TradeListItems";
import { SampleCard } from "../components/trade/SampleCard";

const THREADS_SHOWN = 10;

function NotFound({ back }: { back: string }) {
  const { t } = useLanguage();
  return (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Listing not available")}
      action={
        <Button asChild>
          <Link to={back}>{t("Back to marketplace")}</Link>
        </Button>
      }
    >
      {t("This listing was not found or is no longer available.")}
    </Notice>
  );
}

const isMissing = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 422);

/** Buyers: full details of one available listing, with offer, sample and order actions. */
function BuyerListingDetail() {
  const { t } = useLanguage();
  const { listingId } = useParams();
  const location = useLocation();
  const back = backToMarketplace(location.state);
  const valid = isListingId(listingId);

  const { state, reload } = useApiResource(valid ? listingId : null, (signal) =>
    marketplaceApi.listing(listingId ?? "", signal),
  );

  let content;
  if (!valid) content = <NotFound back={back} />;
  else if (state.status === "loading") content = <ListingDetailSkeleton />;
  else if (state.status === "error") {
    content = isMissing(state.error) ? (
      <NotFound back={back} />
    ) : (
      <ErrorNotice error={state.error} onRetry={reload} title="Could not load this listing" />
    );
  } else content = <ListingDetailView listing={state.data} actions={<BuyerTradeActions listing={state.data} />} />;

  return (
    <BuyerShell>
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <Link
          to={back}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t("Back to marketplace")}
        </Link>
        {content}
      </div>
    </BuyerShell>
  );
}

function StatCard({
  label,
  icon,
  value,
  children,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-2xl border bg-muted/30 p-4">
      <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
        <span>{t(label)}</span>
        {icon}
      </div>
      <p className="mt-2 text-2xl font-bold text-foreground">{t(value)}</p>
      {children}
    </div>
  );
}

function formatLocation(listing: FarmerListing, language: string): string | null {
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

/**
 * Farmers: full view of their own crop post (photos, price, description, facts) with
 * simple one-tap editing, followed by earnings, orders, and buyer offers.
 */
function FarmerListingDetail() {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const { listingId } = useParams();
  const valid = isListingId(listingId);
  const id = listingId ?? "";

  const detail = useApiResource(valid ? `farmer-listing:${id}` : null, (signal) =>
    farmerListingDetailApi.getListing(id, signal),
  );
  const policy = useApiResource(valid ? `photo-policy:${id}` : null, (signal) =>
    farmerListingDetailApi.getUploadPolicy(id, signal),
  );
  const summary = useApiResource(valid ? `summary:${id}` : null, (signal) =>
    tradeApi.listingSummary(id, signal),
  );
  const threads = useApiResource(valid ? `threads:${id}` : null, (signal) =>
    tradeApi.negotiations({ listing_id: id, page_size: THREADS_SHOWN }, signal),
  );

  // Three-tab state for farmer listing activity
  const [activeTab, setActiveTab] = useState<"offers" | "orders" | "samples">("offers");
  const [offerSort, setOfferSort] = useState<"price_rating" | "rating_price">("price_rating");

  const ordersResource = useLiveResource(
    valid && activeTab === "orders" ? `listing-orders:${id}` : null,
    async (signal) => {
      const res = await tradeApi.orders({ status: null, page: 1 }, signal);
      const filtered = res.items.filter((order) => order.listing?.listing_id === id);
      return { ...res, items: filtered, total: filtered.length };
    },
  );

  const orderIds =
    ordersResource.state.status === "success"
      ? ordersResource.state.data.items.map((o) => o.order_id)
      : [];
  const orderBadges = useApiResource(
    orderIds.length ? orderIds.join(",") : null,
    (signal) => paymentApi.badges(orderIds, signal),
  );

  const samplesResource = useLiveResource(
    valid && activeTab === "samples" ? `listing-samples:${id}` : null,
    async (signal) => {
      const res = await tradeApi.samples({ status: null, page: 1 }, signal);
      const filtered = res.items.filter((sample) => sample.listing?.listing_id === id);
      return { ...res, items: filtered, total: filtered.length };
    },
    { pollMs: 60_000 },
  );

  // Local overrides after editing price/description or photos without losing scroll
  const [editedListing, setEditedListing] = useState<FarmerListing | null>(null);
  const [photoListOverride, setPhotoListOverride] = useState<FarmerPhotoList | null>(null);

  // Inline edit state for price & description
  const [editing, setEditing] = useState(false);
  const [priceInput, setPriceInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");
  const [editSuccess, setEditSuccess] = useState("");

  // Photo actions state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [busyPhotoId, setBusyPhotoId] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [photoSuccess, setPhotoSuccess] = useState("");

  const baseListing = detail.state.status === "success" ? detail.state.data : null;
  const listing = editedListing ?? baseListing;

  const photos = photoListOverride?.items ?? listing?.photos ?? [];
  const maxPhotos =
    photoListOverride?.max_photos ??
    (policy.state.status === "success" ? policy.state.data.max_photos : 6);
  const canUploadMore =
    policy.state.status === "success"
      ? policy.state.data.enabled && photos.length < maxPhotos
      : photos.length < maxPhotos;

  const sortedOffers = useMemo(() => {
    if (threads.state.status !== "success") return [];
    const parseNum = (val: string | number | null | undefined): number | null => {
      if (val === null || val === undefined) return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

    const rows = threads.state.data.items.map((thread) => {
      const offer = thread.latest_offer;
      return {
        thread,
        offerPerKg: parseNum(offer?.price_per_kg),
        qtyKg: parseNum(offer?.quantity_kg),
        totalAmount: parseNum(offer?.total_amount),
        buyerRating: parseNum(thread.counterparty?.avg_rating),
      };
    });

    return rows.sort((a, b) => {
      const priceA = a.offerPerKg ?? -Infinity;
      const priceB = b.offerPerKg ?? -Infinity;
      const ratingA = a.buyerRating ?? -Infinity;
      const ratingB = b.buyerRating ?? -Infinity;

      if (offerSort === "rating_price") {
        if (ratingB !== ratingA) return ratingB - ratingA;
        return priceB - priceA;
      }
      if (priceB !== priceA) return priceB - priceA;
      return ratingB - ratingA;
    });
  }, [threads.state, offerSort]);

  function startEditing() {
    if (!listing) return;
    setPriceInput(String(listing.asking_price_per_kg ?? ""));
    setDescriptionInput(listing.description ?? "");
    setEditError("");
    setEditSuccess("");
    setEditing(true);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!listing || savingEdit) return;

    const parsedPrice = Number(priceInput.trim());
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setEditError(t("Please type a valid price greater than 0."));
      return;
    }

    setSavingEdit(true);
    setEditError("");
    setEditSuccess("");

    try {
      const updated = await farmerListingDetailApi.updateListing(listing.listing_id, {
        asking_price_per_kg: parsedPrice.toFixed(2),
        description: descriptionInput.trim() === "" ? null : descriptionInput.trim(),
      });
      setEditedListing(updated);
      setEditing(false);
      setEditSuccess(t("Your changes have been saved."));
      summary.reload();
    } catch (err) {
      setEditError(getApiErrorMessage(err, t("Could not save your changes. Please try again.")));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !listing || uploadingPhoto) return;

    setUploadingPhoto(true);
    setPhotoError("");
    setPhotoSuccess("");

    try {
      const updatedPhotos = await farmerListingDetailApi.uploadPhoto(listing.listing_id, file);
      setPhotoListOverride(updatedPhotos);
      setPhotoSuccess(t("Photo added to your post."));
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Could not upload this photo. Please try a smaller JPG or PNG.")));
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleDeletePhoto(mediaId: string) {
    if (!listing || busyPhotoId) return;
    setBusyPhotoId(mediaId);
    setPhotoError("");
    setPhotoSuccess("");

    try {
      const updatedPhotos = await farmerListingDetailApi.deletePhoto(listing.listing_id, mediaId);
      setPhotoListOverride(updatedPhotos);
      setPhotoSuccess(t("Photo removed."));
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Could not remove this photo.")));
    } finally {
      setBusyPhotoId(null);
    }
  }

  async function handleMakeCover(mediaId: string) {
    if (!listing || busyPhotoId) return;
    const rest = photos.filter((p) => p.media_id !== mediaId).map((p) => p.media_id);
    const orderedIds = [mediaId, ...rest];

    setBusyPhotoId(mediaId);
    setPhotoError("");
    setPhotoSuccess("");

    try {
      const updatedPhotos = await farmerListingDetailApi.reorderPhotos(
        listing.listing_id,
        orderedIds,
      );
      setPhotoListOverride(updatedPhotos);
      setPhotoSuccess(t("Main photo updated."));
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Could not change the main photo.")));
    } finally {
      setBusyPhotoId(null);
    }
  }

  const notMine = (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Listing not available")}
      action={
        <Button asChild size="lg" className="min-h-12 rounded-xl px-6 text-base">
          <Link to="/listings">{t("Back to my crop posts")}</Link>
        </Button>
      }
    >
      {t("This listing was not found or is not one of your listings.")}
    </Notice>
  );

  let content;
  if (!valid) {
    content = notMine;
  } else if (detail.state.status === "loading" && !listing) {
    content = (
      <div role="status" aria-label={t("Loading…")} className="space-y-4">
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-44 w-full rounded-2xl" />
        <Skeleton className="h-36 w-full rounded-2xl" />
      </div>
    );
  } else if (detail.state.status === "error" && !listing) {
    content = isMissing(detail.state.error) ? (
      notMine
    ) : (
      <ErrorNotice error={detail.state.error} onRetry={detail.reload} title="Could not load this listing" />
    );
  } else if (listing) {
    const status: ListingStatus = listing.status ?? "active";
    const friendlyStatus = getFriendlyListingStatus(status);
    const cropPrimary = language === "bn" ? listing.crop.name_bn : listing.crop.name_en;
    const cropSecondary = language === "bn" ? listing.crop.name_en : listing.crop.name_bn;
    const categoryText = formatCropCategory(listing.crop.category, language);
    const locationText = formatLocation(listing, language);
    const harvestDateText = formatLongDate(listing.harvest_date, language);
    const expiresDateText = formatLongDate(listing.expires_at, language);
    const createdDateText = formatLongDate(listing.created_at, language);
    const canEdit = listing.permissions?.can_edit ?? true;
    const price = Number(listing.asking_price_per_kg);
    const unitLabel = t(listing.selling_unit === "piece" ? "piece" : "kg");

    const mediaType = (p: object): "photo" | "video" | null =>
      ((p as { media_type?: "photo" | "video" | null }).media_type ?? null);
    const galleryPhotos = photos.map((p, idx) => ({
      media_id: p.media_id,
      url: p.url,
      media_type: mediaType(p),
      position: p.position ?? idx,
    }));

    const moreThreads =
      threads.state.status === "success" &&
      threads.state.data.total > threads.state.data.items.length;

    content = (
      <div className="space-y-6">
        {/* Top grid matching buyer view */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-8">
          {/* Left column: Photos */}
          <section
            aria-label={t("Crop photos")}
            className="space-y-4 rounded-2xl border bg-card p-4 shadow-xs sm:p-5"
          >
            <ListingImageGallery
              photos={galleryPhotos}
              alt={cropPrimary}
              category={listing.crop.category ?? "other"}
            />

            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    {t("Your crop photos")} ({photos.length}/{maxPhotos})
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {t("Clear photos help buyers trust your crop and offer better prices.")}
                  </p>
                </div>

                {canUploadMore && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleFileSelected(e)}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      size="lg"
                      disabled={uploadingPhoto}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-12 gap-2 rounded-xl px-4 text-base font-semibold"
                    >
                      {uploadingPhoto ? (
                        <Loader2 className="size-5 animate-spin" aria-hidden />
                      ) : (
                        <ImagePlus className="size-5" aria-hidden />
                      )}
                      {uploadingPhoto ? t("Uploading photo...") : t("Add a photo")}
                    </Button>
                  </>
                )}
              </div>

              {photoError && (
                <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm font-medium text-destructive">
                  {photoError}
                </p>
              )}
              {photoSuccess && (
                <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm font-medium text-emerald-800 dark:text-emerald-200">
                  {photoSuccess}
                </p>
              )}

              {photos.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {photos.map((photo, idx) => {
                    const isMain = idx === 0;
                    const busy = busyPhotoId === photo.media_id;
                    return (
                      <div
                        key={photo.media_id}
                        className="overflow-hidden rounded-xl border bg-muted/20"
                      >
                        <div className="relative aspect-4/3 bg-muted">
                          {mediaType(photo) === "video" ? (
                            <video
                              src={photo.url}
                              controls
                              preload="metadata"
                              className="h-full w-full bg-black object-contain"
                            >
                              <track kind="captions" />
                            </video>
                          ) : (
                            <ListingPhoto
                              url={photo.url}
                              alt={`${cropPrimary} ${idx + 1}`}
                              category={listing.crop.category ?? "other"}
                              className="h-full w-full"
                            />
                          )}
                          {isMain && (
                            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
                              <Star className="size-3 fill-current" aria-hidden />
                              {t("Main photo")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col gap-1.5 p-2">
                          {!isMain && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleMakeCover(photo.media_id)}
                              className="min-h-10 w-full rounded-lg text-xs font-semibold"
                            >
                              <Camera className="size-3.5" aria-hidden />
                              {t("Make main photo")}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleDeletePhoto(photo.media_id)}
                            className="min-h-10 w-full rounded-lg text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            {busy ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Trash2 className="size-3.5" aria-hidden />
                            )}
                            {t("Remove photo")}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed bg-muted/20 p-4 text-center text-sm text-muted-foreground">
                  {t("No photos added yet. Tap 'Add a photo' above to upload a picture of your crop.")}
                </div>
              )}
            </div>

            <div className="border-t pt-4">
              <PostMediaSection kind="listing" postId={listing.listing_id} title="Videos" hideWhenEmpty />
            </div>
          </section>

          {/* Right column: Status, title, price & description */}
          <div className="space-y-4">
            <section
              aria-label={t("Post status")}
              className={`space-y-1.5 rounded-2xl border p-4 ${friendlyStatus.panelClass}`}
            >
              <p className="text-base font-bold">{t(friendlyStatus.label)}</p>
              <p className="text-sm leading-relaxed opacity-95">
                {t(friendlyStatus.explanation)}
              </p>

              {status === "rejected" && listing.reject_reason && (
                <div className="mt-2.5 flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-background/95 p-3 text-sm text-destructive">
                  <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
                  <div>
                    <p className="font-bold">{t("Agent's reason:")}</p>
                    <p className="mt-0.5">{listing.reject_reason}</p>
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  {categoryText && (
                    <span className="inline-block rounded-lg bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
                      {categoryText}
                    </span>
                  )}
                  <h1 className="mt-2 font-display text-3xl font-bold text-foreground">
                    {cropPrimary}
                  </h1>
                  {cropSecondary && cropSecondary !== cropPrimary && (
                    <p className="text-base text-muted-foreground">{cropSecondary}</p>
                  )}
                </div>

                {canEdit && !editing && (
                  <Button
                    type="button"
                    size="lg"
                    onClick={startEditing}
                    className="min-h-12 gap-2 rounded-xl px-4 text-base font-semibold"
                  >
                    <Pencil className="size-4" aria-hidden />
                    {t("Change price or note")}
                  </Button>
                )}
              </div>

              {editSuccess && (
                <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                  {editSuccess}
                </p>
              )}

              {!editing ? (
                <>
                  <div className="rounded-xl border bg-muted/30 p-4">
                    <p className="text-sm font-medium text-muted-foreground">
                      {t("Your asking price")}
                    </p>
                    <p className="mt-1 text-3xl font-bold text-primary tabular">
                      ৳
                      {Number.isFinite(price)
                        ? price.toLocaleString(locale)
                        : listing.asking_price_per_kg}{" "}
                      <span className="text-base font-normal text-muted-foreground">
                        {t(perUnitText(listing))}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-xl border bg-muted/20 p-4">
                    <p className="text-sm font-semibold text-foreground">
                      {t("About this harvest")}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-base leading-relaxed text-foreground/90">
                      {listing.description || t("No note added yet. Tap 'Change price or note' to describe your crop.")}
                    </p>
                  </div>
                </>
              ) : (
                <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-4 rounded-xl border-2 border-primary/30 bg-muted/20 p-4">
                  <h2 className="text-lg font-bold text-foreground">
                    {t("Update price and crop note")}
                  </h2>

                  <label className="block space-y-1.5 text-base font-semibold text-foreground">
                    <span>
                      {t("New price")} ({t(perUnitText(listing))})
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0.01"
                      required
                      value={priceInput}
                      onChange={(e) => setPriceInput(e.target.value)}
                      className="h-12 w-full rounded-xl border border-input bg-background px-3.5 text-lg font-semibold text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
                    />
                  </label>

                  <label className="block space-y-1.5 text-base font-semibold text-foreground">
                    <span>{t("Note about your crop (quality, freshness, or pickup details)")}</span>
                    <textarea
                      rows={4}
                      maxLength={2000}
                      value={descriptionInput}
                      onChange={(e) => setDescriptionInput(e.target.value)}
                      placeholder={t("Write a short note for buyers...")}
                      className="w-full rounded-xl border border-input bg-background p-3.5 text-base font-normal text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
                    />
                  </label>

                  {editError && (
                    <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive">
                      {editError}
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      disabled={savingEdit}
                      onClick={() => setEditing(false)}
                      className="min-h-12 gap-2 rounded-xl text-base font-semibold"
                    >
                      <X className="size-4" aria-hidden />
                      {t("Cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="lg"
                      disabled={savingEdit}
                      className="min-h-12 gap-2 rounded-xl text-base font-semibold"
                    >
                      {savingEdit ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Check className="size-4" aria-hidden />
                      )}
                      {savingEdit ? t("Saving...") : t("Save changes")}
                    </Button>
                  </div>
                </form>
              )}

              <dl className="grid grid-cols-2 gap-4 rounded-xl border bg-muted/20 p-4 text-sm">
                <div>
                  <dt className="text-muted-foreground">{t("Left to sell")}</dt>
                  <dd className="mt-0.5 text-base font-bold text-foreground tabular">
                    {t(quantityText(listing.available_qty_kg, listing))}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("Total harvest")}</dt>
                  <dd className="mt-0.5 text-base font-bold text-foreground tabular">
                    {t(quantityText(listing.quantity_kg, listing))}
                  </dd>
                </div>
                {harvestDateText && (
                  <div>
                    <dt className="flex items-center gap-1 text-muted-foreground">
                      <Calendar className="size-3.5" aria-hidden />
                      {t("Harvest date")}
                    </dt>
                    <dd className="mt-0.5 font-semibold text-foreground">{harvestDateText}</dd>
                  </div>
                )}
                {expiresDateText && (
                  <div>
                    <dt className="flex items-center gap-1 text-muted-foreground">
                      <Calendar className="size-3.5" aria-hidden />
                      {t("Available until")}
                    </dt>
                    <dd className="mt-0.5 font-semibold text-foreground">{expiresDateText}</dd>
                  </div>
                )}
                {createdDateText && (
                  <div>
                    <dt className="text-muted-foreground">{t("Posted on")}</dt>
                    <dd className="mt-0.5 font-semibold text-foreground">{createdDateText}</dd>
                  </div>
                )}
                {locationText && (
                  <div className="col-span-2 border-t pt-3">
                    <dt className="flex items-center gap-1 text-muted-foreground">
                      <MapPin className="size-3.5 text-primary" aria-hidden />
                      {t("Crop location")}
                    </dt>
                    <dd className="mt-0.5 font-semibold text-foreground">{locationText}</dd>
                  </div>
                )}
              </dl>
            </section>
          </div>
        </div>

        {/* Earnings, orders & negotiations summary */}
        {summary.state.status === "success" && (
          <section
            aria-label={t("Sales and offers summary")}
            className="rounded-2xl border bg-card p-5 shadow-xs sm:p-6"
          >
            <div className="mb-4">
              <h2 className="text-xl font-bold">{t("Sales and offers on this post")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("See how much money you earned, your orders, and buyer offers.")}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard
                label="Total money earned"
                icon={<Coins className="size-5 text-primary" />}
                value={formatTaka(summary.state.data.total_earned_bdt)}
              >
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("From delivered and completed orders")}
                </p>
              </StatCard>
              <StatCard
                label="Orders received"
                icon={<ShoppingBag className="size-5 text-primary" />}
                value={String(summary.state.data.orders_count)}
              >
                <Link
                  to="/orders"
                  className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                >
                  {t("See all orders")}
                  <ArrowUpRight className="size-4" />
                </Link>
              </StatCard>
              <StatCard
                label="Buyer offers"
                icon={<Handshake className="size-5 text-primary" />}
                value={String(summary.state.data.negotiations_count)}
              >
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(String(summary.state.data.open_negotiations_count))} {t("active chats")}
                </p>
              </StatCard>
            </div>
          </section>
        )}

        {/* Three-tab section: Offers from buyers | Orders | Samples */}
        <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label={t("Listing activity")}
              className="inline-flex flex-wrap gap-1.5 rounded-xl border bg-muted/40 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "offers"}
                onClick={() => setActiveTab("offers")}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                  activeTab === "offers"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("Offers from buyers")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "orders"}
                onClick={() => setActiveTab("orders")}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                  activeTab === "orders"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("Orders")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "samples"}
                onClick={() => setActiveTab("samples")}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                  activeTab === "samples"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("Samples")}
              </button>
            </div>

            {activeTab === "offers" && (
              <label className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <span>{t("Order by")}</span>
                <select
                  value={offerSort}
                  onChange={(e) =>
                    setOfferSort(e.target.value as "price_rating" | "rating_price")
                  }
                  className="h-10 rounded-xl border border-input bg-background px-3 text-sm font-semibold text-foreground"
                >
                  <option value="price_rating">
                    {t("Highest offer/kg (tie: buyer review)")}
                  </option>
                  <option value="rating_price">
                    {t("Highest buyer review (tie: offer/kg)")}
                  </option>
                </select>
              </label>
            )}
          </div>

          {activeTab === "offers" && (
            <>
              {threads.state.status === "loading" ? (
                <Skeleton className="h-28 w-full rounded-2xl" />
              ) : threads.state.status === "error" ? (
                <ErrorNotice
                  error={threads.state.error}
                  onRetry={threads.reload}
                  title="Could not load negotiations"
                />
              ) : sortedOffers.length === 0 ? (
                <p className="rounded-xl border border-dashed bg-muted/20 p-5 text-center text-base text-muted-foreground">
                  {t("No buyer has sent an offer on this post yet.")}
                </p>
              ) : (
                <div className="space-y-3">
                {sortedOffers.map(({ thread, offerPerKg, qtyKg, totalAmount, buyerRating }, idx) => {
                  const offer = thread.latest_offer;
                  const isTopOffer = idx === 0 && offerPerKg !== null;
                  const reviewCount = thread.counterparty?.review_count ?? 0;

                  return (
                    <div
                      key={thread.thread_id}
                      className="flex flex-col gap-4 rounded-2xl border bg-card p-4 shadow-soft transition-colors hover:border-primary/35 sm:flex-row sm:items-center sm:justify-between sm:p-5"
                    >
                      {/* Left: Highlighted numbers (Offer/kg & Quantity) */}
                      <div className="flex shrink-0 items-center gap-3">
                        <div
                          className={`min-w-[6.75rem] rounded-xl border px-3.5 py-2 text-center ${
                            isTopOffer
                              ? "border-primary/40 bg-primary/10"
                              : "border-primary/20 bg-secondary/50"
                          }`}
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                            {t("Offer per kg")}
                          </p>
                          <p className="mt-0.5 text-2xl font-extrabold leading-none text-primary tabular">
                            {offerPerKg !== null ? `৳${offerPerKg.toLocaleString(locale)}` : "—"}
                          </p>
                        </div>

                        <div className="min-w-[6rem] rounded-xl border bg-muted/60 px-3.5 py-2 text-center">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {t("Wants to buy")}
                          </p>
                          <p className="mt-0.5 text-lg font-bold leading-none text-foreground tabular">
                            {qtyKg !== null ? `${qtyKg.toLocaleString(locale)} ${unitLabel}` : "—"}
                          </p>
                        </div>
                      </div>

        {/* Middle: Buyer identity, rating, total & status */}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-bold text-muted-foreground tabular">
              #{idx + 1}
            </span>
            <h3 className="truncate font-display text-lg font-bold text-foreground">
              {thread.counterparty?.full_name || t("Buyer")}
            </h3>

            {/* Buyer rating badge — rendered right next to the buyer's name */}
            <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-foreground tabular">
              <Star
                className={`size-3 ${
                  buyerRating !== null ? "fill-clay text-clay" : "text-muted-foreground"
                }`}
                aria-hidden
              />
              {buyerRating !== null
                ? `${buyerRating.toFixed(1)}${reviewCount > 0 ? ` (${reviewCount})` : ""}`
                : t("No reviews yet")}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {totalAmount !== null && (
              <span className="font-semibold text-foreground tabular">
                {t("Total")}: {formatTaka(totalAmount)}
              </span>
            )}
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground">
              {t(thread.status)}
            </span>
            {offer?.status && (
              <span className="text-xs font-medium">{t(offer.status)}</span>
            )}
            {thread.last_activity_at && (
              <span className="text-xs">
                {t("Last activity")}: {formatLongDate(thread.last_activity_at, language)}
              </span>
            )}
          </div>
        </div>

        {/* Right: Single clear action */}
        <div className="shrink-0">
          <Button asChild className="min-h-11 w-full rounded-xl px-5 font-bold sm:w-auto">
            <Link to={`/negotiations/${encodeURIComponent(thread.thread_id)}`}>
              {t("Open chat")}
              <ArrowUpRight className="ml-1.5 size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
    );
  })}
</div>
              )}

              {moreThreads && (
                <div className="pt-1">
                  <Button variant="outline" size="lg" asChild className="min-h-11 rounded-xl">
                    <Link to="/negotiations">
                      {t("See all offers")}
                      <ArrowUpRight className="size-4" />
                    </Link>
                  </Button>
                </div>
              )}
            </>
          )}

          {activeTab === "orders" && (
            ordersResource.state.status === "loading" ? (
              <Skeleton className="h-28 w-full rounded-2xl" />
            ) : ordersResource.state.status === "error" ? (
              <ErrorNotice
                error={ordersResource.state.error}
                onRetry={ordersResource.reload}
                title="Could not load orders"
              />
            ) : ordersResource.state.data.items.length === 0 ? (
              <p className="rounded-xl border border-dashed bg-muted/20 p-5 text-center text-base text-muted-foreground">
                {t("No orders placed on this listing yet.")}
              </p>
            ) : (
              <ul className="space-y-3">
                {ordersResource.state.data.items.map((order) => {
                  const payment =
                    orderBadges.state.status === "success"
                      ? orderBadges.state.data.find((b) => b.order_id === order.order_id)
                      : undefined;
                  const orderQty = Number(order.quantity_kg);
                  const orderPrice = Number(order.price_per_kg);
                  const orderTotal = Number(order.total_amount);

                  return (
                    <li
                      key={order.order_id}
                      className="space-y-2.5 rounded-2xl border bg-background p-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-2.5 px-1">
                        <span className="rounded-xl bg-primary/10 px-3 py-1 text-base font-extrabold text-primary tabular">
                          {Number.isFinite(orderTotal) ? formatTaka(orderTotal) : order.total_amount}
                        </span>
                        <span className="rounded-xl bg-secondary px-3 py-1 text-sm font-bold text-secondary-foreground tabular">
                          {Number.isFinite(orderQty)
                            ? `${orderQty.toLocaleString(locale)} ${unitLabel}`
                            : order.quantity_kg}
                        </span>
                        <span className="text-xs font-semibold text-muted-foreground tabular">
                          ৳{Number.isFinite(orderPrice) ? orderPrice.toLocaleString(locale) : order.price_per_kg}/{unitLabel}
                        </span>
                        {order.payment_terms && (
                          <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                            {t(order.payment_terms)}
                          </span>
                        )}
                      </div>
                      <OrderListItem order={order} payment={payment} />
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {activeTab === "samples" && (
            samplesResource.state.status === "loading" ? (
              <Skeleton className="h-28 w-full rounded-2xl" />
            ) : samplesResource.state.status === "error" ? (
              <ErrorNotice
                error={samplesResource.state.error}
                onRetry={samplesResource.reload}
                title="Could not load samples"
              />
            ) : samplesResource.state.data.items.length === 0 ? (
              <p className="rounded-xl border border-dashed bg-muted/20 p-5 text-center text-base text-muted-foreground">
                {t("No sample requests on this listing yet.")}
              </p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {samplesResource.state.data.items.map((sample) => (
                  <li key={sample.sample_id}>
                    <SampleCard
                      sample={sample}
                      onChange={samplesResource.refresh}
                      onConflict={samplesResource.refresh}
                    />
                  </li>
                ))}
              </ul>
            )
          )}
        </section>
      </div>
    );
  }

  return (
    <TradePageFrame title="My crop post details" back={{ to: "/listings", label: "Back to my crop posts" }}>
      {content}
    </TradePageFrame>
  );
}
/**
 * /listings/:listingId — buyers see the listing with trade actions; farmers see their own
 * post with photo/price/description editing and sales summary.
 */
export function ListingDetailPage() {
  const { account } = useMarket();
  return account.role === "farmer" ? <FarmerListingDetail /> : <BuyerListingDetail />;
}