import { Link } from "react-router-dom";
import { Handshake } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Detail, PartyLine } from "../trade/TradeBits";
import { DeliveryStatus } from "../marketplace/DeliveryStatus";
import { formatDateTime } from "../../lib/trade-format";
import type { TransportJobDetail } from "../../lib/transport-types";
import { DeliveryActions } from "./DeliveryActions";
import { DeliveryMap } from "./DeliveryMap";
import { LiveTracking } from "./LiveTracking";
import { NegotiationPanel } from "./NegotiationPanel";
import { RouteSummary } from "./TransportJobCard";

/** One transport job for whoever may see it: route, status, map, actions and negotiation. */
export function TransportJobView({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const party = job.my_relation === "buyer" || job.my_relation === "farmer";
  const cancellation = job.cancellation;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
          <RouteSummary job={job} />
          <div className="grid gap-2 sm:grid-cols-2">
            <PartyLine party={job.order.farmer} role="Farmer" />
            <PartyLine party={job.order.buyer} role="Buyer" />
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
          <DeliveryActions job={job} onChange={onChange} />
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
          <section role="note" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <h2 className="font-semibold text-destructive">{t("Transport cancelled")}</h2>
            <dl className="mt-2 grid gap-3 sm:grid-cols-3">
              <Detail label="Cancelled by">{cancellation.cancelled_by ? t(cancellation.cancelled_by === "driver" ? "Driver" : cancellation.cancelled_by === "buyer" ? "Buyer" : "Farmer") : "—"}</Detail>
              <Detail label="Cancelled on">{cancellation.cancelled_at ? t(formatDateTime(cancellation.cancelled_at)) : "—"}</Detail>
              <Detail label="Reason">{cancellation.reason ?? "—"}</Detail>
            </dl>
          </section>
        )}

        <NegotiationPanel job={job} onChange={onChange} />
      </div>

      <aside className="space-y-3">
        <h2 className="font-display text-xl font-semibold">{t("Delivery map")}</h2>
        {/* Milestone 6: live tracking while the delivery is assigned or under way; otherwise the stored points */}
        {job.status === "assigned" || job.status === "in_progress" ? (
          <LiveTracking jobId={job.job_id} />
        ) : (
          <DeliveryMap map={job.map} />
        )}
        {job.progress.some((p) => p.note) && (
          <section className="space-y-2 rounded-lg border bg-card p-4 text-sm">
            <h3 className="font-semibold">{t("Driver notes")}</h3>
            <ul className="space-y-1">
              {job.progress
                .filter((p) => p.note)
                .map((p) => (
                  <li key={p.progress_pct}>
                    <span className="text-xs text-muted-foreground">
                      {t(`${p.progress_pct}%`)} · {t(formatDateTime(p.reported_at))}:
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
