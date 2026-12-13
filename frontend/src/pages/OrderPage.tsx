import { useParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { OrderSummary } from "../components/trade/OrderSummary";
import { OrderTransportSection } from "../components/transport/OrderTransportSection";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";

/** /orders/:orderId — one order, for its buyer or its farmer. */
export function OrderPage() {
  const { t } = useLanguage();
  const { orderId } = useParams();
  const { account } = useMarket();
  const valid = isUuid(orderId);
  const order = useLiveResource(valid ? orderId : null, (signal) => tradeApi.order(orderId ?? "", signal), {
    pollMs: 60_000,
  });
  const back = account.role === "buyer" ? { to: "/orders", label: "My orders" } : { to: "/", label: "Dashboard" };

  const missing = (
    <Notice icon={<SearchX className="size-10" />} title={t("Order not found")}>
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
    const notFound = order.state.error instanceof ApiError && [404, 422].includes(order.state.error.status);
    content = notFound ? missing : <ErrorNotice error={order.state.error} onRetry={order.reload} title="Could not load this order" />;
  } else {
    content = (
      <>
        <OrderSummary order={order.state.data} onChange={order.setData} onConflict={order.refresh} />
        <OrderTransportSection key={`${order.state.data.order_id}-${order.state.data.status}`} order={order.state.data} />
      </>
    );
  }

  return (
    <TradePageFrame title="Order details" back={back}>
      {content}
    </TradePageFrame>
  );
}
