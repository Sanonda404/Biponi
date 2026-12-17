// /admin/orders — order and delivery monitoring: parties, crop, amounts, payment arrangement
// and state, delivery and the full history. Admins cannot edit an order here; status, payments
// and refunds change only through their own flows. The one intervention: stopping a delivery
// that cannot be completed (audited; the order goes back to "confirmed").
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Gavel, OctagonX } from "lucide-react";
import { toast } from "sonner";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { AdminFrame, DetailPanel, Fact, Pill, SearchBox, Section } from "../components/admin/AdminKit";
import { Filters, PagedList } from "../components/finance/FinanceKit";
import { ErrorState, SkeletonRows } from "../components/kit/States";
import { useLiveResource } from "../hooks/use-live-resource";
import { adminApi, humanize, pickName, taka, type AdminOrderDetail, type AdminOrderRow, formatDay, formatWhen, toneOf } from "../lib/admin-api";
import { termsLabel } from "../lib/payment-terms";
import { formatQuantity, unitOf } from "../lib/units";
import type { SellingUnit } from "../lib/marketplace-types";

const STATUSES = [
  { value: null, label: "All orders" },
  { value: "confirmed", label: "Confirmed" },
  { value: "awaiting_driver", label: "Awaiting driver" },
  { value: "in_transit", label: "In transit" },
  { value: "delivered", label: "Delivered" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
] as const;

const PAYMENT = [
  { value: null, label: "Any payment" },
  { value: "baki", label: "With a due date (baki)" },
  { value: "disputed", label: "With an open dispute" },
] as const;

export function OrderRowItem({ order, onOpen }: { order: AdminOrderRow; onOpen: (id: string) => void }) {
  const { t, language } = useLanguage();
  const unit = unitOf({ selling_unit: order.unit as SellingUnit });
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(order.order_id)}
        className="w-full rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">
              {pickName(language, order.crop_en, order.crop_bn) || t("Order")}{" "}
              <span className="font-normal text-muted-foreground tabular">#{order.order_id.slice(0, 8)}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {order.farmer_name} → {order.buyer_name}
              {order.driver_name && ` · ${t("Driver")}: ${order.driver_name}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Pill tone={toneOf(order.status)}>{t(humanize(order.status))}</Pill>
            <Pill tone={toneOf(order.payment_state)}>{t(humanize(order.payment_state))}</Pill>
            {order.disputes_open > 0 && (
              <Pill tone="bad">
                <Gavel className="size-3" aria-hidden />
                {t("Dispute")}
              </Pill>
            )}
          </div>
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Fact label="Quantity">{order.quantity ? t(formatQuantity(order.quantity, unit)) : "—"}</Fact>
          <Fact label="Goods total">{taka(order.total_amount)}</Fact>
          <Fact label="Paid">{taka(order.paid)}</Fact>
          <Fact label="Due">{taka(order.due)}</Fact>
          <Fact label="Payment terms">{t(termsLabel(order.payment_terms))}</Fact>
        </dl>
        {order.overdue && (
          <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-clay">
            <AlertTriangle className="size-3.5" aria-hidden />
            {t("Overdue since")} {formatDay(order.balance_due_date, language)}
          </p>
        )}
      </button>
    </li>
  );
}

function OrderDetailView({ order, onChange }: { order: AdminOrderDetail; onChange: (order: AdminOrderDetail) => void }) {
  const { t, language } = useLanguage();
  const [stopping, setStopping] = useState(false);
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone={toneOf(order.status)}>{t(humanize(order.status))}</Pill>
        <Pill tone={toneOf(order.payment_state)}>{t(humanize(order.payment_state))}</Pill>
        {order.delivery_status && <Pill tone="info">{t("Delivery")}: {t(humanize(order.delivery_status))}</Pill>}
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <Fact label="Farmer">{order.farmer_name}</Fact>
        <Fact label="Buyer">{order.buyer_name}</Fact>
        <Fact label="Driver">{order.driver_name || "—"}</Fact>
        <Fact label="Confirmed">{formatWhen(order.confirmed_at, language)}</Fact>
        <Fact label="Payment terms">{t(termsLabel(order.payment_terms))}</Fact>
        <Fact label="Advance">{order.payment_terms ? taka(order.advance_amount) : "—"}</Fact>
        <Fact label="Balance due by">{order.balance_due_date ? formatDay(order.balance_due_date, language) : "—"}</Fact>
        <Fact label="Delivery address">{order.delivery_address || "—"}</Fact>
      </dl>
      <Section title="Amounts">
        <dl className="divide-y rounded-lg border text-sm">
          {([
            ["Goods", order.subtotal],
            ["Delivery fee", order.delivery_fee],
            ["Platform fee", order.platform_fee],
            ["Cash on delivery fee", order.cod_fee],
            ["Total", order.total_due],
            ["Paid", order.paid],
            ["Refunded", order.refunded],
            ["Due", order.due],
          ] as const).map(([label, value]) => (
            <div key={label} className="flex justify-between px-3 py-1.5">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd className="tabular font-medium">{taka(value)}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Payments">
        {order.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No payment yet.")}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {order.payments.map((p) => (
              <li key={p.payment_id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                <span>
                  {t(p.method === "bkash" ? "bKash" : "Cash on delivery")}
                  <span className="block text-xs text-muted-foreground">{formatWhen(p.paid_at || p.created_at, language)}</span>
                </span>
                <span className="text-right">
                  <span className="block tabular">{taka(p.amount)}</span>
                  <Pill tone={toneOf(p.status)}>{t(humanize(p.status))}</Pill>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {order.disputes.length > 0 && (
        <Section title="Disputes">
          <ul className="space-y-1.5 text-sm">
            {order.disputes.map((d) => (
              <li key={d.dispute_id} className="rounded-lg border px-3 py-2">
                <span className="flex justify-between gap-2">
                  <span className="font-medium">{t(humanize(d.reason))} · {d.raised_by_name}</span>
                  <Pill tone={toneOf(d.status)}>{t(humanize(d.status))}</Pill>
                </span>
                {d.description && <span className="block text-xs text-muted-foreground">{d.description}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {order.delivery_can_stop && (
        <Section title="Delivery">
          <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p>
              {t("If this delivery cannot be completed (breakdown, unreachable buyer), stop it. The order goes back to confirmed: the buyer can book another driver or the order can be cancelled and refunded.")}
            </p>
            <Button type="button" size="sm" variant="destructive" onClick={() => setStopping(true)}>
              <OctagonX aria-hidden />
              {t("Stop this delivery")}
            </Button>
          </div>
          <ActionDialog
            open={stopping}
            title="Stop this delivery?"
            description={`${order.driver_name ?? ""} · ${order.farmer_name} → ${order.buyer_name}`}
            submitLabel="Stop delivery"
            destructive
            fields={[{ name: "reason", label: "Reason (shown to the buyer, farmer and driver, and kept in the audit trail)", kind: "textarea", min: 3 }]}
            onClose={() => setStopping(false)}
            onSubmit={async (values) => {
              onChange(await adminApi.stopDelivery(order.order_id, values.reason));
              setStopping(false);
              toast.success(t("Delivery stopped. Everyone involved has been told."));
            }}
          />
        </Section>
      )}
      <Section title="History">
        <ol className="space-y-2 border-l pl-4 text-sm">
          {order.timeline.map((e, i) => (
            <li key={`${e.at}-${i}`} className="relative">
              <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
              <span className="font-medium">{t(e.label)}</span>
              {e.detail && <span className="text-muted-foreground"> · {e.detail}</span>}
              <span className="block text-xs text-muted-foreground">{formatWhen(e.at, language)}</span>
            </li>
          ))}
        </ol>
      </Section>
      <p className="text-xs text-muted-foreground">
        {t("Orders are read-only here, except stopping a delivery that cannot be completed. Payments and refunds change only through their own steps.")}
      </p>
    </>
  );
}

export function AdminOrdersPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const status = params.get("status");
  const payment = params.get("payment");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useLiveResource(`admin-orders-${status}-${payment}-${q}-${page}`, (signal) =>
    adminApi.orders({ status: status ?? undefined, payment: payment ?? undefined, q, page }, signal), { pollMs: 60_000 },
  );
  const detail = useLiveResource(openId ? `admin-order-${openId}` : null, (signal) => adminApi.order(openId!, signal));
  const onSearch = useCallback((v: string) => {
    setQ(v);
    setPage(1);
  }, []);
  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  return (
    <AdminFrame title="Orders and deliveries" description="Monitor every order, its payment arrangement and its delivery.">
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No order matches these filters."
        filters={
          <div className="space-y-3">
            <SearchBox value={q} onChange={onSearch} placeholder="Search by farmer, buyer or order number" />
            <Filters options={STATUSES} value={status} onChange={(v) => setFilter("status", v)} />
            <Filters options={PAYMENT} value={payment} onChange={(v) => setFilter("payment", v)} />
          </div>
        }
      >
        {(items) => (
          <ul className="space-y-2">
            {items.map((o) => (
              <OrderRowItem key={o.order_id} order={o} onOpen={setOpenId} />
            ))}
          </ul>
        )}
      </PagedList>
      <DetailPanel open={openId !== null} onClose={() => setOpenId(null)} title={t("Order details")}>
        {detail.state.status === "loading" ? (
          <SkeletonRows rows={4} />
        ) : detail.state.status === "error" ? (
          <ErrorState message={detail.state.error.message} onRetry={detail.reload} />
        ) : (
          <OrderDetailView order={detail.state.data} onChange={detail.setData} />
        )}
      </DetailPanel>
    </AdminFrame>
  );
}
