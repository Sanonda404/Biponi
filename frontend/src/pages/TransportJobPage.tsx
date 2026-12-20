import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CreditCard, SearchX, Sparkles, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { TransportJobView } from "../components/transport/TransportJobView";
import { Taka } from "../components/payments/PaymentBits";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { newIdempotencyKey, paymentApi } from "../lib/payment-api";
import type { OrderPayment } from "../lib/payment-types";
import { transportApi } from "../lib/transport-api";
import type { TransportJob } from "../lib/transport-types";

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
    const currentJob = job.state.data;
    content = (
      <div className="space-y-4">
        <TransportJobView job={currentJob} onChange={job.setData} />
        <DriverFarePaymentSection job={currentJob} onPaid={job.refresh} />
      </div>
    );
  }

  return (
    <TradePageFrame title="Delivery details" back={back}>
      {content}
    </TradePageFrame>
  );
}

function DriverFarePaymentSection({ job, onPaid }: { job: TransportJob; onPaid: () => void }) {
  const { t } = useLanguage();
  const mode = (job as TransportJob & { driver_payment_mode?: string | null }).driver_payment_mode;
  const hasAgreedFare = Boolean(job.agreed_fare) && Number(job.agreed_fare) > 0;
  const activeOrDone = job.status === "assigned" || job.status === "in_progress" || job.status === "completed";

  const [payment, setPayment] = useState<OrderPayment | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (job.my_relation !== "buyer" || mode !== "on_driver_confirm" || !hasAgreedFare || !activeOrDone) return;
    const controller = new AbortController();
    paymentApi
      .order(job.order.order_id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPayment(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPayment(null);
      });
    return () => controller.abort();
  }, [job.order.order_id, job.my_relation, mode, hasAgreedFare, activeOrDone, job.status, job.agreed_fare]);

  if (job.my_relation !== "buyer" || mode !== "on_driver_confirm" || !hasAgreedFare || !activeOrDone) {
    return null;
  }

  const dueNow = payment ? Number(payment.due) > 0 : true;

  async function handleMockPay() {
    if (busy) return;
    setBusy(true);
    try {
      await paymentApi.payBkashMock(job.order.order_id, newIdempotencyKey(), "due_now");
      toast.success(t("Driver fare payment recorded."));
      const updated = await paymentApi.order(job.order.order_id);
      setPayment(updated);
      onPaid();
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Could not complete fare payment."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5" aria-label={t("Driver fare payment")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <CreditCard className="size-5 text-primary" aria-hidden />
            {t("Driver fare settlement")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("Agreed fare")}: <Taka value={job.agreed_fare ?? "0"} className="font-semibold text-foreground" />
            {payment ? (
              <>
                {" · "}
                {t("Order due")}: <Taka value={payment.due} className="font-semibold text-foreground" />
              </>
            ) : null}
          </p>
        </div>

        {dueNow ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm">
              <Link to={`/orders/${encodeURIComponent(job.order.order_id)}/checkout`}>{t("Pay fare at checkout")}</Link>
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleMockPay()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {t("Mock bKash fare pay")}
            </Button>
          </div>
        ) : (
          <span className="rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
            {t("Settled")}
          </span>
        )}
      </div>
    </section>
  );
}