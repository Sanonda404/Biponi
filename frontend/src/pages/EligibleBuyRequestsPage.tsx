import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, MapPin, Package, Sprout } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type { BuyRequestItem } from "../types/buyRequests";

export function EligibleBuyRequestsPage() {
  const { t, language } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [hasCrops, setHasCrops] = useState(true);
  const [requests, setRequests] = useState<BuyRequestItem[]>([]);
  const [error, setError] = useState("");

  // Inline quick bid state per request_id
  const [openBidRequestId, setOpenBidRequestId] = useState<string | null>(null);
  const [offeredQty, setOfferedQty] = useState("");
  const [pricePerKg, setPricePerKg] = useState("");
  const [readyBy, setReadyBy] = useState("");
  const [pickupAddress, setPickupAddress] = useState("");
  const [note, setNote] = useState("");
  const [submittingBid, setSubmittingBid] = useState(false);
  const [bidMessage, setBidMessage] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const myCrops = await buyRequestsApi.listMyCrops();
        if (!active) return;
        if (myCrops.length === 0) {
          setHasCrops(false);
          setRequests([]);
          return;
        }
        setHasCrops(true);
        const eligible = await buyRequestsApi.listBuyRequests({
          eligible_for_me: true,
          status: "open",
        });
        if (!active) return;
        setRequests(eligible);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not load eligible wholesale requests.",
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function handleQuickBid(req: BuyRequestItem) {
    if (submittingBid) return;
    const qty = Number(offeredQty);
    const price = Number(pricePerKg);
    const low = Number(req.price_low);
    const high = Number(req.price_high);

    if (!Number.isFinite(qty) || qty <= 0) {
      setBidMessage("Enter a valid quantity in kg.");
      return;
    }
    if (!Number.isFinite(price) || price < low || price > high) {
      setBidMessage(`Price must be between ${low} and ${high}.`);
      return;
    }
    if (!readyBy || !pickupAddress.trim()) {
      setBidMessage("Enter ready-by date and pickup address.");
      return;
    }

    setSubmittingBid(true);
    setBidMessage("");
    try {
      await buyRequestsApi.createBid(req.request_id, {
        offered_qty_kg: qty,
        price_per_kg: price,
        ready_by: readyBy,
        pickup_address: pickupAddress.trim(),
        note: note.trim() || null,
      });
      setOpenBidRequestId(null);
      setOfferedQty("");
      setPricePerKg("");
      setReadyBy("");
      setPickupAddress("");
      setNote("");
      setBidMessage("Bid submitted successfully.");
    } catch (err) {
      setBidMessage(
        err instanceof Error ? err.message : "Could not submit bid.",
      );
    } finally {
      setSubmittingBid(false);
    }
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/farmer-dashboard"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            <ArrowLeft className="size-4" />
            {t("Back to dashboard")}
          </Link>
          <Link
            to="/farmer-crops"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            <Sprout className="size-4" />
            {t("My farm crops")}
          </Link>
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold">
            {t("Eligible wholesale requests")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "Submit your individual quantity offer for requests matching your crops and catchment area.",
            )}
          </p>
        </div>

        {bidMessage && (
          <p
            role="status"
            className="rounded-md bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary"
          >
            {t(bidMessage)}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          >
            {t(error)}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : !hasCrops ? (
          <div className="space-y-3 rounded-lg border bg-card p-6 text-center shadow-sm">
            <p className="text-sm font-medium">
              {t(
                "Add your crops first to see matching wholesale buy requests in your area.",
              )}
            </p>
            <Link to="/farmer-crops">
              <Button>{t("Go to my crops")}</Button>
            </Link>
          </div>
        ) : requests.length === 0 ? (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            {t("No matching open wholesale requests right now.")}
          </p>
        ) : (
          <div className="space-y-4">
            {requests.map((req) => {
              const cropTitle =
                language === "bn"
                  ? req.crop_name_bn || req.crop_name_en || ""
                  : req.crop_name_en || req.crop_name_bn || "";
              const catchmentTitle =
                language === "bn"
                  ? req.catchment_label_bn || req.catchment_label_en || ""
                  : req.catchment_label_en || req.catchment_label_bn || "";
              const deliveryUnion =
                language === "bn"
                  ? req.delivery_union_bn || req.delivery_union_en
                  : req.delivery_union_en || req.delivery_union_bn;
              const isFormOpen = openBidRequestId === req.request_id;

              return (
                <article
                  key={req.request_id}
                  className="space-y-4 rounded-lg border bg-card p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold">{cropTitle}</h2>
                      {req.buyer_name && (
                        <p className="text-xs text-muted-foreground">
                          {req.buyer_name}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setOpenBidRequestId(
                            isFormOpen ? null : req.request_id,
                          );
                          setBidMessage("");
                        }}
                      >
                        {t("Submit supply bid")}
                      </Button>
                      <Link to={`/buy-requests/${req.request_id}`}>
                        <Button type="button" variant="outline" size="sm">
                          {t("View details & bid")}
                        </Button>
                      </Link>
                    </div>
                  </div>

                  <dl className="grid gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Total target")}
                      </dt>
                      <dd className="font-semibold">
                        {req.quantity_kg} {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Remaining")}
                      </dt>
                      <dd className="font-semibold text-primary">
                        {req.remaining_qty_kg} {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Price range")}
                      </dt>
                      <dd className="font-semibold">
                        ৳{req.price_low} – ৳{req.price_high} / {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Needed by date")}
                      </dt>
                      <dd className="font-semibold">{req.needed_by}</dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    {catchmentTitle && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3.5 text-primary" />
                        {t("Catchment")}: {catchmentTitle}
                      </span>
                    )}
                    {deliveryUnion && (
                      <span className="inline-flex items-center gap-1">
                        <Package className="size-3.5 text-primary" />
                        {t("Delivery point")}: {deliveryUnion}
                      </span>
                    )}
                  </div>

                  {req.quality_notes && (
                    <p className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      {req.quality_notes}
                    </p>
                  )}

                  {isFormOpen && (
                    <div className="grid gap-3 border-t pt-4 sm:grid-cols-2">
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
                          placeholder={`${req.price_low} - ${req.price_high}`}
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
                        <Button
                          type="button"
                          disabled={submittingBid}
                          onClick={() => void handleQuickBid(req)}
                        >
                          {submittingBid ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : null}
                          {t(submittingBid ? "Submitting…" : "Submit bid")}
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
    </BuyerShell>
  );
}