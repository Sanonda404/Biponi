import { Link, useSearchParams } from "react-router-dom";
import { Handshake } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { PaginationBar } from "../components/buyer/PaginationBar";
import { OrderListItem } from "../components/trade/TradeListItems";
import {
  StatusChips,
  TradePageFrame,
} from "../components/trade/TradePageFrame";
import { Skeleton } from "../components/ui/skeleton";
import { useAuth } from "../hooks/use-auth";
import { useLiveResource } from "../hooks/use-live-resource";
import { tradeApi } from "../lib/trade-api";
import { ORDER_FILTERS, listParams, listSearch } from "../lib/trade-format";
import type { OrderStatus } from "../lib/trade-types";

/** /orders — orders for the signed-in user (purchases or sales), newest first. */
export function OrdersPage() {
  const { t } = useLanguage();
  const { state: authState } = useAuth();
  const [params, setParams] = useSearchParams();

  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";

  const { status, page } = listParams<OrderStatus>(
    params,
    ORDER_FILTERS.map((f) => f.value),
    null,
  );
  const list = useLiveResource(`${status}:${page}`, (signal) =>
    tradeApi.orders({ status, page }, signal),
  );

  const emptyDescription = isFarmer
    ? "An order is created when a buyer accepts your offer or agrees on a listing."
    : "An order is created when you and a farmer agree on an offer.";

  const emptyAction = isFarmer ? (
    <Button asChild>
      <Link to="/listings">{t("View my listings")}</Link>
    </Button>
  ) : (
    <Button asChild>
      <Link to="/">{t("Browse crops")}</Link>
    </Button>
  );

  let content;
  if (list.state.status === "loading") {
    content = (
      <div
        role="status"
        aria-label={t("Loading orders…")}
        className="space-y-3"
      >
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  } else if (list.state.status === "error") {
    content = (
      <ErrorNotice
        error={list.state.error}
        onRetry={list.reload}
        title="Could not load your orders"
      />
    );
  } else if (list.state.data.items.length === 0) {
    content = (
      <Notice
        icon={<Handshake className="size-10" />}
        title={t("No orders yet")}
        action={emptyAction}
      >
        {t(emptyDescription)}
      </Notice>
    );
  } else {
    const data = list.state.data;
    content = (
      <>
        <ul className="space-y-3">
          {data.items.map((order) => (
            <li key={order.order_id}>
              <OrderListItem order={order} />
            </li>
          ))}
        </ul>
        <PaginationBar
          page={data.page}
          pages={data.pages}
          pageSize={data.page_size}
          total={data.total}
          onPage={(next) => setParams(listSearch(status, next))}
        />
      </>
    );
  }

  return (
    <TradePageFrame
      title={isFarmer ? "Farmer orders" : "My orders"}
      back={
        isFarmer
          ? { to: "/farmer-dashboard", label: "Back to dashboard" }
          : undefined
      }
    >
      <StatusChips
        label="Order status"
        options={ORDER_FILTERS}
        value={status}
        onChange={(value) => setParams(listSearch(value, 1))}
      />
      {content}
    </TradePageFrame>
  );
}