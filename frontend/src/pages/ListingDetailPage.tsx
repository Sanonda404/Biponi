import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Coins, Handshake, SearchX, ShoppingBag } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { ListingDetailSkeleton, ListingDetailView } from "../components/buyer/ListingDetailView";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { BuyerTradeActions } from "../components/buyer/BuyerTradeActions";
import { ListingRefSummary } from "../components/trade/TradeBits";
import { ThreadListItem } from "../components/trade/TradeListItems";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { useApiResource } from "../hooks/use-api-resource";
import { ApiError } from "../lib/api";
import { marketplaceApi } from "../lib/marketplace-api";
import { backToMarketplace, formatTaka, isListingId } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";

/** Threads shown under the farmer's summary; the full list lives on /negotiations. */
const THREADS_SHOWN = 10;

function NotFound({ back }: { back: string }) {
  const { t } = useLanguage();
  return (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Listing not available")}
      action={
        <Button asChild>
          <Link to={back}>{t("Back to marketplace")}</Link>
        </Button>
      }
    >
      {t("This listing was not found or is no longer available.")}
    </Notice>
  );
}

const isMissing = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 422);

/** Buyers: full details of one available listing, with offer, sample and order actions. */
function BuyerListingDetail() {
  const { t } = useLanguage();
  const { listingId } = useParams();
  const location = useLocation();
  // Return to the exact search, filters and page the buyer came from.
  const back = backToMarketplace(location.state);
  const valid = isListingId(listingId);

  const { state, reload } = useApiResource(valid ? listingId : null, (signal) =>
    marketplaceApi.listing(listingId ?? "", signal),
  );

  let content;
  if (!valid) content = <NotFound back={back} />;
  else if (state.status === "loading") content = <ListingDetailSkeleton />;
  else if (state.status === "error") {
    content = isMissing(state.error) ? (
      <NotFound back={back} />
    ) : (
      <ErrorNotice error={state.error} onRetry={reload} title="Could not load this listing" />
    );
  } else content = <ListingDetailView listing={state.data} actions={<BuyerTradeActions listing={state.data} />} />;

  return (
    <BuyerShell>
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <Link
          to={back}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t("Back to marketplace")}
        </Link>
        {content}
      </main>
    </BuyerShell>
  );
}

function StatCard({ label, icon, value, children }: { label: string; icon: ReactNode; value: string; children?: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{t(label)}</span>
        {icon}
      </div>
      <p className="mt-2 text-2xl font-bold">{t(value)}</p>
      {children}
    </div>
  );
}

/** Farmers: how one of their own listings is doing (earnings, orders, negotiations). */
function FarmerListingDetail() {
  const { t } = useLanguage();
  const { listingId } = useParams();
  const valid = isListingId(listingId);
  const id = listingId ?? "";

  const summary = useApiResource(valid ? `summary:${id}` : null, (signal) => tradeApi.listingSummary(id, signal));
  const threads = useApiResource(valid ? `threads:${id}` : null, (signal) =>
    tradeApi.negotiations({ listing_id: id, page_size: THREADS_SHOWN }, signal),
  );

  const notMine = (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Listing not available")}
      action={
        <Button asChild>
          <Link to="/listings">{t("View my listings")}</Link>
        </Button>
      }
    >
      {t("This listing was not found or is not one of your listings.")}
    </Notice>
  );

  let content;
  if (!valid) content = notMine;
  else if (summary.state.status === "loading") {
    content = (
      <div role="status" aria-label={t("Loading…")} className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  } else if (summary.state.status === "error") {
    content = isMissing(summary.state.error) ? (
      notMine
    ) : (
      <ErrorNotice error={summary.state.error} onRetry={summary.reload} title="Could not load this listing" />
    );
  } else {
    const data = summary.state.data;
    let threadList;
    if (threads.state.status === "loading") threadList = <Skeleton className="h-28 w-full" />;
    else if (threads.state.status === "error") {
      threadList = (
        <ErrorNotice error={threads.state.error} onRetry={threads.reload} title="Could not load negotiations" />
      );
    } else if (threads.state.data.items.length === 0) {
      threadList = (
        <p className="text-sm text-muted-foreground">{t("No buyer has negotiated on this listing yet.")}</p>
      );
    } else {
      threadList = (
        <div className="space-y-3">
          {threads.state.data.items.map((thread) => (
            <ThreadListItem key={thread.thread_id} thread={thread} />
          ))}
        </div>
      );
    }
    const more = threads.state.status === "success" && threads.state.data.total > threads.state.data.items.length;

    content = (
      <div className="space-y-6">
        <section className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <ListingRefSummary listing={data.listing} />
        </section>

        <section aria-label={t("Listing summary")} className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold">{t("Listing performance summary")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("Earnings, orders, and negotiation activity for this post")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total earned"
              icon={<Coins className="size-4 text-primary" />}
              value={formatTaka(data.total_earned_bdt)}
            >
              <p className="mt-1 text-xs text-muted-foreground">{t("From delivered and completed orders")}</p>
            </StatCard>
            <StatCard
              label="Orders"
              icon={<ShoppingBag className="size-4 text-primary" />}
              value={String(data.orders_count)}
            >
              <Link
                to="/orders"
                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {t("View orders")}
                <ArrowUpRight className="size-3.5" />
              </Link>
            </StatCard>
            <StatCard
              label="Negotiations"
              icon={<Handshake className="size-4 text-primary" />}
              value={String(data.negotiations_count)}
            >
              <p className="mt-1 text-xs text-muted-foreground">
                {t(String(data.open_negotiations_count))} {t("open threads")}
              </p>
            </StatCard>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t("Negotiation threads")}</h2>
            {more && (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/negotiations">
                  {t("View all negotiations")}
                  <ArrowUpRight />
                </Link>
              </Button>
            )}
          </div>
          {threadList}
        </section>
      </div>
    );
  }

  return (
    <TradePageFrame title="Listing summary" back={{ to: "/listings", label: "Back to my listings" }}>
      {content}
    </TradePageFrame>
  );
}

/**
 * /listings/:listingId — buyers see the listing with its trade actions; farmers see the
 * summary of their own listing. The role comes from the signed-in account, and the backend
 * enforces the same split (the marketplace detail is buyer-only, the summary owner-only).
 */
export function ListingDetailPage() {
  const { account } = useMarket();
  return account.role === "farmer" ? <FarmerListingDetail /> : <BuyerListingDetail />;
}
