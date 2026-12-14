import { useId, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { FlaskConical, Handshake, Loader2, MessagesSquare, ShoppingCart, Tag } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { useLiveResource } from "../../hooks/use-live-resource";
import { ApiError } from "../../lib/api";
import { fieldClass } from "../../lib/buyer";
import { formatTaka } from "../../lib/marketplace-query";
import { formatQuantity, unitOf } from "../../lib/units";
import type { ListingDetail } from "../../lib/marketplace-types";
import { tradeApi } from "../../lib/trade-api";
import { formatDateTime, validateSample } from "../../lib/trade-format";
import type { ListingActivity, StartNegotiationBody } from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { OfferForm } from "../trade/OfferForm";
import { ActionError, SuccessNote, TradeStatusBadge } from "../trade/TradeBits";

type OfferMode = "offer" | "asking" | null;

/** Opening offer for a listing; on success the buyer lands in the new negotiation. */
export function OfferDialog({
  listing,
  mode,
  onClose,
  onConflict,
}: {
  listing: ListingDetail;
  mode: OfferMode;
  onClose: () => void;
  onConflict: () => void;
}) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const asking = mode === "asking";

  async function start(body: StartNegotiationBody) {
    try {
      const thread = await tradeApi.startNegotiation(listing.listing_id, body);
      navigate(`/negotiations/${thread.thread_id}`, { state: { created: true } });
    } catch (err) {
      console.log(err)
      if (err instanceof ApiError && err.status === 409) onConflict();
      throw err;
    }
  }

  return (
    <Dialog open={mode !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(asking ? "Buy at the asking price" : "Make an offer")}</DialogTitle>
          <DialogDescription>
            {t("The farmer has 48 hours to accept, reject or counter. Nothing is ordered until an offer is accepted.")}
          </DialogDescription>
        </DialogHeader>
        {mode !== null && (
          <OfferForm
            key={mode}
            mode="start"
            availableKg={listing.available_qty_kg}
            listingId={listing.listing_id}
            unit={unitOf(listing)}
            initial={{
              price: asking ? listing.asking_price_per_kg : "",
              quantity: "",
              deliveryDate: "",
              terms: "",
              message: "",
            }}
            submitLabel="Send offer"
            onSubmit={start}
            onCancel={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Ask the farmer for a small sample (0.1-5 kg, or 1-5 pieces) with an optional note. */
export function SampleRequestDialog({
  listing,
  open,
  onClose,
  onRequested,
  onConflict,
}: {
  listing: ListingDetail;
  open: boolean;
  onClose: () => void;
  onRequested: () => void;
  onConflict: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = validateSample({ quantity, note }, listing.available_qty_kg, unitOf(listing));
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await tradeApi.requestSample(listing.listing_id, result.value);
      setNote("");
      onRequested();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      if (err instanceof ApiError && err.status === 409) onConflict();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Request a sample")}</DialogTitle>
          <DialogDescription>
            {t("Check the quality before a bulk order. The farmer approves or rejects the request.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div>
            <label htmlFor={`${id}-qty`} className="text-sm font-medium">
              {t(unitOf(listing) === "piece" ? "Sample size (pieces)" : "Sample size (kg)")}
            </label>
            <input
              id={`${id}-qty`}
              inputMode={unitOf(listing) === "piece" ? "numeric" : "decimal"}
              className={fieldClass}
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                setError(null);
              }}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t(unitOf(listing) === "piece" ? "Between 1 and 5 pieces." : "Between 0.1 kg and 5 kg.")}</p>
          </div>
          <div>
            <label htmlFor={`${id}-note`} className="text-sm font-medium">
              {t("Note to the farmer")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
            </label>
            <textarea
              id={`${id}-note`}
              rows={3}
              maxLength={TRADE_LIMITS.note}
              className={fieldClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <ActionError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t("Send request")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What the buyer already has going on with this listing. */
export function ListingActivityNotes({ activity }: { activity: ListingActivity }) {
  const { t } = useLanguage();
  const sample = activity.outstanding_sample;
  if (!activity.open_thread_id && !sample && activity.orders.length === 0) return null;
  return (
    <ul className="space-y-2 text-sm">
      {activity.open_thread_id && (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-secondary/60 p-3">
          <span className="flex items-center gap-2">
            <MessagesSquare className="size-4 text-primary" />
            {t("You are negotiating on this listing.")}
          </span>
          <Button size="sm" asChild>
            <Link to={`/negotiations/${activity.open_thread_id}`}>{t("Continue negotiation")}</Link>
          </Button>
        </li>
      )}
      {sample && (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3">
          <span className="flex items-center gap-2">
            <FlaskConical className="size-4 text-primary" />
            {t("Sample requested")}: {t(formatQuantity(sample.quantity_kg, unitOf(sample.listing)))}
            <TradeStatusBadge kind="sample" status={sample.status} />
          </span>
          <Link to="/samples" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {t("My sample requests")}
          </Link>
        </li>
      )}
      {activity.orders.map((order) => (
        <li key={order.order_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3">
          <span className="flex items-center gap-2">
            <Handshake className="size-4 text-primary" />
            {t("You ordered this")} · {t(formatDateTime(order.confirmed_at))}
            <TradeStatusBadge kind="order" status={order.status} />
          </span>
          <Link to={`/orders/${order.order_id}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {t("View order")}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Buying actions on the listing page: offer, buy at asking price, sample, history. */
export function BuyerTradeActions({ listing }: { listing: ListingDetail }) {
  const { t } = useLanguage();
  const activity = useLiveResource(listing.listing_id, (signal) => tradeApi.myActivity(listing.listing_id, signal));
  const [offerMode, setOfferMode] = useState<OfferMode>(null);
  // "Make an offer" on a card elsewhere (e.g. the agricultural intelligence page) opens the form here.
  const routeState = useLocation().state as { offer?: boolean } | null;
  const [offerRequested, setOfferRequested] = useState(() => routeState?.offer === true);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const data = activity.state.status === "success" ? activity.state.data : null;
  const canSample = Number(listing.available_qty_kg) >= TRADE_LIMITS.minSampleKg;

  return (
    <section aria-label={t("Buy this crop")} className="space-y-3 rounded-lg border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <ShoppingCart className="size-4 text-primary" />
        {t("Buy this crop")}
      </h2>
      {activity.state.status === "loading" && (
        <div role="status" aria-label={t("Loading…")} className="space-y-2">
          <Skeleton className="h-9 w-full" />
        </div>
      )}
      {activity.state.status === "error" && (
        <div className="space-y-2">
          <ActionError message={activity.state.error.message} />
          <Button variant="outline" size="sm" onClick={activity.reload}>
            {t("Try again")}
          </Button>
        </div>
      )}
      {data && (
        <>
          <ListingActivityNotes activity={data} />
          {!data.open_thread_id && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Button onClick={() => setOfferMode("offer")}>
                <Tag />
                {t("Make an offer")}
              </Button>
              <Button variant="outline" onClick={() => setOfferMode("asking")}>
                <Handshake />
                {t("Buy at")} {t(formatTaka(listing.asking_price_per_kg))}
              </Button>
            </div>
          )}
          {!data.outstanding_sample && canSample && (
            <Button variant="ghost" className="w-full" onClick={() => setSampleOpen(true)}>
              <FlaskConical />
              {t("Request a sample")}
            </Button>
          )}
          <SuccessNote message={notice} />
          <OfferDialog
            listing={listing}
            mode={offerMode ?? (offerRequested && !data.open_thread_id ? "offer" : null)}
            onClose={() => {
              setOfferMode(null);
              setOfferRequested(false);
            }}
            onConflict={activity.refresh}
          />
          <SampleRequestDialog
            listing={listing}
            open={sampleOpen}
            onClose={() => setSampleOpen(false)}
            onConflict={activity.refresh}
            onRequested={() => {
              setSampleOpen(false);
              setNotice("Sample requested. The farmer will answer soon.");
              activity.refresh();
            }}
          />
        </>
      )}
    </section>
  );
}
