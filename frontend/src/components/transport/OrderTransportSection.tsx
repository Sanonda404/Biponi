import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { ActionError } from "../trade/TradeBits";
import { useLiveResource } from "../../hooks/use-live-resource";
import { addDays, dhakaToday } from "../../lib/trade-format";
import { VEHICLE_TYPES, validateTransportRequest, vehicleLabel } from "../../lib/transport-format";
import { transportApi } from "../../lib/transport-api";
import type { Order } from "../../lib/trade-types";
import type { VehicleType } from "../../lib/transport-types";
import { unitOf } from "../../lib/units";
import { TransportJobCard } from "./TransportJobCard";
import { DeliveryPointPicker } from "./DeliveryPointPicker";
import { jobPath } from "../../lib/transport-format";

const field = "mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm";

/** Buyer or farmer asks drivers for transport for a confirmed order. */
export function TransportRequestForm({ order, onCreated }: { order: Order; onCreated: (jobId: string) => void }) {
  const { t } = useLanguage();
  const unit = unitOf(order.listing);
  const today = dhakaToday();
  const [form, setForm] = useState({
    pickupDate: addDays(today, 1),
    deliveryDate: addDays(today, 2),
    vehicle: "" as VehicleType | "",
    loadKg: "",
    conditions: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const checked = validateTransportRequest(form, unit, today);
    if (!checked.ok) return setError(checked.error);
    setBusy(true);
    setError(null);
    try {
      const job = await transportApi.requestTransport(order.order_id, checked.value);
      onCreated(job.job_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border bg-card p-4" noValidate aria-label={t("Request transport")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium">
          {t("Pickup date")}
          <input type="date" required min={today} value={form.pickupDate} onChange={(e) => setForm({ ...form, pickupDate: e.target.value })} className={field} />
        </label>
        <label className="block text-xs font-medium">
          {t("Expected delivery date")}
          <input type="date" required min={form.pickupDate || today} value={form.deliveryDate} onChange={(e) => setForm({ ...form, deliveryDate: e.target.value })} className={field} />
        </label>
        <label className="block text-xs font-medium">
          {t("Vehicle type")}
          <select value={form.vehicle} onChange={(e) => setForm({ ...form, vehicle: e.target.value as VehicleType | "" })} className={field}>
            <option value="">{t("Any vehicle")}</option>
            {VEHICLE_TYPES.map((v) => (
              <option key={v} value={v}>
                {t(vehicleLabel(v))}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium">
          {t(unit === "piece" ? "Estimated load weight (kg)" : "Load weight in kg (optional)")}
          <input
            inputMode="decimal"
            required={unit === "piece"}
            value={form.loadKg}
            onChange={(e) => setForm({ ...form, loadKg: e.target.value })}
            className={field}
            placeholder={unit === "piece" ? t("e.g. 60") : t("Order quantity")}
          />
        </label>
      </div>
      <label className="block text-xs font-medium">
        {t("Conditions for the driver (optional)")}
        <textarea rows={2} maxLength={500} value={form.conditions} onChange={(e) => setForm({ ...form, conditions: e.target.value })} className={field} />
      </label>
      <ActionError message={error} />
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Truck />}
        {t("Request transport")}
      </Button>
    </form>
  );
}

const ACTIVE = new Set(["open", "assigned", "in_progress"]);

/** The order's transport: history of requests and, when allowed, a new request. */
export function OrderTransportSection({ order }: { order: Order }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const jobs = useLiveResource(`order-transport-${order.order_id}`, (signal) => transportApi.orderTransport(order.order_id, signal), {
    pollMs: 60_000,
  });
  const [asking, setAsking] = useState(false);

  let body;
  if (jobs.state.status === "loading") body = <Skeleton className="h-32 w-full" />;
  else if (jobs.state.status === "error")
    body = (
      <div className="space-y-2">
        <ActionError message={jobs.state.error.message} />
        <Button variant="outline" size="sm" onClick={jobs.reload}>
          {t("Try again")}
        </Button>
      </div>
    );
  else {
    const list = jobs.state.data;
    // Transport is the buyer's to arrange and pay for, once the confirmation fee is paid.
    // The server enforces both; this only hides what would be refused.
    const isBuyer = order.my_role === "buyer";
    const open = order.status === "confirmed" && !list.some((job) => ACTIVE.has(job.status));
    const feeLeft = order.confirmation_fee_left ?? "0";
    const feeOwed = Number(feeLeft) > 0;
    const canRequest = isBuyer && open && !feeOwed;
    body = (
      <div className="space-y-3">
        {!isBuyer && (
          <p className="rounded-md bg-secondary/60 p-3 text-sm text-muted-foreground">
            {t("The buyer arranges and pays for transport. You can follow the delivery here.")}
          </p>
        )}
        {list.length === 0 && !canRequest && !(isBuyer && open && feeOwed) && (
          <p className="text-sm text-muted-foreground">{t("No transport for this order.")}</p>
        )}
        {isBuyer && open && feeOwed && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4 text-sm">
            <span className="text-muted-foreground">
              {t("Pay the Biponi confirmation fee to confirm this order. You can request transport once it is paid.")}
            </span>
            <Button size="sm" asChild>
              <Link to={`/orders/${encodeURIComponent(order.order_id)}/checkout`}>{t("Pay confirmation fee")}</Link>
            </Button>
          </div>
        )}
        {canRequest &&
          (asking ? (
            <TransportRequestForm order={order} onCreated={(jobId) => navigate(jobPath(jobId))} />
          ) : (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4 text-sm">
              <span className="text-muted-foreground">{t("Need a driver for this order?")}</span>
              <Button size="sm" onClick={() => setAsking(true)}>
                <Truck />
                {t("Request transport")}
              </Button>
            </div>
          ))}
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((job) => (
            <TransportJobCard key={job.job_id} job={job} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3" aria-labelledby="order-transport">
      <h2 id="order-transport" className="font-display text-xl font-semibold">
        {t("Transport and delivery")}
      </h2>
      {/* Milestone 6: the exact delivery point (buyer chooses; farmer and assigned driver see it) */}
      {order.status !== "cancelled" && <DeliveryPointPicker orderId={order.order_id} />}
      {body}
    </section>
  );
}
