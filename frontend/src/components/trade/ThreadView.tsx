import { useId, useState } from "react";
import { Link } from "react-router-dom";
import {
  Check,
  Clock,
  ExternalLink,
  Handshake,
  Loader2,
  Reply,
  Sparkles,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { ApiError } from "../../lib/api";
import { fieldClass } from "../../lib/buyer";
import { formatTaka, listingPath } from "../../lib/marketplace-query";
import { formatQuantity, unitOf } from "../../lib/units";
import { tradeApi } from "../../lib/trade-api";
import { roleLabel } from "../../lib/trade-format";
import type {
  Offer,
  Order,
  StartNegotiationBody,
  ThreadDetail,
  TradeRole,
} from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { ChatPanel } from "./ChatPanel";
import { OfferForm as OfferComposer } from "./OfferForm";
import {
  ActionError,
  ListingRefSummary,
  PartyLine,
  SuccessNote,
  TradeStatusBadge,
} from "./TradeBits";
import { ReputationDialog } from "../reviews/ReputationPanel";
import { cn } from "../../lib/utils";
import { formatDate } from "../../lib/marketplace-query";

type Confirm = "accept" | "reject" | "withdraw" | "close" | null;

const offerFormFrom = (offer: Offer | null, fallbackPrice: string) => ({
  price: offer?.price_per_kg ?? fallbackPrice,
  quantity: offer?.quantity_kg ?? "",
  deliveryDate: offer?.delivery_date ?? "",
  terms: offer?.delivery_terms ?? "",
});

function OfferKeyHighlights({
  offer,
  unit,
  isLatest,
}: {
  offer: Offer;
  unit: ReturnType<typeof unitOf>;
  isLatest?: boolean;
}) {
  const { t } = useLanguage();
  const unitLabel = t(unit === "piece" ? "piece" : "kg");

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      <div
        className={cn(
          "rounded-xl border px-3 py-2",
          isLatest
            ? "border-primary/40 bg-primary/10"
            : "border-primary/20 bg-secondary/50",
        )}
      >
        <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
          {t("Price / kg")}
        </p>
        <p className="mt-0.5 text-xl font-extrabold leading-tight text-primary tabular">
          {t(formatTaka(offer.price_per_kg))}
        </p>
      </div>

      <div className="rounded-xl border bg-background/90 px-3 py-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {t("Quantity")}
        </p>
        <p className="mt-0.5 text-lg font-bold leading-tight text-foreground tabular">
          {Number(offer.quantity_kg).toLocaleString()} {unitLabel}
        </p>
      </div>

      <div className="col-span-2 rounded-xl border bg-background/70 px-3 py-2 sm:col-span-1">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {t("Total")}
        </p>
        <p className="mt-0.5 text-base font-bold leading-tight text-foreground tabular">
          {t(formatTaka(offer.total_amount))}
        </p>
      </div>
    </div>
  );
}

function AlignedOfferHistory({
  offers,
  myRole,
  counterpartyName,
  counterpartyRole,
  unit,
  latestOfferId,
}: {
  offers: Offer[];
  myRole: TradeRole;
  counterpartyName: string;
  counterpartyRole: TradeRole;
  unit: ReturnType<typeof unitOf>;
  latestOfferId: string | null;
}) {
  const { t } = useLanguage();

  if (offers.length === 0) {
    return (
      <p className="rounded-xl border border-dashed bg-card p-4 text-center text-sm text-muted-foreground">
        {t("No offers recorded yet.")}
      </p>
    );
  }

  const ordered = [...offers].reverse();

  return (
    <div className="space-y-3">
      {ordered.map((offer) => {
        const isMine = offer.proposed_by === myRole;
        const isLatest = offer.offer_id === latestOfferId;
        const speakerLabel = isMine
          ? `${t("You")} (${t(roleLabel(myRole))})`
          : `${counterpartyName} (${t(roleLabel(counterpartyRole))})`;

        return (
          <div
            key={offer.offer_id}
            className={cn(
              "flex flex-col",
              isMine ? "items-end" : "items-start",
            )}
          >
            <div className="mb-1 flex items-center gap-2 px-1 text-xs font-semibold text-muted-foreground">
              <span className={isMine ? "text-primary" : "text-foreground"}>
                {speakerLabel}
              </span>
              {isLatest && (
                <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                  {t("Latest")}
                </span>
              )}
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">
                {t(offer.status)}
              </span>
            </div>

            <div
              className={cn(
                "w-full max-w-[94%] space-y-2.5 rounded-2xl border p-3.5 shadow-soft sm:max-w-[86%]",
                isMine
                  ? "rounded-tr-sm border-primary/35 bg-primary/8"
                  : "rounded-tl-sm border-border bg-card",
                isLatest && "ring-2 ring-primary/25",
              )}
            >
              <OfferKeyHighlights offer={offer} unit={unit} isLatest={isLatest} />

              {(offer.delivery_date || offer.delivery_terms || offer.payment_terms) && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {offer.delivery_date && (
                    <span>
                      {t("Delivery")}: <strong className="text-foreground">{t(formatDate(offer.delivery_date))}</strong>
                    </span>
                  )}
                  {offer.payment_terms && (
                    <span>
                      {t("Terms")}: <strong className="text-foreground">{t(offer.payment_terms)}</strong>
                    </span>
                  )}
                  {offer.delivery_terms && (
                    <span className="break-words">{offer.delivery_terms}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The whole negotiation screen for either side. Buttons come only from
 * `thread.permissions`; after any action the server's answer replaces the thread. On a
 * conflict (409) the message is shown and `onConflict` reloads the negotiation.
 */
export function ThreadView({
  thread,
  onChange,
  onOrderCreated,
  onCreateOrder,
  creatingOrder = false,
  onConflict,
}: {
  thread: ThreadDetail;
  onChange: (thread: ThreadDetail) => void;
  onOrderCreated?: (order: Order) => void;
  onCreateOrder?: () => void | Promise<void>;
  creatingOrder?: boolean;
  onConflict?: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reason, setReason] = useState("");
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { permissions: can, my_role: myRole } = thread;
  const pending =
    thread.offers.find((o) => o.offer_id === thread.pending_offer_id) ?? null;
  const latestOffer =
    thread.latest_offer ?? thread.offers[thread.offers.length - 1] ?? null;
  const counterpartyRole: TradeRole = myRole === "buyer" ? "farmer" : "buyer";
  const unit = unitOf(thread.listing);

  function fail(err: unknown) {
    setError(
      err instanceof Error ? err.message : "Something went wrong. Please try again.",
    );
    if (err instanceof ApiError && err.status === 409) onConflict?.();
  }

  async function run(action: () => Promise<ThreadDetail>, success: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      onChange(next);
      setNotice(success);
      setConfirm(null);
      setReason("");
    } catch (err) {
      setConfirm(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const result = await tradeApi.acceptOffer(pending.offer_id);
      onChange(result.thread);
      setNotice(
        result.order
          ? "Offer accepted. Your order is ready."
          : "Price agreed. No order is created yet—next, the buyer creates the order to open the 24-hour payment window.",
      );
      if (result.order) onOrderCreated?.(result.order);
    } catch (err) {
      fail(err);
    } finally {
      setConfirm(null);
      setBusy(false);
    }
  }

  async function submitOffer({
    price_per_kg,
    quantity_kg,
    delivery_date,
    delivery_terms,
    payment_terms,
    advance_amount,
    balance_due_date,
  }: StartNegotiationBody) {
    try {
      const next = await tradeApi.makeOffer(thread.thread_id, {
        price_per_kg,
        quantity_kg,
        delivery_date,
        delivery_terms,
        ...(payment_terms
          ? { payment_terms, advance_amount, balance_due_date }
          : {}),
        parent_offer_id: latestOffer?.offer_id ?? null,
      });
      onChange(next);
      setComposing(false);
      setNotice(pending ? "Counteroffer sent." : "Offer sent.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) onConflict?.();
      throw err;
    }
  }

  const termsNote =
    pending?.payment_terms === "deferred" ||
    pending?.payment_terms === "partial_due_date"
      ? myRole === "farmer"
        ? " The agreed payment terms include a later balance date with no interest."
        : " The agreed payment terms keep the balance due by the date in this offer."
      : "";

  const confirmText: Record<
    Exclude<Confirm, null>,
    { title: string; body: string; action: string }
  > = {
    accept: {
      title: "Agree to this offer?",
      body:
        "This marks the negotiation as agreed and locks the price—it does NOT create an order or reserve stock yet. Next, the buyer creates the order to open a 24-hour payment window, pays (including the 5% platform fee) to confirm, and then chooses transport." +
        termsNote,
      action: "Agree to terms",
    },
    reject: {
      title: "Reject this offer?",
      body: "The negotiation stays open, so either of you can make a new offer.",
      action: "Reject offer",
    },
    withdraw: {
      title: "Withdraw your offer?",
      body: "The negotiation stays open and you can make a new offer.",
      action: "Withdraw offer",
    },
    close: {
      title: "End this negotiation?",
      body: "Nobody can make or accept offers after this. The history is kept.",
      action: "End negotiation",
    },
  };
  const asksReason = confirm === "reject" || confirm === "close";
  const latestIsMine = latestOffer?.proposed_by === myRole;
  const isAgreedWithoutOrder = thread.status === "agreed" && !thread.order_id;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-soft">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <ListingRefSummary listing={thread.listing} />
            <TradeStatusBadge kind="thread" status={thread.status} />
          </div>
          <PartyLine
            party={thread.counterparty}
            role={roleLabel(counterpartyRole)}
            reviews={
              myRole === "buyer" ? (
                <ReputationDialog
                  subject={{
                    kind: "listing",
                    listing_id: thread.listing.listing_id,
                  }}
                  name={thread.counterparty.full_name}
                />
              ) : undefined
            }
          />
          <div className="flex flex-wrap gap-2">
            {myRole === "buyer" && thread.listing.is_available && (
              <Button variant="outline" size="sm" asChild>
                <Link to={listingPath(thread.listing.listing_id)}>
                  <ExternalLink />
                  {t("View listing")}
                </Link>
              </Button>
            )}
            {myRole === "farmer" && (
              <Button variant="outline" size="sm" asChild>
                <Link to={listingPath(thread.listing.listing_id)}>
                  <ExternalLink />
                  {t("Listing summary")}
                </Link>
              </Button>
            )}
            {thread.order_id && (
              <Button size="sm" asChild>
                <Link to={`/orders/${thread.order_id}`}>
                  <Handshake />
                  {t("View order")}
                </Link>
              </Button>
            )}
            {can.can_close && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirm("close")}
                disabled={busy}
              >
                <XCircle />
                {t("End negotiation")}
              </Button>
            )}
          </div>
        </section>

        {isAgreedWithoutOrder && (
          <section className="space-y-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm">
            <div className="flex items-center gap-2 font-semibold text-emerald-950 dark:text-emerald-200">
              <Clock className="size-4 shrink-0" />
              <span>{t("What happens next after agreeing")}</span>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                {t(
                  myRole === "buyer"
                    ? "Stock is not reserved yet. Click Create order to reserve stock and start a 24-hour payment window."
                    : "Stock is not reserved yet. Wait for the buyer to create the order and start the 24-hour payment window.",
                )}
              </li>
              <li>
                {t(
                  "If unpaid after 24 hours, the order cancels automatically and listing stock is restored.",
                )}
              </li>
              <li>
                {t(
                  "Once paid (including the 5% platform fee), the order is confirmed and transport can be arranged.",
                )}
              </li>
            </ul>
            {myRole === "buyer" && onCreateOrder && (
              <div className="pt-1">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void onCreateOrder()}
                  disabled={creatingOrder || busy}
                >
                  {creatingOrder && <Loader2 className="animate-spin" />}
                  {t("Create order (24h pay window)")}
                </Button>
              </div>
            )}
          </section>
        )}

        <SuccessNote message={notice} />
        <ActionError message={error} />

        {/* Always-visible Latest Offer spotlight */}
        {latestOffer && (
          <section
            aria-labelledby={`${id}-latest`}
            className={cn(
              "space-y-3 rounded-2xl border p-4 shadow-soft",
              latestIsMine
                ? "border-primary/35 bg-primary/5"
                : "border-clay/40 bg-accent/35",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-primary" aria-hidden />
                <h2
                  id={`${id}-latest`}
                  className="font-display text-base font-bold text-foreground"
                >
                  {t("Latest offer")}
                </h2>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-bold",
                    latestIsMine
                      ? "bg-primary text-primary-foreground"
                      : "bg-clay text-clay-foreground",
                  )}
                >
                  {latestIsMine
                    ? `${t("You")} (${t(roleLabel(myRole))})`
                    : `${thread.counterparty.full_name} (${t(roleLabel(counterpartyRole))})`}
                </span>
              </div>
              <span className="text-xs font-semibold text-muted-foreground">
                {pending
                  ? t(
                      pending.proposed_by === myRole
                        ? "Waiting for their answer"
                        : "Waiting for your answer",
                    )
                  : t(latestOffer.status)}
              </span>
            </div>

            <OfferKeyHighlights offer={latestOffer} unit={unit} isLatest />

            {pending && (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {can.can_accept && (
                  <Button onClick={() => setConfirm("accept")} disabled={busy}>
                    <Check />
                    {t("Accept")}
                  </Button>
                )}
                {can.can_make_offer && !composing && (
                  <Button
                    variant="outline"
                    onClick={() => setComposing(true)}
                    disabled={busy}
                  >
                    <Reply />
                    {t("Counteroffer")}
                  </Button>
                )}
                {can.can_reject && (
                  <Button
                    variant="outline"
                    onClick={() => setConfirm("reject")}
                    disabled={busy}
                  >
                    <X />
                    {t("Reject")}
                  </Button>
                )}
                {can.can_withdraw && (
                  <Button
                    variant="outline"
                    onClick={() => setConfirm("withdraw")}
                    disabled={busy}
                  >
                    <Undo2 />
                    {t("Withdraw")}
                  </Button>
                )}
              </div>
            )}
          </section>
        )}

        {!pending && can.can_make_offer && !composing && (
          <div className="rounded-2xl border border-dashed bg-card p-4 text-sm">
            <p className="text-muted-foreground">
              {t("There is no offer waiting. Either of you can make a new offer.")}
            </p>
            <Button className="mt-3" onClick={() => setComposing(true)}>
              {t("Make a new offer")}
            </Button>
          </div>
        )}

        {composing && can.can_make_offer && (
          <section className="rounded-2xl border bg-card p-4 shadow-soft">
            <h2 className="mb-3 font-display text-lg font-semibold">
              {t(pending ? "Your counteroffer" : "Your new offer")}
            </h2>
            <OfferComposer
              mode="counter"
              availableKg={thread.listing.available_qty_kg}
              unit={unit}
              initial={offerFormFrom(
                latestOffer,
                thread.listing.asking_price_per_kg,
              )}
              submitLabel={pending ? "Send counteroffer" : "Send offer"}
              role={myRole}
              onSubmit={submitOffer}
              onCancel={() => setComposing(false)}
            />
          </section>
        )}

        <section aria-labelledby={`${id}-history`} className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 id={`${id}-history`} className="font-display text-lg font-semibold">
              {t("Offer history")}
            </h2>
            <span className="text-xs text-muted-foreground">
              {t("Right = You · Left = Opposite party")}
            </span>
          </div>
          <AlignedOfferHistory
            offers={thread.offers}
            myRole={myRole}
            counterpartyName={thread.counterparty.full_name}
            counterpartyRole={counterpartyRole}
            unit={unit}
            latestOfferId={latestOffer?.offer_id ?? null}
          />
        </section>
      </div>

      <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
        <ChatPanel
          threadId={thread.thread_id}
          canMessage={can.can_message}
          myRole={myRole}
        />
      </div>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && !busy && setConfirm(null)}
      >
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(confirmText[confirm].title)}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(confirmText[confirm].body)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {confirm === "accept" && pending && (
                <p className="rounded-md bg-muted p-3 text-sm">
                  {t(formatQuantity(pending.quantity_kg, unit))} ×{" "}
                  {t(formatTaka(pending.price_per_kg))} ={" "}
                  <strong className="text-primary">
                    {t(formatTaka(pending.total_amount))}
                  </strong>
                </p>
              )}
              {asksReason && (
                <div>
                  <label htmlFor={`${id}-reason`} className="text-sm font-medium">
                    {t("Reason")}{" "}
                    <span className="font-normal text-muted-foreground">
                      ({t("optional")})
                    </span>
                  </label>
                  <textarea
                    id={`${id}-reason`}
                    rows={2}
                    maxLength={TRADE_LIMITS.reason}
                    className={fieldClass}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t("Go back")}</AlertDialogCancel>
                <Button
                  variant={confirm === "accept" ? "default" : "destructive"}
                  disabled={busy}
                  onClick={() => {
                    if (confirm === "accept") void accept();
                    else if (confirm === "reject" && pending)
                      void run(
                        () =>
                          tradeApi.rejectOffer(
                            pending.offer_id,
                            reason.trim() || null,
                          ),
                        "Offer rejected.",
                      );
                    else if (confirm === "withdraw" && pending)
                      void run(
                        () => tradeApi.withdrawOffer(pending.offer_id),
                        "Offer withdrawn.",
                      );
                    else if (confirm === "close")
                      void run(
                        () =>
                          tradeApi.closeNegotiation(
                            thread.thread_id,
                            reason.trim() || null,
                          ),
                        "Negotiation ended.",
                      );
                  }}
                >
                  {busy && <Loader2 className="animate-spin" />}
                  {t(confirmText[confirm].action)}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
