import { Link } from "react-router-dom";
import { ChevronRight, Mail } from "lucide-react";
import { useLanguage } from "../language-context";
import { formatTaka } from "../../lib/marketplace-query";
import { formatQuantity, unitOf } from "../../lib/units";
import { formatDateTime, roleLabel } from "../../lib/trade-format";
import type { Order, Thread } from "../../lib/trade-types";
import type { OrderPaymentBadge } from "../../lib/payment-types";
import { orderPaymentStateInfo } from "../../lib/payment-format";
import { StatusPill } from "../payments/PaymentBits";
import { ExpiryIndicator, ListingRefSummary, TradeStatusBadge } from "./TradeBits";
import { cn } from "../../lib/utils";

/** One negotiation in a list: crop, counterparty, latest offer, waiting-on-you hint. */
export function ThreadListItem({ thread }: { thread: Thread }) {
  const { t } = useLanguage();
  const offer = thread.latest_offer;
  const waitingOnMe = thread.permissions.can_accept;
  const unread = thread.unread_count > 0;
  const other = roleLabel(thread.my_role === "buyer" ? "farmer" : "buyer");
  return (
    <Link
      to={`/negotiations/${thread.thread_id}`}
      className={cn(
        "flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60 hover:bg-secondary/30",
        // Unread messages or an offer to answer: a tinted card with a left accent, so it stands out.
        (unread || waitingOnMe) && "border-l-4 border-l-primary bg-primary/5",
      )}
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <ListingRefSummary listing={thread.listing}>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(other)}: <span className="font-medium text-foreground">{thread.counterparty.full_name}</span>
            </p>
          </ListingRefSummary>
          <div className="flex flex-wrap items-center gap-2">
            {waitingOnMe && (
              <span className="rounded-full bg-clay px-2 py-0.5 text-xs font-semibold text-clay-foreground">
                {t("Waiting for your answer")}
              </span>
            )}
            {unread && (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                <Mail className="size-3" aria-hidden />
                {t(String(thread.unread_count))} {t(thread.unread_count === 1 ? "new message" : "new messages")}
              </span>
            )}
            <TradeStatusBadge kind="thread" status={thread.status} />
          </div>
        </div>
        {offer && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="text-muted-foreground">{t("Latest offer")}:</span>
            <span className="font-semibold">
              {t(formatTaka(offer.price_per_kg))} × {t(formatQuantity(offer.quantity_kg, unitOf(thread.listing)))}
            </span>
            <TradeStatusBadge kind="offer" status={offer.status} />
            {offer.status === "pending" && <ExpiryIndicator expiresAt={offer.expires_at} />}
          </p>
        )}
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>
            {t("Last activity")}: {t(formatDateTime(thread.last_activity_at))}
          </span>
        </p>
      </div>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/** One order in a list, with its payment state when payments are switched on. */
export function OrderListItem({ order, payment }: { order: Order; payment?: OrderPaymentBadge }) {
  const { t } = useLanguage();
  const other = roleLabel(order.my_role === "buyer" ? "farmer" : "buyer");
  return (
    <Link
      to={`/orders/${order.order_id}`}
      className="flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60 hover:bg-secondary/30"
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <ListingRefSummary listing={order.listing}>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(other)}: <span className="font-medium text-foreground">{order.counterparty.full_name}</span>
            </p>
          </ListingRefSummary>
          <span className="flex flex-wrap items-center gap-1.5">
            <TradeStatusBadge kind="order" status={order.status} />
            {payment && payment.state !== "not_applicable" && <StatusPill info={orderPaymentStateInfo(payment.state)} />}
          </span>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold">
            {t(formatQuantity(order.quantity_kg, unitOf(order.listing)))} × {t(formatTaka(order.price_per_kg))}
          </span>
          <span className="font-display text-lg font-semibold text-primary">{t(formatTaka(order.total_amount))}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {t("Confirmed on")} {t(formatDateTime(order.confirmed_at))}
        </p>
      </div>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}
