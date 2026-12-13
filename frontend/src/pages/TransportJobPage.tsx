import { useParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { TransportJobView } from "../components/transport/TransportJobView";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { transportApi } from "../lib/transport-api";

/**
 * /transport/:jobId — one delivery for its buyer, farmer or driver. Refreshed every 30 s so
 * offers and progress from the other side appear without reloading. The backend decides who
 * may open it; someone else's job answers 404 and shows "not found".
 */
export function TransportJobPage() {
  const { t } = useLanguage();
  const { jobId } = useParams();
  const { account } = useMarket();
  const valid = isUuid(jobId);
  const job = useLiveResource(valid ? `transport-${jobId}` : null, (signal) => transportApi.job(jobId ?? "", signal), {
    pollMs: 30_000,
  });
  const back = account.role === "driver" ? { to: "/", label: "Driver dashboard" } : { to: "/deliveries", label: "Deliveries" };

  const missing = (
    <Notice icon={<SearchX className="size-10" />} title={t("Delivery not found")}>
      {t("This delivery was not found, or it is not open to you.")}
    </Notice>
  );

  let content;
  if (!valid) content = missing;
  else if (job.state.status === "loading") {
    content = (
      <div role="status" aria-label={t("Loading delivery…")} className="grid gap-4 lg:grid-cols-[1fr_24rem]">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  } else if (job.state.status === "error") {
    const notFound = job.state.error instanceof ApiError && [403, 404, 422].includes(job.state.error.status);
    content = notFound ? missing : <ErrorNotice error={job.state.error} onRetry={job.reload} title="Could not load this delivery" />;
  } else {
    content = <TransportJobView job={job.state.data} onChange={job.setData} />;
  }

  return (
    <TradePageFrame title="Delivery details" back={back}>
      {content}
    </TradePageFrame>
  );
}
