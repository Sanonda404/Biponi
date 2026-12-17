import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ExternalLink, Handshake, Loader2, Reply, Undo2, X, XCircle } from "lucide-react";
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
import type { Offer, Order, StartNegotiationBody, ThreadDetail } from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { ChatPanel } from "./ChatPanel";
import { OfferCard, OfferHistory } from "./OfferCard";
import { OfferForm } from "./OfferForm";
import { ActionError, ListingRefSummary, PartyLine, SuccessNote, TradeStatusBadge } from "./TradeBits";
import { ReputationDialog } from "../reviews/ReputationPanel";

type Confirm = "accept" | "reject" | "withdraw" | "close" | null;

const offerFormFrom = (offer: Offer | null, fallbackPrice: string) => ({
  price: offer?.price_per_kg ?? fallbackPrice,
  quantity: offer?.quantity_kg ?? "",
  deliveryDate: offer?.delivery_date ?? "",
  terms: offer?.delivery_terms ?? "",
});

/**
 * The whole negotiation screen for either side. Buttons come only from
 * `thread.permissions`; after any action the server's answer replaces the thread. On a
 * conflict (409) the message is shown and `onConflict` reloads the negotiation.
 */
export function ThreadView({
  thread,
  onChange,
  onOrderCreated,
  onConflict,
}: {
  thread: ThreadDetail;
  onChange: (thread: ThreadDetail) => void;
  onOrderCreated?: (order: Order) => void;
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
  const pending = thread.offers.find((o) => o.offer_id === thread.pending_offer_id) ?? null;
  const counterpartyRole = myRole === "buyer" ? "farmer" : "buyer";

  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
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
      setNotice("Offer accepted. Your order is confirmed.");
      onOrderCreated?.(result.order);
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
        ...(payment_terms ? { payment_terms, advance_amount, balance_due_date } : {}),
        parent_offer_id: thread.latest_offer?.offer_id ?? null,
      });
      onChange(next);
      setComposing(false);
      setNotice(pending ? "Counteroffer sent." : "Offer sent.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) onConflict?.();
      throw err; // the form shows the message and keeps the typed values
    }
  }

  const confirmText: Record<Exclude<Confirm, null>, { title: string; body: string; action: string }> = {
    accept: {
      title: "Accept this offer?",
      body: !pending?.payment_terms
        ? "An order is created at once and the quantity is reserved from the listing."
        : myRole === "farmer" && (pending.payment_terms === "deferred" || pending.payment_terms === "partial_due_date")
          ? "An order is created at once. You agree to be paid the rest later, by the date in this offer. No interest is charged."
          : "An order is created at once, with the payment terms in this offer.",
      action: "Accept and create order",
    },
    reject: { title: "Reject this offer?", body: "The negotiation stays open, so either of you can make a new offer.", action: "Reject offer" },
    withdraw: { title: "Withdraw your offer?", body: "The negotiation stays open and you can make a new offer.", action: "Withdraw offer" },
    close: {
      title: "End this negotiation?",
      body: "Nobody can make or accept offers after this. The history is kept.",
      action: "End negotiation",
    },
  };
  const asksReason = confirm === "reject" || confirm === "close";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <ListingRefSummary listing={thread.listing} />
            <TradeStatusBadge kind="thread" status={thread.status} />
          </div>
          <PartyLine
            party={thread.counterparty}
            role={roleLabel(counterpartyRole)}
            reviews={
              // Buyers can open the farmer's reviews through the listing (the backend checks it).
              myRole === "buyer" ? (
                <ReputationDialog
                  subject={{ kind: "listing", listing_id: thread.listing.listing_id }}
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
              <Button variant="ghost" size="sm" onClick={() => setConfirm("close")} disabled={busy}>
                <XCircle />
                {t("End negotiation")}
              </Button>
            )}
          </div>
        </section>

        <SuccessNote message={notice} />
        <ActionError message={error} />

        {pending && (
          <section aria-labelledby={`${id}-pending`} className="space-y-2">
            <h2 id={`${id}-pending`} className="font-display text-lg font-semibold">
              {t(pending.proposed_by === myRole ? "Waiting for their answer" : "Waiting for your answer")}
            </h2>
            <OfferCard
              offer={pending}
              myRole={myRole}
              unit={unitOf(thread.listing)}
              isLatest
              actions={
                <>
                  {can.can_accept && (
                    <Button onClick={() => setConfirm("accept")} disabled={busy}>
                      <Check />
                      {t("Accept")}
                    </Button>
                  )}
                  {can.can_make_offer && !composing && (
                    <Button variant="outline" onClick={() => setComposing(true)} disabled={busy}>
                      <Reply />
                      {t("Counteroffer")}
                    </Button>
                  )}
                  {can.can_reject && (
                    <Button variant="outline" onClick={() => setConfirm("reject")} disabled={busy}>
                      <X />
                      {t("Reject")}
                    </Button>
                  )}
                  {can.can_withdraw && (
                    <Button variant="outline" onClick={() => setConfirm("withdraw")} disabled={busy}>
                      <Undo2 />
                      {t("Withdraw")}
                    </Button>
                  )}
                </>
              }
            />
          </section>
        )}

        {!pending && can.can_make_offer && !composing && (
          <div className="rounded-lg border border-dashed bg-card p-4 text-sm">
            <p className="text-muted-foreground">{t("There is no offer waiting. Either of you can make a new offer.")}</p>
            <Button className="mt-3" onClick={() => setComposing(true)}>
              {t("Make a new offer")}
            </Button>
          </div>
        )}

        {composing && can.can_make_offer && (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 font-display text-lg font-semibold">{t(pending ? "Your counteroffer" : "Your new offer")}</h2>
            <OfferForm
              mode="counter"
              availableKg={thread.listing.available_qty_kg}
              unit={unitOf(thread.listing)}
              initial={offerFormFrom(thread.latest_offer, thread.listing.asking_price_per_kg)}
              submitLabel={pending ? "Send counteroffer" : "Send offer"}
              role={myRole}
              onSubmit={submitOffer}
              onCancel={() => setComposing(false)}
            />
          </section>
        )}

        <section aria-labelledby={`${id}-history`} className="space-y-3">
          <h2 id={`${id}-history`} className="font-display text-lg font-semibold">
            {t("Offer history")}
          </h2>
          <OfferHistory offers={thread.offers} myRole={myRole} unit={unitOf(thread.listing)} />
        </section>
      </div>

      <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
        <ChatPanel threadId={thread.thread_id} canMessage={can.can_message} myRole={myRole} />
      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(confirmText[confirm].title)}</AlertDialogTitle>
                <AlertDialogDescription>{t(confirmText[confirm].body)}</AlertDialogDescription>
              </AlertDialogHeader>
              {confirm === "accept" && pending && (
                <p className="rounded-md bg-muted p-3 text-sm">
                  {t(formatQuantity(pending.quantity_kg, unitOf(thread.listing)))} × {t(formatTaka(pending.price_per_kg))} ={" "}
                  <strong className="text-primary">{t(formatTaka(pending.total_amount))}</strong>
                </p>
              )}
              {asksReason && (
                <div>
                  <label htmlFor={`${id}-reason`} className="text-sm font-medium">
                    {t("Reason")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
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
                      void run(() => tradeApi.rejectOffer(pending.offer_id, reason.trim() || null), "Offer rejected.");
                    else if (confirm === "withdraw" && pending)
                      void run(() => tradeApi.withdrawOffer(pending.offer_id), "Offer withdrawn.");
                    else if (confirm === "close")
                      void run(() => tradeApi.closeNegotiation(thread.thread_id, reason.trim() || null), "Negotiation ended.");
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
