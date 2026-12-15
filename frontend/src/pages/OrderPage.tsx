import { useParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { useAuth } from "../hooks/use-auth";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { OrderSummary } from "../components/trade/OrderSummary";
import { OrderTransportSection } from "../components/transport/OrderTransportSection";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { OrderReviewsSection } from "../components/reviews/OrderReviewsSection";
import { OrderPaymentSection } from "../components/payments/OrderPaymentSection";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";

type OrderRecordLike = {
  farmer_id?: string | null;
  buyer_id?: string | null;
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

/** /orders/:orderId — one order, for its buyer or its farmer. */
export function OrderPage() {
  const { t } = useLanguage();
  const { orderId } = useParams();
  const { account } = useMarket();
  const { state: authState } = useAuth();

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

  const viewRole: "farmer" | "buyer" =
    order.state.status === "success"
      ? resolveOrderPerspective(order.state.data, currentUserId, accountRole)
      : accountRole;

  const back =
    viewRole === "farmer"
      ? { to: "/farmer-dashboard", label: "Back to dashboard" }
      : { to: "/orders", label: "My orders" };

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
    // The transport section was built here but then overwritten by the block below (merge
    // 44a9261), so it never showed; it is rendered again under the summary.
    content = (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            {t(viewRole === "farmer" ? "Farmer order view" : "Buyer order view")}
          </span>
        </div>
        <OrderSummary
          order={order.state.data}
          onChange={order.setData}
          onConflict={order.refresh}
        />
        {/* Payments (migration 009): what is due, how it was paid, COD code, refunds */}
        <OrderPaymentSection key={`payment-${order.state.data.order_id}-${order.state.data.status}`} orderId={order.state.data.order_id} onOrderChanged={order.refresh} />
        <OrderTransportSection key={`${order.state.data.order_id}-${order.state.data.status}`} order={order.state.data} />
        {/* Milestone 7: who can be reviewed for this order, and why not yet */}
        <OrderReviewsSection key={`reviews-${order.state.data.order_id}-${order.state.data.status}`} orderId={order.state.data.order_id} />
      </div>
    );
  }

  return (
    <TradePageFrame title="Order details" back={back}>
      {content}
    </TradePageFrame>
  );
}