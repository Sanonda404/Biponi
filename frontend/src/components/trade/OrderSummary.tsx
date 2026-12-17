import { useState } from "react";
import { Link } from "react-router-dom";
import { Ban, MessagesSquare } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { formatTaka } from "../../lib/marketplace-query";
import { formatQuantity, pricePerUnitLabel, unitOf } from "../../lib/units";
import { formatDateTime, roleLabel } from "../../lib/trade-format";
import type { Order } from "../../lib/trade-types";
import { CancelOrderDialog } from "./CancelOrderDialog";
import { Detail, ListingRefSummary, PartyLine, SuccessNote, TradeStatusBadge } from "./TradeBits";
import { PaymentTermsLine } from "./PaymentTermsLine";
import { ReputationDialog } from "../reviews/ReputationPanel";

/** Status steps a Milestone 3 order can show; later steps arrive with Milestone 4. */
const STEPS = ["confirmed", "awaiting_driver", "in_transit", "delivered", "completed"] as const;
const STEP_LABELS: Record<(typeof STEPS)[number], string> = {
  confirmed: "Confirmed",
  awaiting_driver: "Awaiting driver",
  in_transit: "In transit",
  delivered: "Delivered",
  completed: "Completed",
};

/** Where an order is in its life, as a simple step list (or the cancellation). */
export function OrderStatusTrack({ order }: { order: Order }) {
  const { t } = useLanguage();
  if (order.status === "cancelled" || order.status === "disputed") return null;
  const current = STEPS.indexOf(order.status as (typeof STEPS)[number]);
  return (
    <ol className="flex flex-wrap gap-2 text-xs" aria-label={t("Order progress")}>
      {STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? "step" : undefined}
          className={
            index <= current
              ? "rounded-full bg-primary px-2.5 py-1 font-semibold text-primary-foreground"
              : "rounded-full bg-muted px-2.5 py-1 text-muted-foreground"
          }
        >
          {t(STEP_LABELS[step])}
        </li>
      ))}
    </ol>
  );
}

/** Full order details for either side, with cancellation when the server allows it. */
export function OrderSummary({
  order,
  onChange,
  onConflict,
}: {
  order: Order;
  onChange: (order: Order) => void;
  onConflict?: () => void;
}) {
  const { t } = useLanguage();
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const counterpartyRole = order.my_role === "buyer" ? "farmer" : "buyer";
  const cancellation = order.cancellation;

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <ListingRefSummary listing={order.listing} />
          <TradeStatusBadge kind="order" status={order.status} />
        </div>
        <PartyLine
          party={order.counterparty}
          role={roleLabel(counterpartyRole)}
          reviews={
            <ReputationDialog
              subject={{ kind: "order", order_id: order.order_id, role: counterpartyRole }}
              name={order.counterparty.full_name}
            />
          }
        />
        <OrderStatusTrack order={order} />
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Detail label="Quantity">{t(formatQuantity(order.quantity_kg, unitOf(order.listing)))}</Detail>
          <Detail label={pricePerUnitLabel(unitOf(order.listing))}>{t(formatTaka(order.price_per_kg))}</Detail>
          <Detail label="Total">
            <span className="text-lg text-primary">{t(formatTaka(order.total_amount))}</span>
          </Detail>
          <Detail label="Confirmed on">{t(formatDateTime(order.confirmed_at))}</Detail>
        </dl>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label="Delivery address">{order.delivery_address || t("Not specified")}</Detail>
          {order.payment_terms && (
            <Detail label="Payment terms">
              <PaymentTermsLine terms={order.payment_terms} advance={order.advance_amount} dueDate={order.balance_due_date} />
            </Detail>
          )}
          {order.completed_at && <Detail label="Completed on">{t(formatDateTime(order.completed_at))}</Detail>}
        </dl>
        <div className="flex flex-wrap gap-2">
          {order.thread_id && (
            <Button variant="outline" asChild>
              <Link to={`/negotiations/${order.thread_id}`}>
                <MessagesSquare />
                {t("Open negotiation")}
              </Link>
            </Button>
          )}
          {order.permissions.can_cancel && (
            <Button variant="destructive" onClick={() => setCancelling(true)}>
              <Ban />
              {t("Cancel order")}
            </Button>
          )}
        </div>
      </section>

      <SuccessNote message={notice} />

      {cancellation && (
        <section role="note" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <h2 className="font-semibold text-destructive">{t("Order cancelled")}</h2>
          <dl className="mt-2 grid gap-3 sm:grid-cols-3">
            <Detail label="Cancelled by">
              {cancellation.cancelled_by
                ? t(cancellation.cancelled_by === order.my_role ? "You" : roleLabel(cancellation.cancelled_by))
                : "—"}
            </Detail>
            <Detail label="Cancelled on">{cancellation.cancelled_at ? t(formatDateTime(cancellation.cancelled_at)) : "—"}</Detail>
            <Detail label="Reason">{cancellation.reason ?? "—"}</Detail>
          </dl>
        </section>
      )}

      <CancelOrderDialog
        order={order}
        open={cancelling}
        onClose={() => setCancelling(false)}
        onConflict={onConflict}
        onCancelled={(updated) => {
          setCancelling(false);
          setNotice("The order was cancelled and the quantity went back to the listing.");
          onChange(updated);
        }}
      />
    </div>
  );
}
