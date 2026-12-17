import { Link } from "react-router-dom";
import { Handshake } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Detail, PartyLine } from "../trade/TradeBits";
import { DeliveryStatus } from "../marketplace/DeliveryStatus";
import { formatDateTime } from "../../lib/trade-format";
import { progressLabel } from "../../lib/transport-format";
import type { TransportJobDetail } from "../../lib/transport-types";
import { DeliveryActions } from "./DeliveryActions";
import { DeliveryMap } from "./DeliveryMap";
import { LiveTracking } from "./LiveTracking";
import { NegotiationPanel } from "./NegotiationPanel";
import { RouteSummary } from "./TransportJobCard";
import { OrderReviewsSection } from "../reviews/OrderReviewsSection";
import { ReputationDialog } from "../reviews/ReputationPanel";
import { CodCollectPanel } from "../payments/CodCollectPanel";
import { TRACKING_TITLE } from "../../lib/tracking-format";

/** One transport job for whoever may see it: route, status, map, actions and negotiation. */
export function TransportJobView({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const party = job.my_relation === "buyer" || job.my_relation === "farmer";
  // Reviews and reputation links: the order's buyer and farmer, and the driver who carries it.
  const involved = party || (job.my_relation === "driver" && job.assigned_to_me);
  const cancellation = job.cancellation;
  const partyReviews = (role: "farmer" | "buyer", name: string) =>
    involved && job.my_relation !== role ? (
      <ReputationDialog subject={{ kind: "order", order_id: job.order.order_id, role, job_id: job.job_id }} name={name} />
    ) : undefined;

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
          {/* Cash on delivery: the assigned driver records the cash and the buyer's code */}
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

        {/* Milestone 7: review this delivery (driver <-> buyer and farmer), once it is completed */}
        {involved && job.driver && (
          <OrderReviewsSection key={`${job.job_id}-${job.status}`} orderId={job.order.order_id} jobId={job.job_id} />
        )}

        <NegotiationPanel job={job} onChange={onChange} />
      </div>

      {/* Phones: the map and live status come first; desktop keeps them beside the details. */}
      <aside className="order-first min-w-0 space-y-3 lg:order-none">
        {/* The buyer and the farmer follow their produce ("Apnar ponno kothay"); the driver sees the job's map. */}
        <h2 className="font-display text-xl font-semibold">{t(party ? TRACKING_TITLE : "Delivery map")}</h2>
        {/* Milestone 6: live tracking while the delivery is assigned or under way; otherwise the stored points */}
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
