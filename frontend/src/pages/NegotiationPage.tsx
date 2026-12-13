import { useLocation, useParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { ThreadView } from "../components/trade/ThreadView";
import { SuccessNote } from "../components/trade/TradeBits";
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
  const location = useLocation();
  const { account } = useMarket();
  const valid = isUuid(threadId);
  const thread = useLiveResource(valid ? threadId : null, (signal) => tradeApi.negotiation(threadId ?? "", signal), {
    pollMs: POLL_MS,
  });
  const created = (location.state as { created?: boolean } | null)?.created === true;
  const back = account.role === "buyer" ? { to: "/negotiations", label: "My negotiations" } : { to: "/", label: "Dashboard" };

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
    content = notFound ? missing : <ErrorNotice error={thread.state.error} onRetry={thread.reload} title="Could not load this negotiation" />;
  } else {
    content = (
      <>
        {created && <SuccessNote message="Offer sent. The farmer has 48 hours to answer." />}
        <ThreadView thread={thread.state.data} onChange={thread.setData} onConflict={thread.refresh} />
      </>
    );
  }

  return (
    <TradePageFrame title="Negotiation" back={back}>
      {content}
    </TradePageFrame>
  );
}
