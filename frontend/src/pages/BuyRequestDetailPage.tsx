import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpDown,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Sparkles,
  Star,
  Truck,
  X,
} from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { buyRequestsApi } from "../api/buyRequestsApi";
import { formatLongDate } from "../lib/farmer-listings";
import type {
  BestBidsResponse,
  BidItem,
  BuyRequestDetail,
  CatchmentLevel,
} from "../types/buyRequests";
import { PostMediaGallery, PostMediaSection } from "../components/media/PostMediaSection";

type BidSortKey = "price_asc" | "price_desc" | "qty_desc" | "rating_desc";

const SEGMENT_COLORS = [
  "bg-emerald-500",
  "bg-sky-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-teal-500",
  "bg-orange-500",
  "bg-indigo-500",
];

function unitLabel(unit: string | null | undefined, t: (k: string) => string): string {
  if (unit === "maund") return t("maund");
  if (unit === "piece") return t("piece");
  return t("kg");
}

function fmtMoney(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BuyRequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  const { t, language } = useLanguage();
  const { state } = useAuth();

  const [detail, setDetail] = useState<BuyRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Post edit mode state (status & media live here, not in normal view)
  const [isEditingPost, setIsEditingPost] = useState(false);
  const [editQualityNotes, setEditQualityNotes] = useState("");
  const [editBidsCloseAt, setEditBidsCloseAt] = useState("");
  const [editStatus, setEditStatus] = useState<"open" | "closed" | "cancelled">("open");
  const [editCatchmentLevel, setEditCatchmentLevel] = useState<CatchmentLevel>("country");
  const [editCatchmentId, setEditCatchmentId] = useState("");

  // Farmer bid form state
  const [offeredQty, setOfferedQty] = useState("");
  const [pricePerKg, setPricePerKg] = useState("");
  const [readyBy, setReadyBy] = useState("");
  const [pickupAddress, setPickupAddress] = useState("");
  const [note, setNote] = useState("");

  // Buyer partial accept state per bid_id
  const [acceptQtyMap, setAcceptQtyMap] = useState<Record<string, string>>({});

  // Sorting for offers list
  const [sortBy, setSortBy] = useState<BidSortKey>("price_asc");

  // Best Bids optimizer state
  const [alpha, setAlpha] = useState(0.6);
  const [includeNewFarmers, setIncludeNewFarmers] = useState(false);
  const [cutoffRating, setCutoffRating] = useState(0);
  const [optimizing, setOptimizing] = useState(false);
  const [acceptingBest, setAcceptingBest] = useState(false);
  const [bestBids, setBestBids] = useState<BestBidsResponse | null>(null);
  const [optError, setOptError] = useState("");

  // Farmer resubmit-with-edit state
  const [resubmittingBidId, setResubmittingBidId] = useState<string | null>(null);
  const [resubmitQty, setResubmitQty] = useState("");
  const [resubmitPrice, setResubmitPrice] = useState("");
  const [resubmitReadyBy, setResubmitReadyBy] = useState("");
  const [resubmitPickupAddress, setResubmitPickupAddress] = useState("");
  const [resubmitNote, setResubmitNote] = useState("");

  function openResubmitEditor(myBid: BidItem) {
    setResubmittingBidId(myBid.bid_id);
    setResubmitQty(String(myBid.offered_qty_kg ?? ""));
    setResubmitPrice(String(myBid.price_per_kg ?? ""));
    setResubmitReadyBy(myBid.ready_by ? myBid.ready_by.slice(0, 10) : "");
    setResubmitPickupAddress(myBid.pickup_address ?? "");
    setResubmitNote(myBid.note ?? "");
    setError("");
    setStatusMsg("");
  }

  async function reload() {
    if (!requestId) return;
    setLoading(true);
    setError("");
    try {
      const data = await buyRequestsApi.getBuyRequestDetail(requestId);
      setDetail(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load buy request.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResubmitWithUpdate(e: FormEvent, bidId: string) {
    e.preventDefault();
    if (!detail || busy) return;

    const qty = Number(resubmitQty);
    const price = Number(resubmitPrice);

    if (!Number.isFinite(qty) || qty <= 0) {
      setError(`Enter a valid offered amount in ${unit}.`);
      return;
    }
    if (!Number.isFinite(price) || price < low || price > high) {
      setError(`Price must be between ৳${low} and ৳${high} per ${unit}.`);
      return;
    }
    if (!resubmitReadyBy || !resubmitPickupAddress.trim()) {
      setError("Enter when your crop is ready and your pickup address.");
      return;
    }

    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const updatedBid = await buyRequestsApi.updateBid(bidId, {
        offered_qty_kg: qty,
        price_per_kg: price,
        ready_by: resubmitReadyBy,
        pickup_address: resubmitPickupAddress.trim(),
        note: resubmitNote.trim() || null,
      });

      // If updateBid doesn't already transition status back to "submitted", resubmit it.
      if (updatedBid?.status === "withdrawn") {
        await buyRequestsApi.decideBid(bidId, { action: "resubmit" });
      }

      setResubmittingBidId(null);
      setStatusMsg("Updated offer resubmitted.");
      await reload();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not resubmit updated offer.",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void reload();
  }, [requestId]);

  function openEditMode() {
    if (!detail) return;
    setEditQualityNotes(detail.quality_notes ?? "");
    setEditBidsCloseAt(toDatetimeLocalValue(detail.bids_close_at));
    setEditStatus(
      detail.status === "closed" || detail.status === "cancelled"
        ? detail.status
        : "open",
    );
    const level = (detail.catchment_level as CatchmentLevel) || "country";
    setEditCatchmentLevel(level);
    const existingId =
      level === "division"
        ? detail.catchment_division_id
        : level === "district"
          ? detail.catchment_district_id
          : level === "upazila"
            ? detail.catchment_upazila_id
            : level === "union"
              ? detail.catchment_union_id
              : null;
    setEditCatchmentId(existingId ? String(existingId) : "");
    setIsEditingPost(true);
  }

  const isAuthenticated = state.status === "authenticated";
  const isOwnerBuyer =
    isAuthenticated && detail && detail.buyer_id === state.user.user_id;
  const isFarmer = isAuthenticated && state.user.role === "farmer";

  const unit = unitLabel(detail?.selling_unit, t);
  const low = detail ? Number(detail.price_low ? detail.price_low : 0) : 0;
  const high = detail ? Number(detail.price_high) : 0;

  const ratingByBidId = useMemo(() => {
    const map = new Map<string, number>();
    if (!bestBids) return map;
    for (const c of bestBids.choosen_bids) {
      if (c.farmer_rating !== null && c.farmer_rating !== undefined) {
        map.set(c.bid_id, Number(c.farmer_rating));
      }
    }
    return map;
  }, [bestBids]);

  const sortedBids = useMemo(() => {
    if (!detail) return [] as BidItem[];
    const copy = [...detail.bids];
    copy.sort((a, b) => {
      if (sortBy === "price_asc") {
        return Number(a.price_per_kg) - Number(b.price_per_kg);
      }
      if (sortBy === "price_desc") {
        return Number(b.price_per_kg) - Number(a.price_per_kg);
      }
      if (sortBy === "qty_desc") {
        return Number(b.offered_qty_kg) - Number(a.offered_qty_kg);
      }
      const ra =
        ratingByBidId.get(a.bid_id) ??
        Number((a as BidItem & { farmer_rating?: number | null }).farmer_rating ?? -1);
      const rb =
        ratingByBidId.get(b.bid_id) ??
        Number((b as BidItem & { farmer_rating?: number | null }).farmer_rating ?? -1);
      return rb - ra;
    });
    return copy;
  }, [detail, ratingByBidId, sortBy]);

  if (!requestId) return null;

  async function handleCreateBid(e: FormEvent) {
    e.preventDefault();
    if (!detail || busy) return;
    const qty = Number(offeredQty);
    const price = Number(pricePerKg);

    if (!Number.isFinite(qty) || qty <= 0) {
      setError(`Enter a valid offered amount in ${unit}.`);
      return;
    }
    if (!Number.isFinite(price) || price < low || price > high) {
      setError(`Price must be between ৳${low} and ৳${high} per ${unit}.`);
      return;
    }
    if (!readyBy || !pickupAddress.trim()) {
      setError("Enter when your crop is ready and your pickup address.");
      return;
    }

    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      await buyRequestsApi.createBid(detail.request_id, {
        offered_qty_kg: qty,
        price_per_kg: price,
        ready_by: readyBy,
        pickup_address: pickupAddress.trim(),
        note: note.trim() || null,
      });
      setOfferedQty("");
      setPricePerKg("");
      setReadyBy("");
      setPickupAddress("");
      setNote("");
      setStatusMsg("Your offer was sent.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit bid.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDecision(
    bidId: string,
    action: "accept" | "reject" | "withdraw" | "resubmit",
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const rawAccept = acceptQtyMap[bidId];
      const acceptedQty =
        action === "accept" && rawAccept && Number(rawAccept) > 0
          ? Number(rawAccept)
          : undefined;

      await buyRequestsApi.decideBid(bidId, {
        action,
        ...(acceptedQty !== undefined ? { accepted_qty_kg: acceptedQty } : {}),
      });
      await reload();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update bid status.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePostEdit(e: FormEvent) {
    e.preventDefault();
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const parsedId = editCatchmentId ? Number(editCatchmentId) : null;
      await buyRequestsApi.updateBuyRequest(detail.request_id, {
        status: editStatus,
        quality_notes: editQualityNotes.trim() || null,
        ...(editBidsCloseAt
          ? { bids_close_at: new Date(editBidsCloseAt).toISOString() }
          : {}),
        catchment_level: editCatchmentLevel,
        catchment_division_id:
          editCatchmentLevel === "division" ? parsedId : null,
        catchment_district_id:
          editCatchmentLevel === "district" ? parsedId : null,
        catchment_upazila_id:
          editCatchmentLevel === "upazila" ? parsedId : null,
        catchment_union_id: editCatchmentLevel === "union" ? parsedId : null,
      });
      setIsEditingPost(false);
      setStatusMsg("Post updated.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update post.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOptimize() {
    if (!detail || optimizing) return;
    setOptimizing(true);
    setOptError("");
    try {
      const res = await buyRequestsApi.getBestBids(detail.request_id, {
        alpha,
        include_new_farmers: includeNewFarmers,
        cutoff_rating: cutoffRating,
      });
      setBestBids(res);
    } catch (err) {
      setOptError(
        err instanceof Error ? err.message : "Could not generate best bids.",
      );
    } finally {
      setOptimizing(false);
    }
  }

  async function handleAcceptSelected() {
    if (!bestBids || bestBids.choosen_bids.length === 0 || acceptingBest) return;
    setAcceptingBest(true);
    setOptError("");
    setStatusMsg("");
    try {
      for (const chosen of bestBids.choosen_bids) {
        const qty = Number(chosen.chosen_qty_kg);
        await buyRequestsApi.decideBid(chosen.bid_id, {
          action: "accept",
          ...(Number.isFinite(qty) && qty > 0 ? { accepted_qty_kg: qty } : {}),
        });
      }
      setStatusMsg(
        `${t("Accepted")} ${bestBids.choosen_bids.length} ${t("selected offers")}.`,
      );
      setBestBids(null);
      await reload();
    } catch (err) {
      setOptError(
        err instanceof Error
          ? err.message
          : "Could not accept all selected offers.",
      );
    } finally {
      setAcceptingBest(false);
    }
  }

  const totalCostNum = Number(bestBids?.total_cost ?? 0);

  return (
    <BuyerShell>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6">
        <Link
          to={isFarmer ? "/buy-requests/eligible" : "/"}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t(isFarmer ? "Eligible wholesale requests" : "Back to marketplace")}
        </Link>

        {error && (
          <p
            role="alert"
            className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive"
          >
            {t(error)}
          </p>
        )}

        {statusMsg && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-3 text-sm font-semibold text-primary"
          >
            <CheckCircle2 className="size-4" />
            {t(statusMsg)}
          </p>
        )}

        {loading || !detail ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : (
          <>
            {/* Buyer Post Card (farmer/detail view in normal mode; Edit button + full editor when editing) */}
            <section className="space-y-5 rounded-2xl border bg-card p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="font-display text-2xl font-bold">
                    {language === "bn"
                      ? detail.crop_name_bn || detail.crop_name_en
                      : detail.crop_name_en || detail.crop_name_bn}
                  </h1>

                  {(detail.buyer_name ||
                    detail.buyer_company ||
                    detail.buyer_type) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                      {detail.buyer_name && (
                        <span>
                          {t("Buyer")}:{" "}
                          <strong className="text-foreground">
                            {detail.buyer_name}
                          </strong>
                        </span>
                      )}
                      {detail.buyer_company && (
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          <Building2 className="size-3.5 text-primary" aria-hidden />
                          {detail.buyer_company}
                        </span>
                      )}
                      {detail.buyer_type && (
                        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                          {t(detail.buyer_type)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-secondary px-3 py-1 text-xs font-bold uppercase text-secondary-foreground">
                    {t(detail.status)}
                  </span>

                  {isOwnerBuyer && !isEditingPost && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={openEditMode}
                      className="gap-1.5 rounded-xl"
                    >
                      <Pencil className="size-3.5" />
                      {t("Edit post")}
                    </Button>
                  )}
                </div>
              </div>

              {/* Highlighted Total Needed vs Remaining */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border-2 border-primary/40 bg-primary/10 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-primary">
                    {t("Total amount needed")}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-foreground">
                    {fmtMoney(detail.quantity_kg)} {unit}
                  </p>
                </div>

                <div className="rounded-2xl border-2 border-amber-500/40 bg-amber-500/12 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    {t("Still needed")}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-amber-950 dark:text-amber-100">
                    {fmtMoney(detail.remaining_qty_kg)} {unit}
                  </p>
                </div>

                <div className="rounded-2xl border bg-muted/40 p-4">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {t("Already agreed")}
                  </p>
                  <p className="mt-1 text-xl font-bold text-primary">
                    {fmtMoney(detail.filled_qty_kg)} {unit}
                  </p>
                </div>
              </div>

              {/* The request's photos and videos (uploaded when it was created or in edit mode) */}
              {!isEditingPost && (
                <PostMediaGallery kind="buy_request" postId={detail.request_id} title="Photos and videos" />
              )}

              {/* Plain neutral Quality Notes (no colored stripe) */}
              {detail.quality_notes && (
                <div className="rounded-2xl border bg-muted/40 p-4">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <ClipboardCheck className="size-4" aria-hidden />
                    {t("Quality requirements & notes")}
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-foreground">
                    {detail.quality_notes}
                  </p>
                </div>
              )}

              <dl className="grid gap-4 border-t pt-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Price range")}
                  </dt>
                  <dd className="font-semibold">
                    ৳{detail.price_low} – ৳{detail.price_high} / {unit}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Allowed area")}
                  </dt>
                  <dd className="font-semibold">
                    {language === "bn"
                      ? detail.catchment_label_bn || detail.catchment_label_en
                      : detail.catchment_label_en || detail.catchment_label_bn}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Latest date you need the crop")}
                  </dt>
                  <dd className="font-semibold">
                    {formatLongDate(detail.needed_by, language) ?? detail.needed_by}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">
                    {t("Where to deliver")}
                  </dt>
                  <dd className="font-medium">
                    {(language === "bn"
                      ? detail.delivery_union_bn || detail.delivery_union_en
                      : detail.delivery_union_en || detail.delivery_union_bn) +
                      ` — ${detail.delivery_address}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Offers close on")}
                  </dt>
                  <dd className="font-medium">
                    {formatLongDate(detail.bids_close_at, language) ??
                      new Date(detail.bids_close_at).toLocaleString()}
                  </dd>
                </div>
              </dl>

              {/* Edit mode only: status, notes, deadline, catchment, and photo/video management */}
              {isOwnerBuyer && isEditingPost && (
                <form
                  onSubmit={handleSavePostEdit}
                  className="space-y-4 rounded-2xl border bg-muted/25 p-5"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold">{t("Edit post details")}</h2>
                    <button
                      type="button"
                      onClick={() => setIsEditingPost(false)}
                      className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t("Cancel editing")}
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>{t("Status")}</span>
                      <select
                        value={editStatus}
                        onChange={(e) =>
                          setEditStatus(
                            e.target.value as "open" | "closed" | "cancelled",
                          )
                        }
                        className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm font-normal"
                      >
                        <option value="open">{t("Open")}</option>
                        <option value="closed">{t("Closed")}</option>
                        <option value="cancelled">{t("Cancelled")}</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs font-semibold">
                      <span>{t("Offers close on")}</span>
                      <input
                        type="datetime-local"
                        value={editBidsCloseAt}
                        onChange={(e) => setEditBidsCloseAt(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm font-normal"
                      />
                    </label>

                    <label className="block space-y-1 text-xs font-semibold">
                      <span>{t("Allowed area level")}</span>
                      <select
                        value={editCatchmentLevel}
                        onChange={(e) =>
                          setEditCatchmentLevel(e.target.value as CatchmentLevel)
                        }
                        className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm font-normal"
                      >
                        <option value="country">{t("Country")}</option>
                        <option value="division">{t("Division")}</option>
                        <option value="district">{t("District")}</option>
                        <option value="upazila">{t("Upazila")}</option>
                        <option value="union">{t("Union")}</option>
                      </select>
                    </label>

                    {editCatchmentLevel !== "country" && (
                      <label className="block space-y-1 text-xs font-semibold">
                        <span>{t("Area ID")}</span>
                        <input
                          type="number"
                          min="1"
                          value={editCatchmentId}
                          onChange={(e) => setEditCatchmentId(e.target.value)}
                          className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm font-normal"
                        />
                      </label>
                    )}

                    <label className="block space-y-1 text-xs font-semibold sm:col-span-2">
                      <span>{t("Quality requirements & notes")}</span>
                      <textarea
                        rows={3}
                        value={editQualityNotes}
                        onChange={(e) => setEditQualityNotes(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                  </div>

                  <div className="rounded-xl border bg-card p-3.5">
                    <PostMediaSection
                      kind="buy_request"
                      postId={detail.request_id}
                      title="Photos and videos"
                      hideWhenEmpty={false}
                    />
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setIsEditingPost(false)}
                    >
                      {t("Cancel")}
                    </Button>
                    <Button type="submit" disabled={busy} className="font-bold">
                      {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                      {t(busy ? "Saving…" : "Save changes")}
                    </Button>
                  </div>
                </form>
              )}
            </section>

            {isOwnerBuyer ? (
              <>
                {/* Best Bids Optimizer Section */}
                <section className="space-y-5 rounded-2xl border border-primary/25 bg-card p-6 shadow-xs">
                  <div className="space-y-1">
                    <h2 className="flex items-center gap-2 text-lg font-bold">
                      <Sparkles className="size-5 text-primary" aria-hidden />
                      {t("Find Best Combination of Offers")}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Uses price, delivery road distance, pickup stop fees, and farmer rating to pick the lowest risk-adjusted cost.",
                      )}
                    </p>
                  </div>

                  {/* Optional Optimizer Parameters */}
                  <div className="grid gap-4 rounded-xl border bg-muted/30 p-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <label htmlFor="opt-alpha">
                          {t("Cost vs. Rating balance (alpha)")}
                        </label>
                        <span className="rounded bg-primary/10 px-2 py-0.5 font-bold text-primary">
                          {alpha.toFixed(2)}
                        </span>
                      </div>
                      <input
                        id="opt-alpha"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={alpha}
                        onChange={(e) => setAlpha(Number(e.target.value))}
                        className="w-full accent-primary"
                      />
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t(
                          "Alpha (0 to 1) controls how much lower-rated farmers are penalized. At alpha = 1.0, rating is ignored and selection uses pure price + delivery cost. At alpha = 0.0, maximum rating penalty (up to 100%) is applied to low-rated farmers; default 0.60 applies 40% of that penalty.",
                        )}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="opt-cutoff"
                        className="block text-xs font-semibold"
                      >
                        {t("Minimum farmer rating (cutoff)")}
                      </label>
                      <input
                        id="opt-cutoff"
                        type="number"
                        min={0}
                        max={5}
                        step={0.1}
                        value={cutoffRating}
                        onChange={(e) =>
                          setCutoffRating(
                            Math.min(5, Math.max(0, Number(e.target.value) || 0)),
                          )
                        }
                        className="w-full rounded-xl border bg-background px-3 py-2 text-sm"
                      />
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t(
                          "Rated farmers below this score are excluded. Set 0 to allow all rated farmers.",
                        )}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <span className="block text-xs font-semibold">
                        {t("New farmers (no rating yet)")}
                      </span>
                      <label className="flex cursor-pointer items-center gap-2 rounded-xl border bg-background px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          checked={includeNewFarmers}
                          onChange={(e) => setIncludeNewFarmers(e.target.checked)}
                          className="size-4 accent-primary"
                        />
                        <span>{t("Include unrated farmers")}</span>
                      </label>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t(
                          "When enabled, new farmers are scored with a neutral default rating (3.5/5) instead of being skipped.",
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      disabled={optimizing || detail.bids.length === 0}
                      onClick={() => void handleOptimize()}
                      className="min-h-10 gap-2 rounded-xl px-5 font-bold"
                    >
                      {optimizing ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Sparkles className="size-4" />
                      )}
                      {t(optimizing ? "Calculating…" : "Generate best offers")}
                    </Button>

                    {bestBids && bestBids.choosen_bids.length > 0 && (
                      <Button
                        type="button"
                        variant="default"
                        disabled={acceptingBest}
                        onClick={() => void handleAcceptSelected()}
                        className="min-h-10 gap-2 rounded-xl bg-emerald-600 px-5 font-bold text-white hover:bg-emerald-700"
                      >
                        {acceptingBest ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="size-4" />
                        )}
                        {t("Accept selected")} ({bestBids.choosen_bids.length})
                      </Button>
                    )}
                  </div>

                  {optError && (
                    <p
                      role="alert"
                      className="rounded-xl bg-destructive/10 px-4 py-2.5 text-sm font-semibold text-destructive"
                    >
                      {optError}
                    </p>
                  )}

                  {bestBids && (
                    <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div className="rounded-xl border bg-card p-3">
                          <p className="text-[11px] text-muted-foreground">
                            {t("Covered amount")}
                          </p>
                          <p className="text-base font-bold text-primary">
                            {fmtMoney(bestBids.fulfilled)} /{" "}
                            {fmtMoney(bestBids.needed_qty_kg)} {unit}
                          </p>
                        </div>
                        <div className="rounded-xl border bg-card p-3">
                          <p className="text-[11px] text-muted-foreground">
                            {t("Goods cost")}
                          </p>
                          <p className="text-base font-bold">
                            ৳{fmtMoney(bestBids.goods_cost)}
                          </p>
                        </div>
                        <div className="rounded-xl border bg-card p-3">
                          <p className="text-[11px] text-muted-foreground">
                            {t("Delivery cost (est.)")}
                          </p>
                          <p className="text-base font-bold">
                            ৳{fmtMoney(bestBids.delivery_cost)}
                          </p>
                        </div>
                        <div className="rounded-xl border bg-card p-3">
                          <p className="text-[11px] text-muted-foreground">
                            {t("Total landed cost")}
                          </p>
                          <p className="text-base font-bold text-foreground">
                            ৳{fmtMoney(bestBids.total_cost)}
                          </p>
                          {bestBids.avg_cost_per_kg !== null &&
                            bestBids.avg_cost_per_kg !== undefined && (
                              <p className="text-[11px] text-muted-foreground">
                                Avg ৳{fmtMoney(bestBids.avg_cost_per_kg)} / {unit}
                              </p>
                            )}
                        </div>
                      </div>

                      {bestBids.choosen_bids.length > 0 && totalCostNum > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span>{t("Cost contribution by selected farmer")}</span>
                            <span className="text-muted-foreground">
                              100% = ৳{fmtMoney(bestBids.total_cost)}
                            </span>
                          </div>
                          <div className="flex h-5 w-full overflow-hidden rounded-full border bg-muted">
                            {bestBids.choosen_bids.map((c, idx) => {
                              const pct = (Number(c.line_total) / totalCostNum) * 100;
                              const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                              return (
                                <div
                                  key={c.bid_id}
                                  style={{ width: `${Math.max(pct, 2)}%` }}
                                  title={`${c.farmer_name}: ৳${fmtMoney(c.line_total)} (${pct.toFixed(1)}%)`}
                                  className={`${color} h-full border-r border-background/40 transition-all last:border-r-0`}
                                />
                              );
                            })}
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                            {bestBids.choosen_bids.map((c, idx) => {
                              const pct = (Number(c.line_total) / totalCostNum) * 100;
                              const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                              return (
                                <span
                                  key={c.bid_id}
                                  className="inline-flex items-center gap-1.5"
                                >
                                  <span className={`size-2.5 rounded-full ${color}`} />
                                  <span className="font-semibold">
                                    {c.farmer_name}
                                  </span>
                                  <span className="text-muted-foreground">
                                    ৳{fmtMoney(c.line_total)} ({pct.toFixed(1)}%)
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {bestBids.choosen_bids.length > 0 && (
                        <ul className="space-y-2">
                          {bestBids.choosen_bids.map((c, idx) => {
                            const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                            const pct =
                              totalCostNum > 0
                                ? (Number(c.line_total) / totalCostNum) * 100
                                : 0;
                            return (
                              <li
                                key={c.bid_id}
                                className="flex flex-col justify-between gap-2 rounded-xl border bg-card p-3.5 text-sm sm:flex-row sm:items-center"
                              >
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`size-2.5 rounded-full ${color}`}
                                    />
                                    <span className="font-bold">
                                      {c.farmer_name}
                                    </span>
                                    {c.farmer_rating !== null &&
                                      c.farmer_rating !== undefined && (
                                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                                          <Star className="size-3 fill-amber-400 text-amber-400" />
                                          {Number(c.farmer_rating).toFixed(2)}
                                        </span>
                                      )}
                                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                      {pct.toFixed(1)}% {t("share")}
                                    </span>
                                  </div>
                                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                    <span className="inline-flex items-center gap-1">
                                      <Package className="size-3.5" />
                                      {t("Take")}:{" "}
                                      <strong className="text-foreground">
                                        {fmtMoney(c.chosen_qty_kg)} {unit}
                                      </strong>
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Truck className="size-3.5" />
                                      {fmtMoney(c.distance_km)} km
                                      {c.distance_is_estimate
                                        ? ` (${t("est.")})`
                                        : ""}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <MapPin className="size-3.5" />
                                      {language === "bn"
                                        ? c.pickup_union_bn || c.pickup_union_en
                                        : c.pickup_union_en || c.pickup_union_bn}
                                    </span>
                                  </p>
                                </div>

                                <div className="text-left sm:text-right">
                                  <p className="text-base font-extrabold text-primary">
                                    ৳{fmtMoney(c.line_total)}
                                  </p>
                                  <p className="text-[11px] text-muted-foreground">
                                    {t("Goods")}: ৳{fmtMoney(c.goods_cost)} ·{" "}
                                    {t("Delivery")}: ৳{fmtMoney(c.delivery_cost)}
                                  </p>
                                  <p className="text-[11px] font-semibold text-foreground">
                                    ৳{fmtMoney(c.landed_cost_per_kg)} / {unit}{" "}
                                    {t("landed")}
                                  </p>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {bestBids.notes.length > 0 && (
                        <ul className="list-disc space-y-1 rounded-xl border bg-amber-500/10 px-6 py-3 text-xs text-amber-900 dark:text-amber-200">
                          {bestBids.notes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </section>

                {/* All Offers From Farmers Section */}
                <section className="space-y-4 rounded-2xl border bg-card p-6 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold">
                        {t("Offers from farmers")}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {t("Total offers")}: {detail.bids.length}
                      </p>
                    </div>

                    {detail.bids.length > 1 && (
                      <div className="flex items-center gap-2">
                        <ArrowUpDown
                          className="size-4 text-muted-foreground"
                          aria-hidden
                        />
                        <select
                          aria-label={t("Sort offers")}
                          value={sortBy}
                          onChange={(e) => setSortBy(e.target.value as BidSortKey)}
                          className="h-9 rounded-xl border bg-background px-3 text-xs font-semibold"
                        >
                          <option value="price_asc">
                            {t("Price: Low to High")}
                          </option>
                          <option value="price_desc">
                            {t("Price: High to Low")}
                          </option>
                          <option value="qty_desc">
                            {t("Amount: High to Low")}
                          </option>
                          <option value="rating_desc">
                            {t("Rating: High to Low")}
                          </option>
                        </select>
                      </div>
                    )}
                  </div>

                  {detail.bids.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t("No offers received yet.")}
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {sortedBids.map((bid) => {
                        const knownRating = ratingByBidId.get(bid.bid_id);
                        const pickupUnion =
                          language === "bn"
                            ? bid.pickup_union_bn || bid.pickup_union_en
                            : bid.pickup_union_en || bid.pickup_union_bn;

                        return (
                          <li
                            key={bid.bid_id}
                            className="flex flex-col justify-between gap-4 rounded-2xl border bg-background/60 p-4 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0 flex-1 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-base font-bold text-foreground">
                                  {bid.farmer_name}
                                </span>
                                <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-bold uppercase text-secondary-foreground">
                                  {t(bid.status)}
                                </span>
                                {knownRating !== undefined && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-200">
                                    <Star className="size-3.5 fill-amber-400 text-amber-400" />
                                    {knownRating.toFixed(2)}
                                  </span>
                                )}
                              </div>

                              {/* Color hierarchy: 1. Offered price, 2. Can provide, 3. Ready by */}
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                <div className="rounded-xl border-2 border-emerald-500/50 bg-emerald-500/15 px-3.5 py-2.5">
                                  <span className="block text-[11px] font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                                    {t("Offered price")}
                                  </span>
                                  <span className="text-lg font-black text-emerald-950 dark:text-emerald-100">
                                    ৳{fmtMoney(bid.price_per_kg)} / {unit}
                                  </span>
                                </div>

                                <div className="rounded-xl border border-sky-500/40 bg-sky-500/12 px-3.5 py-2.5">
                                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-300">
                                    {t("Can provide")}
                                  </span>
                                  <span className="text-base font-bold text-sky-950 dark:text-sky-100">
                                    {fmtMoney(bid.offered_qty_kg)} {unit}
                                  </span>
                                </div>

                                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5">
                                  <span className="block text-[11px] font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
                                    {t("Ready by")}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-sm font-semibold text-amber-950 dark:text-amber-100">
                                    <CalendarClock className="size-3.5" />
                                    {formatLongDate(bid.ready_by, language) ??
                                      bid.ready_by}
                                  </span>
                                </div>
                              </div>

                              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <MapPin className="size-3.5 shrink-0 text-primary" />
                                <span>
                                  {pickupUnion} — {bid.pickup_address}
                                </span>
                              </p>

                              {bid.accepted_qty_kg !== null &&
                                bid.accepted_qty_kg !== undefined && (
                                  <p className="text-xs font-semibold text-primary">
                                    {t("Accepted amount")}:{" "}
                                    {fmtMoney(bid.accepted_qty_kg)} {unit}
                                  </p>
                                )}
                              {bid.note && (
                                <p className="rounded-lg bg-muted/40 px-3 py-1.5 text-xs italic text-muted-foreground">
                                  {bid.note}
                                </p>
                              )}
                            </div>

                            {bid.status === "submitted" && (
                              <div className="flex flex-wrap items-center gap-2 sm:w-52 sm:flex-col sm:items-stretch">
                                <input
                                  type="number"
                                  min="0.01"
                                  step="0.01"
                                  placeholder={`${t("Amount to accept")} (${bid.offered_qty_kg} ${unit})`}
                                  value={acceptQtyMap[bid.bid_id] ?? ""}
                                  onChange={(e) =>
                                    setAcceptQtyMap((prev) => ({
                                      ...prev,
                                      [bid.bid_id]: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded-lg border bg-background px-2.5 py-2 text-xs"
                                />
                                <div className="flex gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="flex-1"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleDecision(bid.bid_id, "accept")
                                    }
                                  >
                                    {t("Accept")}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="flex-1"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleDecision(bid.bid_id, "reject")
                                    }
                                  >
                                    {t("Reject")}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            ) : isFarmer ? (
              <section className="space-y-4 rounded-2xl border bg-card p-6 shadow-xs">
                <h2 className="text-lg font-bold">{t("Send a supply offer")}</h2>

                {detail.bids.length > 0 ? (
                  <div className="space-y-3 rounded-xl border bg-muted/20 p-4 text-sm">
                    {detail.bids.map((myBid) => (
                      <div
                        key={myBid.bid_id}
                        className="flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-semibold">
                            {t("Status")}: {t(myBid.status)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {myBid.offered_qty_kg} {unit} @ ৳{myBid.price_per_kg}{" "}
                            / {unit} · {t("Ready by")}:{" "}
                            {formatLongDate(myBid.ready_by, language) ??
                              myBid.ready_by}
                          </p>
                          {myBid.accepted_qty_kg !== null &&
                            myBid.accepted_qty_kg !== undefined && (
                              <p className="text-xs font-semibold text-primary">
                                {t("Accepted amount")}: {myBid.accepted_qty_kg}{" "}
                                {unit}
                              </p>
                            )}
                        </div>
                        <div className="flex gap-2">
                          {myBid.status === "submitted" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                void handleDecision(myBid.bid_id, "withdraw")
                              }
                            >
                              {t("Withdraw")}
                            </Button>
                          )}
                          {myBid.status === "withdrawn" && (
  <div className="flex flex-wrap gap-2">
    <Button
      type="button"
      size="sm"
      disabled={busy}
      onClick={() => openResubmitEditor(myBid)}
    >
      {t("Update & resubmit")}
    </Button>
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={() => void handleDecision(myBid.bid_id, "resubmit")}
    >
      {t("Resubmit as-is")}
    </Button>
  </div>
                          )}

                          {resubmittingBidId === myBid.bid_id && (
                            <form
                              onSubmit={(e) => void handleResubmitWithUpdate(e, myBid.bid_id)}
                              className="mt-3 grid w-full gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2"
                            >
                              <label className="block space-y-1 text-xs font-semibold">
                                <span>
                                  {t("How much can you supply?")} ({unit})
                                </span>
                                <input
                                  type="number"
                                  min="0.01"
                                  step="0.01"
                                  value={resubmitQty}
                                  onChange={(e) => setResubmitQty(e.target.value)}
                                  className="w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
                                />
                              </label>

                              <label className="block space-y-1 text-xs font-semibold">
                                <span>
                                  {t("Your price per")} {unit} (BDT)
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={resubmitPrice}
                                  onChange={(e) => setResubmitPrice(e.target.value)}
                                  placeholder={`৳${detail.price_low} – ৳${detail.price_high}`}
                                  className="w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
                                />
                              </label>

                              <label className="block space-y-1 text-xs font-semibold">
                                <span>{t("When is your crop ready?")}</span>
                                <input
                                  type="date"
                                  value={resubmitReadyBy}
                                  onChange={(e) => setResubmitReadyBy(e.target.value)}
                                  className="w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
                                />
                              </label>

                              <label className="block space-y-1 text-xs font-semibold">
                                <span>{t("Where can the buyer pick it up?")}</span>
                                <input
                                  type="text"
                                  value={resubmitPickupAddress}
                                  onChange={(e) => setResubmitPickupAddress(e.target.value)}
                                  className="w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
                                />
                              </label>

                              <label className="block space-y-1 text-xs font-semibold sm:col-span-2">
                                <span>{t("Note (optional)")}</span>
                                <input
                                  type="text"
                                  value={resubmitNote}
                                  onChange={(e) => setResubmitNote(e.target.value)}
                                  className="w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
                                />
                              </label>

                              <div className="flex justify-end gap-2 sm:col-span-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() => setResubmittingBidId(null)}
                                >
                                  {t("Cancel")}
                                </Button>
                                <Button type="submit" size="sm" disabled={busy} className="font-bold">
                                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                                  {t(busy ? "Submitting…" : "Send updated offer")}
                                </Button>
                              </div>
                            </form>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <form
                    onSubmit={handleCreateBid}
                    className="grid gap-4 sm:grid-cols-2"
                  >
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>
                        {t("How much can you supply?")} ({unit})
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={offeredQty}
                        onChange={(e) => setOfferedQty(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>
                        {t("Your price per")} {unit} (BDT)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={pricePerKg}
                        onChange={(e) => setPricePerKg(e.target.value)}
                        placeholder={`৳${detail.price_low} – ৳${detail.price_high}`}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>{t("When is your crop ready?")}</span>
                      <input
                        type="date"
                        value={readyBy}
                        onChange={(e) => setReadyBy(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>{t("Where can the buyer pick it up?")}</span>
                      <input
                        type="text"
                        value={pickupAddress}
                        onChange={(e) => setPickupAddress(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold sm:col-span-2">
                      <span>{t("Note (optional)")}</span>
                      <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm font-normal"
                      />
                    </label>
                    <div className="flex justify-end sm:col-span-2">
                      <Button
                        type="submit"
                        disabled={busy}
                        className="min-h-11 rounded-xl px-5 font-bold"
                      >
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : null}
                        {t(busy ? "Submitting…" : "Send offer")}
                      </Button>
                    </div>
                  </form>
                )}
              </section>
            ) : null}
          </>
        )}
      </main>
    </BuyerShell>
  );
}