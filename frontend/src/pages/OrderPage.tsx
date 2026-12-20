import { useEffect, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { Clock, SearchX, ShieldAlert, Truck } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { useAuth } from "../hooks/use-auth";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { OrderSummary } from "../components/trade/OrderSummary";
import { OrderTransportSection } from "../components/transport/OrderTransportSection";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { OrderReviewsSection } from "../components/reviews/OrderReviewsSection";
import { OrderPaymentSection } from "../components/payments/OrderPaymentSection";
import { SuccessNote } from "../components/trade/TradeBits";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";

type OrderRecordLike = {
  farmer_id?: string | null;
  buyer_id?: string | null;
  status?: string | null;
  payment_due_at?: string | null;
  listing?: { farmer_id?: string | null } | null;
};

function resolveOrderPerspective(
  orderData: unknown,
  currentUserId: string | null,
  fallbackRole: "farmer" | "buyer",
): "farmer" | "buyer" {
  if (currentUserId && typeof orderData === "object" && orderData !== null) {
    const rec = orderData as OrderRecordLike;
    if (
      rec.farmer_id === currentUserId ||
      rec.listing?.farmer_id === currentUserId
    ) {
      return "farmer";
    }
    if (rec.buyer_id === currentUserId) {
      return "buyer";
    }
  }
  return fallbackRole;
}

function formatRemainingWindow(dueAtIso: string | null | undefined, nowMs: number): string | null {
  if (!dueAtIso) return null;
  const targetMs = Date.parse(dueAtIso);
  if (Number.isNaN(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return "Expired — awaiting stock restoration";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

/** /orders/:orderId — one order, for its buyer or its farmer. */
export function OrderPage() {
  const { t } = useLanguage();
  const { orderId } = useParams();
  const location = useLocation();
  const { account } = useMarket();
  const { state: authState } = useAuth();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const accountRole: "farmer" | "buyer" =
    authState.status === "authenticated" && authState.user.role === "farmer"
      ? "farmer"
      : account.role === "farmer"
        ? "farmer"
        : "buyer";

  const valid = isUuid(orderId);
  const order = useLiveResource(
    valid ? orderId : null,
    (signal) => tradeApi.order(orderId ?? "", signal),
    { pollMs: 60_000 },
  );

  const orderStatus =
    order.state.status === "success"
      ? (order.state.data as OrderRecordLike).status ?? null
      : null;

  useEffect(() => {
    if (orderStatus !== "pending_payment") return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [orderStatus]);

  const viewRole: "farmer" | "buyer" =
    order.state.status === "success"
      ? resolveOrderPerspective(order.state.data, currentUserId, accountRole)
      : accountRole;

  const back =
    viewRole === "farmer"
      ? { to: "/farmer-dashboard", label: "Back to dashboard" }
      : { to: "/orders", label: "My orders" };

  const orderCreatedState = (location.state as { orderCreated?: boolean } | null)
    ?.orderCreated === true;

  const missing = (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Order not found")}
    >
      {t("This order was not found.")}
    </Notice>
  );

  let content;
  if (!valid) content = missing;
  else if (order.state.status === "loading") {
    content = (
      <div role="status" aria-label={t("Loading order…")}>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  } else if (order.state.status === "error") {
    const notFound =
      order.state.error instanceof ApiError &&
      [404, 422].includes(order.state.error.status);
    content = notFound ? (
      missing
    ) : (
      <ErrorNotice
        error={order.state.error}
        onRetry={order.reload}
        title="Could not load this order"
      />
    );
  } else {
    const data = order.state.data;
    const rec = data as OrderRecordLike;
    const isPendingPayment = rec.status === "pending_payment";
    const isConfirmed = rec.status === "confirmed";
    const isCancelled = rec.status === "cancelled";
    const remaining = formatRemainingWindow(rec.payment_due_at, nowMs);

    content = (
      <div className="space-y-3">
        {orderCreatedState && isPendingPayment && (
          <SuccessNote message="Order created. Complete payment within 24 hours to confirm and reserve stock." />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            {t(viewRole === "farmer" ? "Farmer order view" : "Buyer order view")}
          </span>
          <span className="text-xs text-muted-foreground">
            {t("Step 2–4: 24h Payment → Confirmation (5% fee) → Transport")}
          </span>
        </div>

        {isPendingPayment && (
          <section
            aria-label={t("Payment window")}
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-amber-950 dark:text-amber-200">
              <span className="flex items-center gap-2">
                <Clock className="size-4 shrink-0" />
                {t("Awaiting payment (24-hour window)")}
              </span>
              {remaining && (
                <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs tabular">
                  {t(remaining)}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-muted-foreground">
              {viewRole === "buyer"
                ? t(
                    "Complete payment below (including the 5% platform fee) before the deadline to confirm the order. If unpaid when the window expires, the order cancels automatically and listing stock is restored.",
                  )
                : t(
                    "Waiting for the buyer to complete payment (including the 5% platform fee) within 24 hours. Transport assignment unlocks once confirmed.",
                  )}
            </p>
          </section>
        )}

        {isConfirmed && viewRole === "buyer" && (
          <section
            aria-label={t("Transport ready")}
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-sm"
          >
            <div className="flex items-center gap-2 font-medium text-emerald-950 dark:text-emerald-200">
              <Truck className="size-4 shrink-0" />
              <span>
                {t(
                  "Payment confirmed — choose transport below and specify how the driver will be paid.",
                )}
              </span>
            </div>
          </section>
        )}

        {isCancelled && (
          <section
            aria-label={t("Order cancelled")}
            className="rounded-xl border border-destructive/35 bg-destructive/10 p-3.5 text-sm"
          >
            <div className="flex items-center gap-2 font-medium text-destructive">
              <ShieldAlert className="size-4 shrink-0" />
              <span>
                {t(
                  "This order is cancelled. If it expired before payment, listing stock was restored automatically.",
                )}
              </span>
            </div>
          </section>
        )}

        <OrderSummary
          order={data}
          onChange={order.setData}
          onConflict={order.refresh}
        />

        {/* Payments: 5% platform fee, bKash / gated mock bKash, COD, refunds */}
        <OrderPaymentSection
          key={`payment-${data.order_id}-${data.status}`}
          orderId={data.order_id}
          onOrderChanged={order.refresh}
        />

        {/* Transport: unlocks after payment confirmation; buyer chooses driver_payment_mode */}
        <OrderTransportSection
          key={`${data.order_id}-${data.status}`}
          order={data}
        />

        {/* Reviews */}
        <OrderReviewsSection
          key={`reviews-${data.order_id}-${data.status}`}
          orderId={data.order_id}
        />
      </div>
    );
  }

  return (
    <TradePageFrame title="Order details" back={back}>
      {content}
    </TradePageFrame>
  );
}