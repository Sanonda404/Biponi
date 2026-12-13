import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Inbox, PackageCheck, Truck } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { StatusChips, TradePageFrame } from "../components/trade/TradePageFrame";
import { TransportJobCard } from "../components/transport/TransportJobCard";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { cropName, formatTaka } from "../lib/marketplace-query";
import { tradeApi } from "../lib/trade-api";
import { transportApi } from "../lib/transport-api";
import type { JobStatus, TransportSummary } from "../lib/transport-types";

const STATUS_FILTERS = [
  { value: null, label: "All" },
  { value: "open", label: "Looking for a driver" },
  { value: "assigned", label: "Driver assigned" },
  { value: "in_progress", label: "On the way" },
  { value: "completed", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
] as const satisfies readonly { value: JobStatus | null; label: string }[];

const isJobStatus = (value: string | null): value is JobStatus =>
  STATUS_FILTERS.some((option) => option.value !== null && option.value === value);

function SummaryTiles({ summary }: { summary: TransportSummary }) {
  const { t } = useLanguage();
  const tiles = [
    { label: "Looking for a driver", value: summary.open_requests },
    { label: "Offers waiting for you", value: summary.offers_waiting },
    { label: "Active deliveries", value: summary.active_deliveries },
    { label: "Delivered", value: summary.delivered },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-lg border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t(tile.label)}</p>
          <p className="mt-1 text-2xl font-semibold">{tile.value}</p>
        </div>
      ))}
    </div>
  );
}

/** Confirmed orders with no transport yet: one click away from a request. */
function OrdersNeedingTransport() {
  const { t, language } = useLanguage();
  const orders = useLiveResource("deliveries-confirmed-orders", (signal) => tradeApi.orders({ status: "confirmed", page_size: 48 }, signal), {
    pollMs: 60_000,
  });
  if (orders.state.status !== "success" || orders.state.data.items.length === 0) return null;
  return (
    <section aria-labelledby="needs-transport" className="space-y-2 rounded-lg border bg-card p-4">
      <h2 id="needs-transport" className="flex items-center gap-2 font-semibold">
        <PackageCheck className="size-4 text-primary" />
        {t("Confirmed orders without transport")}
      </h2>
      <ul className="divide-y text-sm">
        {orders.state.data.items.map((order) => (
          <li key={order.order_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              {cropName(order.listing.crop, language)} · {formatTaka(order.total_amount)} · {order.counterparty.full_name}
            </span>
            <Button size="sm" variant="outline" asChild>
              <Link to={`/orders/${encodeURIComponent(order.order_id)}`}>
                <Truck />
                {t("Request transport")}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** /deliveries — transport for the buyer's or farmer's orders, with every request's status. */
export function DeliveriesPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const status = isJobStatus(raw) ? raw : null;
  const [page, setPage] = useState(1);
  const summary = useLiveResource("transport-summary", (signal) => transportApi.summary(signal), { pollMs: 60_000 });
  const jobs = useLiveResource(
    `party-jobs-${status ?? "all"}-${page}`,
    (signal) => transportApi.partyJobs({ status, page, page_size: 12 }, signal),
    { pollMs: 60_000 },
  );

  let list;
  if (jobs.state.status === "loading") {
    list = (
      <div role="status" aria-label={t("Loading deliveries…")} className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-56 w-full" />
        ))}
      </div>
    );
  } else if (jobs.state.status === "error") {
    list = <ErrorNotice error={jobs.state.error} onRetry={jobs.reload} title="Could not load deliveries" />;
  } else if (jobs.state.data.items.length === 0) {
    list = (
      <Notice icon={<Inbox className="size-10" />} title={t("No deliveries yet")}>
        {t("Request transport from a confirmed order. Drivers' offers will appear here.")}
      </Notice>
    );
  } else {
    const data = jobs.state.data;
    list = (
      <div className="space-y-4">
        <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
          {data.items.map((job) => (
            <TransportJobCard key={job.job_id} job={job} />
          ))}
        </div>
        {data.pages > 1 && (
          <div className="flex items-center justify-center gap-3 border-t pt-4">
            <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t("Previous")}
            </Button>
            <span className="text-sm text-muted-foreground">
              {page} / {data.pages}
            </span>
            <Button variant="outline" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
              {t("Next")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <TradePageFrame title="Deliveries">
      {summary.state.status === "success" && <SummaryTiles summary={summary.state.data} />}
      <OrdersNeedingTransport />
      <StatusChips<JobStatus>
        label="Filter deliveries"
        options={STATUS_FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setParams(value ? { status: value } : {}, { replace: true });
        }}
      />
      {list}
    </TradePageFrame>
  );
}
