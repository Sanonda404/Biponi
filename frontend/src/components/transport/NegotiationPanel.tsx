import { useState, type FormEvent } from "react";
import { Check, Loader2, Reply, Send, Undo2, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ActionError, Detail, TradeStatusBadge } from "../trade/TradeBits";
import { DriverLine } from "../marketplace/DeliveryStatus";
import { formatTaka } from "../../lib/marketplace-query";
import { formatDateTime } from "../../lib/trade-format";
import { validateFareOffer, vehicleLabel } from "../../lib/transport-format";
import { transportApi } from "../../lib/transport-api";
import { useJobAction } from "../../hooks/use-job-action";
import { ReputationDialog } from "../reviews/ReputationPanel";
import type { TransportJobDetail, TransportNegotiation, TransportOffer, TransportOfferBody } from "../../lib/transport-types";

const field = "mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm";

/** Fare, optional dates and conditions: a driver's offer or either side's counteroffer. */
export function FareOfferForm({
  submitLabel,
  onSubmit,
  busy,
}: {
  submitLabel: string;
  onSubmit: (body: TransportOfferBody) => unknown;
  busy: boolean;
}) {
  const { t } = useLanguage();
  const [form, setForm] = useState({ fare: "", pickupDate: "", deliveryDate: "", conditions: "" });
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = validateFareOffer(form);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    void onSubmit(checked.value);
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border bg-background/60 p-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium">
          {t("Transport fare (৳)")}
          <input
            required
            inputMode="decimal"
            value={form.fare}
            onChange={(e) => setForm({ ...form, fare: e.target.value })}
            className={field}
            placeholder={t("e.g. 2500")}
          />
        </label>
        <label className="block text-xs font-medium">
          {t("Pickup date (optional)")}
          <input type="date" value={form.pickupDate} onChange={(e) => setForm({ ...form, pickupDate: e.target.value })} className={field} />
        </label>
        <label className="block text-xs font-medium">
          {t("Delivery date (optional)")}
          <input type="date" value={form.deliveryDate} onChange={(e) => setForm({ ...form, deliveryDate: e.target.value })} className={field} />
        </label>
      </div>
      <label className="block text-xs font-medium">
        {t("Conditions (optional)")}
        <textarea
          rows={2}
          maxLength={500}
          value={form.conditions}
          onChange={(e) => setForm({ ...form, conditions: e.target.value })}
          className={field}
        />
      </label>
      {error && <ActionError message={error} />}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Send />}
        {t(submitLabel)}
      </Button>
    </form>
  );
}

function OfferRow({ offer, driverName }: { offer: TransportOffer; driverName: string }) {
  const { t } = useLanguage();
  return (
    <li className="space-y-1 border-l-2 border-accent py-1 pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(formatTaka(offer.fare))}</span>
        <TradeStatusBadge kind="offer" status={offer.status} />
        <span className="text-xs text-muted-foreground">
          {offer.proposed_by === "driver" ? driverName : t("Requester")} · {t(formatDateTime(offer.created_at))}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(vehicleLabel(offer.vehicle_type))}
        {offer.pickup_date ? ` · ${t("Pickup")} ${offer.pickup_date}` : ""}
        {offer.expected_delivery_date ? ` · ${t("Delivery")} ${offer.expected_delivery_date}` : ""}
      </p>
      {offer.conditions && <p className="text-xs">{offer.conditions}</p>}
    </li>
  );
}

function NegotiationCard({ jobId, negotiation, onChange }: { jobId: string; negotiation: TransportNegotiation; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run } = useJobAction(onChange);
  const [countering, setCountering] = useState(false);
  const p = negotiation.permissions;
  const latest = negotiation.latest;
  const name = negotiation.is_me ? t("You") : negotiation.driver.full_name;

  return (
    <article className="space-y-3 rounded-lg border bg-card p-4" aria-label={`${t("Negotiation with")} ${negotiation.driver.full_name}`} data-job={jobId}>
      <DriverLine driver={negotiation.driver} />
      {/* Milestone 7: the requester and order parties see the driver's reviews before choosing */}
      {!negotiation.is_me && (
        <ReputationDialog
          subject={{ kind: "transport_offer", transport_offer_id: latest.offer_id }}
          name={negotiation.driver.full_name}
          label="Driver reviews"
        />
      )}
      <ol className="space-y-2" aria-label={t("Offer history")}>
        {negotiation.offers.map((offer) => (
          <OfferRow key={offer.offer_id} offer={offer} driverName={name} />
        ))}
      </ol>
      {(p.can_accept || p.can_reject || p.can_counter || p.can_withdraw) && (
        <div className="flex flex-wrap gap-2">
          {p.can_accept && (
            <Button size="sm" disabled={busy} onClick={() => run(() => transportApi.acceptOffer(latest.offer_id))}>
              <Check />
              {t("Accept fare")}
            </Button>
          )}
          {p.can_counter && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setCountering((c) => !c)}>
              <Reply />
              {t("Counteroffer")}
            </Button>
          )}
          {p.can_reject && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => transportApi.rejectOffer(latest.offer_id))}>
              <X />
              {t("Decline")}
            </Button>
          )}
          {p.can_withdraw && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => transportApi.withdrawOffer(latest.offer_id))}>
              <Undo2 />
              {t("Withdraw offer")}
            </Button>
          )}
        </div>
      )}
      {countering && p.can_counter && (
        <FareOfferForm
          submitLabel="Send counteroffer"
          busy={busy}
          onSubmit={async (body) => {
            if (await run(() => transportApi.counterOffer(latest.offer_id, body))) setCountering(false);
          }}
        />
      )}
      <ActionError message={error} />
    </article>
  );
}

/** Every negotiation the caller may see on this job (a driver sees only their own). */
export function NegotiationPanel({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const offer = useJobAction(onChange);
  const isDriver = job.my_relation === "prospective_driver" || job.my_relation === "driver";

  return (
    <section className="space-y-3" aria-labelledby="transport-offers">
      <h2 id="transport-offers" className="font-display text-xl font-semibold">
        {t(isDriver ? "Your offers" : "Transport offers")}
      </h2>
      {job.negotiations.length === 0 && (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {t(isDriver ? "You have not sent an offer yet." : "No driver has sent an offer yet.")}
        </p>
      )}
      {job.negotiations.map((negotiation) => (
        <NegotiationCard key={negotiation.latest.offer_id} jobId={job.job_id} negotiation={negotiation} onChange={onChange} />
      ))}
      {job.permissions.can_offer && (
        <div className="space-y-2">
          <Detail label="Send a fare offer">
            <span className="text-xs text-muted-foreground">{t("Your vehicle details are added from your profile.")}</span>
          </Detail>
          <FareOfferForm
            submitLabel="Send offer"
            busy={offer.busy}
            onSubmit={(body) => offer.run(() => transportApi.makeOffer(job.job_id, body))}
          />
          <ActionError message={offer.error} />
        </div>
      )}
    </section>
  );
}
