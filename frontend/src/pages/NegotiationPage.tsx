import { useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { CheckCircle2, Clock, SearchX } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { ThreadView } from "../components/trade/ThreadView";
import { SuccessNote } from "../components/trade/TradeBits";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { useMarket } from "../components/guard/market-context";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";

const POLL_MS = 15_000;

/** /negotiations/:threadId — one negotiation, for the buyer or the farmer in it. */
export function NegotiationPage() {
  const { t } = useLanguage();
  const { threadId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { account } = useMarket();
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  const valid = isUuid(threadId);
  const thread = useLiveResource(valid ? threadId : null, (signal) => tradeApi.negotiation(threadId ?? "", signal), {
    pollMs: POLL_MS,
  });
  const created = (location.state as { created?: boolean } | null)?.created === true;
  const back =
    account.role === "buyer" ? { to: "/negotiations", label: "My negotiations" } : { to: "/", label: "Dashboard" };

  const handleCreateOrder = async () => {
    if (!threadId || creatingOrder) return;
    setCreatingOrder(true);
    setOrderError(null);
    try {
      const order = await tradeApi.createOrderFromNegotiation(threadId);
      await thread.refresh();
      navigate(`/orders/${order.order_id}`, {
        state: { orderCreated: true, paymentWindowHours: 24 },
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await thread.refresh();
      }
      setOrderError(err instanceof Error ? err.message : t("Could not create the order."));
    } finally {
      setCreatingOrder(false);
    }
  };

  const missing = (
    <Notice icon={<SearchX className="size-10" />} title={t("Negotiation not found")}>
      {t("This negotiation was not found.")}
    </Notice>
  );

  let content;
  if (!valid) content = missing;
  else if (thread.state.status === "loading") {
    content = (
      <div role="status" aria-label={t("Loading negotiation…")} className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  } else if (thread.state.status === "error") {
    const notFound = thread.state.error instanceof ApiError && [404, 422].includes(thread.state.error.status);
    content = notFound ? (
      missing
    ) : (
      <ErrorNotice error={thread.state.error} onRetry={thread.reload} title="Could not load this negotiation" />
    );
  } else {
    const data = thread.state.data;
    const isAgreed = data.status === "agreed";
    const linkedOrderId = (data as { order_id?: string | null }).order_id ?? null;
    const isBuyer = account.role === "buyer";

    content = (
      <>
        {created && <SuccessNote message="Offer sent. The farmer has 48 hours to answer." />}

        {isAgreed && (
          <section
            aria-label={t("Agreement next steps")}
            className="mb-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="size-4 shrink-0" />
                  <span>{t("Price agreed — order not confirmed yet")}</span>
                </div>
                <p className="text-muted-foreground">
                  {isBuyer
                    ? t(
                        "Accepting locks the agreed terms without deducting stock yet. Create the order next to reserve stock and open a 24-hour payment window (a 5% platform fee applies at checkout).",
                      )
                    : t(
                        "The agreed price is locked, but stock is not reserved yet. Wait for the buyer to create the order and complete payment within 24 hours; transport is arranged after confirmation.",
                      )}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="size-3.5 shrink-0" />
                  <span>
                    {t("Flow: Agree → Create Order (24h window) → Pay & Confirm → Transport")}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {linkedOrderId ? (
                  <Button type="button" onClick={() => navigate(`/orders/${linkedOrderId}`)}>
                    {t("View order")}
                  </Button>
                ) : (
                  isBuyer && (
                    <Button type="button" onClick={handleCreateOrder} disabled={creatingOrder}>
                      {creatingOrder ? t("Creating order…") : t("Create order (24h pay window)")}
                    </Button>
                  )
                )}
              </div>
            </div>

            {orderError && (
              <p role="alert" className="mt-2.5 text-xs font-medium text-destructive">
                {orderError}
              </p>
            )}
          </section>
        )}

        <ThreadView
          thread={data}
          onChange={(next) => {
            setOrderError(null);
            thread.setData(next);
          }}
          onConflict={thread.refresh}
        />
      </>
    );
  }

  return (
    <TradePageFrame title="Negotiation" back={back}>
      {content}
    </TradePageFrame>
  );
}