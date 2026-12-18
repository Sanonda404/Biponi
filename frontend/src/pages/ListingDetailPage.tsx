import { ProductDetailsList } from "../components/listing/ProductDetails";
import { productGroupOf } from "../lib/product-groups";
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
import { ThreadListItem } from "../components/trade/TradeListItems";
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
          <Link to="/listings">{t("Back to my products")}</Link>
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

    // The same media buyers see: keep each item's type so a video plays instead of a broken image.
    const mediaType = (p: object): "photo" | "video" | null =>
      ((p as { media_type?: "photo" | "video" | null }).media_type ?? null);
    const galleryPhotos = photos.map((p, idx) => ({
      media_id: p.media_id,
      url: p.url,
      media_type: mediaType(p),
      position: p.position ?? idx,
    }));

    let threadList;
    if (threads.state.status === "loading") {
      threadList = <Skeleton className="h-28 w-full rounded-2xl" />;
    } else if (threads.state.status === "error") {
      threadList = (
        <ErrorNotice error={threads.state.error} onRetry={threads.reload} title="Could not load negotiations" />
      );
    } else if (threads.state.data.items.length === 0) {
      threadList = (
        <p className="rounded-xl border border-dashed bg-muted/20 p-5 text-center text-base text-muted-foreground">
          {t("No buyer has sent an offer on this post yet.")}
        </p>
      );
    } else {
      threadList = (
        <div className="space-y-3">
          {threads.state.data.items.map((thread) => (
            <ThreadListItem key={thread.thread_id} thread={thread} />
          ))}
        </div>
      );
    }

    const moreThreads =
      threads.state.status === "success" &&
      threads.state.data.total > threads.state.data.items.length;

    content = (
      <div className="space-y-6">
        {/* Top grid matching buyer view: photos on left, crop details & edit on right */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-8">
          {/* Left column: Photos + simple Add / Remove / Main photo controls */}
          <section
            aria-label={t("Crop photos")}
            className="space-y-4 rounded-2xl border bg-card p-4 shadow-xs sm:p-5"
          >
            <ListingImageGallery
              photos={galleryPhotos}
              alt={cropPrimary}
              category={listing.crop.category??"other"}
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

            {/* The post's videos: the same section buyers see, with your add / remove controls. */}
            <div className="border-t pt-4">
              <PostMediaSection kind="listing" postId={listing.listing_id} title="Videos" hideWhenEmpty />
            </div>
          </section>

          {/* Right column: Plain-English status, crop title, price & description with edit */}
          <div className="space-y-4">
            {/* Plain-language status card */}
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

            {/* Title, price, description & plain-language edit form */}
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
                    <p className="mt-1 text-3xl font-bold text-primary">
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
                      {t(productGroupOf(listing.crop) === "crops" ? "About this harvest" : "About this product")}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-base leading-relaxed text-foreground/90">
                      {listing.description || t("No note added yet. Tap 'Change price or note' to describe your product.")}
                    </p>
                    <ProductDetailsList
                      group={productGroupOf(listing.crop)}
                      details={listing.product_details}
                      className="mt-3 border-t pt-3"
                    />
                  </div>
                </>
              ) : (
                <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-4 rounded-xl border-2 border-primary/30 bg-muted/20 p-4">
                  <h2 className="text-lg font-bold text-foreground">
                    {t("Update price and product note")}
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

              {/* Stock, dates & location facts in plain words */}
              <dl className="grid grid-cols-2 gap-4 rounded-xl border bg-muted/20 p-4 text-sm">
                <div>
                  <dt className="text-muted-foreground">{t("Left to sell")}</dt>
                  <dd className="mt-0.5 text-base font-bold text-foreground">
                    {t(quantityText(listing.available_qty_kg, listing))}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("Total harvest")}</dt>
                  <dd className="mt-0.5 text-base font-bold text-foreground">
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
                      {t("Product location")}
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

        {/* Buyer negotiation threads */}
        <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold">{t("Offers from buyers")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("Tap any buyer below to reply to their price offer.")}
              </p>
            </div>
            {moreThreads && (
              <Button variant="outline" size="lg" asChild className="min-h-11 rounded-xl">
                <Link to="/negotiations">
                  {t("See all offers")}
                  <ArrowUpRight className="size-4" />
                </Link>
              </Button>
            )}
          </div>
          {threadList}
        </section>
      </div>
    );
  }

  return (
    <TradePageFrame title="My product post details" back={{ to: "/listings", label: "Back to my products" }}>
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