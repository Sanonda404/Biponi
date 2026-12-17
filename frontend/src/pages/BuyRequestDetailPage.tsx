import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type { BuyRequestDetail } from "../types/buyRequests";
import { PostMediaSection } from "../components/media/PostMediaSection";

export function BuyRequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  const { t, language } = useLanguage();
  const { state } = useAuth();

  const [detail, setDetail] = useState<BuyRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Farmer bid form state
  const [offeredQty, setOfferedQty] = useState("");
  const [pricePerKg, setPricePerKg] = useState("");
  const [readyBy, setReadyBy] = useState("");
  const [pickupAddress, setPickupAddress] = useState("");
  const [note, setNote] = useState("");

  // Buyer partial accept state per bid_id
  const [acceptQtyMap, setAcceptQtyMap] = useState<Record<string, string>>({});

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

  useEffect(() => {
    void reload();
  }, [requestId]);

  if (!requestId) return null;

  const isAuthenticated = state.status === "authenticated";
  const isOwnerBuyer =
    isAuthenticated && detail && detail.buyer_id === state.user.user_id;
  const isFarmer = isAuthenticated && state.user.role === "farmer";

  async function handleCreateBid(e: FormEvent) {
    e.preventDefault();
    if (!detail || busy) return;
    const qty = Number(offeredQty);
    const price = Number(pricePerKg);
    const low = Number(detail.price_low);
    const high = Number(detail.price_high);

    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Enter a valid offered quantity in kg.");
      return;
    }
    if (!Number.isFinite(price) || price < low || price > high) {
      setError(`Price must be between ${low} and ${high}.`);
      return;
    }
    if (!readyBy || !pickupAddress.trim()) {
      setError("Enter ready-by date and pickup address.");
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
      setStatusMsg("Bid submitted successfully.");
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

  async function handleRequestStatusChange(
    nextStatus: "open" | "closed" | "cancelled",
  ) {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    try {
      await buyRequestsApi.updateBuyRequest(detail.request_id, {
        status: nextStatus,
      });
      await reload();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update request status.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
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
            className="rounded-md bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          >
            {t(error)}
          </p>
        )}

        {statusMsg && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-2.5 text-sm text-primary"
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
            <section className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold">
                    {language === "bn"
                      ? detail.crop_name_bn || detail.crop_name_en
                      : detail.crop_name_en || detail.crop_name_bn}
                  </h1>
                  {detail.buyer_name && (
                    <p className="text-sm text-muted-foreground">
                      {detail.buyer_name}
                    </p>
                  )}
                </div>
                <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold uppercase">
                  {t(detail.status)}
                </span>
              </div>

              <dl className="grid gap-4 border-t pt-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Total target")}
                  </dt>
                  <dd className="text-base font-bold">
                    {detail.quantity_kg} {t("kg")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Filled")}
                  </dt>
                  <dd className="text-base font-bold text-primary">
                    {detail.filled_qty_kg} {t("kg")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Remaining")}
                  </dt>
                  <dd className="text-base font-bold">
                    {detail.remaining_qty_kg} {t("kg")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Price range")}
                  </dt>
                  <dd className="font-semibold">
                    ৳{detail.price_low} – ৳{detail.price_high} / {t("kg")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Catchment")}
                  </dt>
                  <dd className="font-semibold">
                    {language === "bn"
                      ? detail.catchment_label_bn || detail.catchment_label_en
                      : detail.catchment_label_en || detail.catchment_label_bn}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("Needed by date")}
                  </dt>
                  <dd className="font-semibold">{detail.needed_by}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">
                    {t("Delivery point")}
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
                    {t("Closes at")}
                  </dt>
                  <dd className="font-medium">
                    {new Date(detail.bids_close_at).toLocaleString()}
                  </dd>
                </div>
              </dl>

              {detail.quality_notes && (
                <div className="rounded-md bg-muted/40 p-3 text-sm">
                  <span className="block text-xs font-semibold text-muted-foreground">
                    {t("Quality requirements & notes")}
                  </span>
                  <p className="mt-1">{detail.quality_notes}</p>
                </div>
              )}

              <PostMediaSection
                kind="buy_request"
                postId={detail.request_id}
                title="Photos and videos"
                hideWhenEmpty={!isOwnerBuyer}
              />

              {isOwnerBuyer && (
                <div className="flex flex-wrap gap-2 border-t pt-4">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || detail.status === "open"}
                    onClick={() => void handleRequestStatusChange("open")}
                  >
                    {t("Open")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || detail.status === "closed"}
                    onClick={() => void handleRequestStatusChange("closed")}
                  >
                    {t("Closed")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy || detail.status === "cancelled"}
                    onClick={() => void handleRequestStatusChange("cancelled")}
                  >
                    {t("Cancelled")}
                  </Button>
                </div>
              )}
            </section>

            {isOwnerBuyer ? (
              <section className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold">{t("Farmer bids")}</h2>
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("Total bids")}: {detail.bids.length}
                  </span>
                </div>

                {detail.bids.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("No bids received yet.")}
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {detail.bids.map((bid) => (
                      <li
                        key={bid.bid_id}
                        className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">
                              {bid.farmer_name}
                            </span>
                            <span className="rounded bg-secondary px-2 py-0.5 text-xs font-medium">
                              {t(bid.status)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {t("Offered quantity (kg)")}:{" "}
                            <strong>{bid.offered_qty_kg}</strong> ·{" "}
                            {t("Your price per kg (BDT)")}:{" "}
                            <strong>৳{bid.price_per_kg}</strong> ·{" "}
                            {t("Ready by date")}: <strong>{bid.ready_by}</strong>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {(language === "bn"
                              ? bid.pickup_union_bn || bid.pickup_union_en
                              : bid.pickup_union_en || bid.pickup_union_bn) +
                              ` — ${bid.pickup_address}`}
                          </p>
                          {bid.accepted_qty_kg !== null &&
                            bid.accepted_qty_kg !== undefined && (
                              <p className="text-xs font-semibold text-primary">
                                {t("Accepted quantity")}: {bid.accepted_qty_kg}{" "}
                                {t("kg")}
                              </p>
                            )}
                          {bid.note && (
                            <p className="text-xs italic text-muted-foreground">
                              {bid.note}
                            </p>
                          )}
                        </div>

                        {bid.status === "submitted" && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              placeholder={`${t("Accept quantity (kg)")} (${bid.offered_qty_kg})`}
                              value={acceptQtyMap[bid.bid_id] ?? ""}
                              onChange={(e) =>
                                setAcceptQtyMap((prev) => ({
                                  ...prev,
                                  [bid.bid_id]: e.target.value,
                                }))
                              }
                              className="w-40 rounded-md border bg-background px-2.5 py-1.5 text-xs"
                            />
                            <Button
                              type="button"
                              size="sm"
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
                              disabled={busy}
                              onClick={() =>
                                void handleDecision(bid.bid_id, "reject")
                              }
                            >
                              {t("Reject")}
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : isFarmer ? (
              <section className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
                <h2 className="text-lg font-bold">{t("Submit supply bid")}</h2>

                {detail.bids.length > 0 ? (
                  <div className="space-y-3 rounded-md border bg-muted/20 p-4 text-sm">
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
                            {myBid.offered_qty_kg} {t("kg")} @ ৳
                            {myBid.price_per_kg} / {t("kg")} ·{" "}
                            {t("Ready by date")}: {myBid.ready_by}
                          </p>
                          {myBid.accepted_qty_kg !== null &&
                            myBid.accepted_qty_kg !== undefined && (
                              <p className="text-xs font-semibold text-primary">
                                {t("Accepted quantity")}:{" "}
                                {myBid.accepted_qty_kg} {t("kg")}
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
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void handleDecision(myBid.bid_id, "resubmit")
                              }
                            >
                              {t("Resubmit")}
                            </Button>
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
                    <label className="block text-xs font-medium">
                      {t("Offered quantity (kg)")}
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={offeredQty}
                        onChange={(e) => setOfferedQty(e.target.value)}
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium">
                      {t("Your price per kg (BDT)")}
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={pricePerKg}
                        onChange={(e) => setPricePerKg(e.target.value)}
                        placeholder={`${detail.price_low} - ${detail.price_high}`}
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium">
                      {t("Ready by date")}
                      <input
                        type="date"
                        value={readyBy}
                        onChange={(e) => setReadyBy(e.target.value)}
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium">
                      {t("Pickup address")}
                      <input
                        type="text"
                        value={pickupAddress}
                        onChange={(e) => setPickupAddress(e.target.value)}
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium sm:col-span-2">
                      {t("Note (optional)")}
                      <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <div className="flex justify-end sm:col-span-2">
                      <Button type="submit" disabled={busy}>
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : null}
                        {t(busy ? "Submitting…" : "Submit bid")}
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