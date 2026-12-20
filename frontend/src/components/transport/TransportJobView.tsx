import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CreditCard, Handshake, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Detail, PartyLine } from "../trade/TradeBits";
import { DeliveryStatus } from "../marketplace/DeliveryStatus";
import { formatDateTime } from "../../lib/trade-format";
import { progressLabel } from "../../lib/transport-format";
import { ApiError } from "../../lib/api";
import { newIdempotencyKey, paymentApi } from "../../lib/payment-api";
import type { OrderPayment } from "../../lib/payment-types";
import type { DriverPaymentMode, TransportJobDetail } from "../../lib/transport-types";
import { DeliveryActions } from "./DeliveryActions";
import { DeliveryMap } from "./DeliveryMap";
import { LiveTracking } from "./LiveTracking";
import { NegotiationPanel } from "./NegotiationPanel";
import { RouteSummary } from "./TransportJobCard";
import { OrderReviewsSection } from "../reviews/OrderReviewsSection";
import { ReputationDialog } from "../reviews/ReputationPanel";
import { CodCollectPanel } from "../payments/CodCollectPanel";
import { Taka } from "../payments/PaymentBits";
import { TRACKING_TITLE } from "../../lib/tracking-format";
import { transportApi } from "../../lib/transport-api";

function DriverFareSettlementPanel({ job, onSettled }: { job: TransportJobDetail; onSettled: () => void }) {
  const { t } = useLanguage();
  const mode = (job as TransportJobDetail & { driver_payment_mode?: DriverPaymentMode | null }).driver_payment_mode;
  const hasFare = Boolean(job.agreed_fare) && Number(job.agreed_fare) > 0;
  const eligible = job.my_relation === "buyer" && mode === "on_driver_confirm" && hasFare && job.status !== "open" && job.status !== "cancelled";

  const [payment, setPayment] = useState<OrderPayment | null>(null);
  const [bkashMockMode, setBkashMockMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const fareKey = useRef<string | null>(null);

  useEffect(() => {
    fareKey.current = null;
  }, [job.job_id, job.agreed_fare]);

  useEffect(() => {
    if (!eligible) return;
    const controller = new AbortController();
    paymentApi
      .order(job.order.order_id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPayment(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPayment(null);
      });
    paymentApi
      .config(controller.signal)
      .then((cfg) => {
        if (!controller.signal.aborted) setBkashMockMode(Boolean((cfg as { bkash_mock_mode?: boolean })?.bkash_mock_mode));
      })
      .catch(() => {
        if (!controller.signal.aborted) setBkashMockMode(false);
      });
    return () => controller.abort();
  }, [eligible, job.order.order_id, job.status, job.agreed_fare]);

  if (!eligible) return null;

  const due = payment ? Number(payment.due) > 0 : true;

  async function mockPayFare() {
    if (busy) return;
    setBusy(true);
    fareKey.current ??= newIdempotencyKey();
    try {
      await paymentApi.payDriverFareMock(job.job_id, fareKey.current);
      fareKey.current = null;
      toast.success(t("Driver fare payment recorded."));
      const updated = await paymentApi.order(job.order.order_id);
      setPayment(updated);
      onSettled();
    } catch (err) {
      if (err instanceof ApiError && err.status > 0) fareKey.current = null;
      toast.error(t(err instanceof Error ? err.message : "Could not complete fare payment."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5" aria-label={t("Driver fare settlement")}>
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
        {due ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm">
              <Link to={`/orders/${encodeURIComponent(job.order.order_id)}/checkout`}>{t("Pay fare at checkout")}</Link>
            </Button>
            {bkashMockMode && (
              <Button type="button" variant="secondary" size="sm" onClick={() => void mockPayFare()} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {t("Mock bKash fare pay")}
              </Button>
            )}
          </div>
        ) : (
          <span className="rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">{t("Settled")}</span>
        )}
      </div>
    </section>
  );
}

/** One transport job for whoever may see it: route, status, map, actions and negotiation. */
export function TransportJobView({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const party = job.my_relation === "buyer" || job.my_relation === "farmer";
  const involved = party || (job.my_relation === "driver" && job.assigned_to_me);
  const cancellation = job.cancellation;
  const partyReviews = (role: "farmer" | "buyer", name: string) =>
    involved && job.my_relation !== role ? (
      <ReputationDialog subject={{ kind: "order", order_id: job.order.order_id, role, job_id: job.job_id }} name={name} />
    ) : undefined;

  async function reloadJob() {
    try {
      const fresh = await transportApi.job(job.job_id);
      onChange(fresh);
    } catch {
      // Leave current state if refresh fails.
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
          <RouteSummary job={job} />
          <div className="grid gap-2 sm:grid-cols-2">
            <PartyLine party={job.order.farmer} role="Farmer" reviews={partyReviews("farmer", job.order.farmer.full_name)} />
            <PartyLine party={job.order.buyer} role="Buyer" reviews={partyReviews("buyer", job.order.buyer.full_name)} />
          </div>
          <dl className="grid gap-3 sm:grid-cols-3">
            {job.requested_by && <Detail label="Requested by">{t(job.requested_by === "buyer" ? "Buyer" : "Farmer")}</Detail>}
            <Detail label="Requested on">{t(formatDateTime(job.created_at))}</Detail>
            {job.delivery_address && <Detail label="Delivery address">{job.delivery_address}</Detail>}
          </dl>
          {job.conditions && (
            <Detail label="Conditions">
              <span className="whitespace-pre-line">{job.conditions}</span>
            </Detail>
          )}
          <DeliveryStatus job={job} />
          {party && job.driver && (
            <ReputationDialog subject={{ kind: "job", job_id: job.job_id }} name={job.driver.full_name} label="Driver reviews" />
          )}
          <DeliveryActions job={job} onChange={onChange} />
          {job.my_relation === "driver" && job.assigned_to_me && (job.status === "assigned" || job.status === "in_progress") && (
            <CodCollectPanel key={`cod-${job.job_id}-${job.status}`} orderId={job.order.order_id} />
          )}
          {party && (
            <Button variant="ghost" size="sm" asChild>
              <Link to={`/orders/${encodeURIComponent(job.order.order_id)}`}>
                <Handshake />
                {t("Open order")}
              </Link>
            </Button>
          )}
        </section>

        <DriverFareSettlementPanel job={job} onSettled={() => void reloadJob()} />

        {cancellation && (
          <section role="note" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <h2 className="font-semibold text-destructive">{t("Transport cancelled")}</h2>
            <dl className="mt-2 grid gap-3 sm:grid-cols-3">
              <Detail label="Cancelled by">{cancellation.cancelled_by ? t(cancellation.cancelled_by === "support" ? "Biponi support" : cancellation.cancelled_by === "driver" ? "Driver" : cancellation.cancelled_by === "buyer" ? "Buyer" : "Farmer") : "—"}</Detail>
              <Detail label="Cancelled on">{cancellation.cancelled_at ? t(formatDateTime(cancellation.cancelled_at)) : "—"}</Detail>
              <Detail label="Reason">{cancellation.reason ?? "—"}</Detail>
            </dl>
          </section>
        )}

        {involved && job.driver && (
          <OrderReviewsSection key={`${job.job_id}-${job.status}`} orderId={job.order.order_id} jobId={job.job_id} />
        )}

        <NegotiationPanel job={job} onChange={onChange} />
      </div>

      <aside className="order-first min-w-0 space-y-3 lg:order-none">
        <h2 className="font-display text-xl font-semibold">{t(party ? TRACKING_TITLE : "Delivery map")}</h2>
        {job.status === "assigned" || job.status === "in_progress" ? (
          <LiveTracking jobId={job.job_id} />
        ) : (
          <DeliveryMap map={job.map} />
        )}
        {job.progress.some((p) => p.note) && (
          <section className="space-y-2 rounded-xl border bg-card p-4 text-sm">
            <h3 className="font-semibold">{t("Driver notes")}</h3>
            <ul className="space-y-1">
              {job.progress
                .filter((p) => p.note)
                .map((p) => (
                  <li key={p.progress_pct}>
                    <span className="text-xs text-muted-foreground">
                      {t(progressLabel(p.progress_pct))} · {t(formatDateTime(p.reported_at))}:
                    </span>{" "}
                    {p.note}
                  </li>
                ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}