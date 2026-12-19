// /payments — the buyer's payments across all orders (bKash and cash on delivery), newest first.
import { Link, useSearchParams } from "react-router-dom";
import { HandCoins, Receipt } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { Pager, StatusPill, Taka } from "../components/payments/PaymentBits";
import { useApiResource } from "../hooks/use-api-resource";
import { ApiError } from "../lib/api";
import { paymentApi } from "../lib/payment-api";
import { PAYMENT_METHOD_LABEL, formatDateTime, paymentStatusInfo } from "../lib/payment-format";

export function PaymentsPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const resource = useApiResource(`payments-${page}`, (signal) => paymentApi.mine(page, signal));

  let content;
  if (resource.state.status === "loading") content = <SkeletonRows rows={5} />;
  else if (resource.state.status === "error") {
    const err = resource.state.error;
    content =
      err instanceof ApiError && err.status === 503 ? (
        <EmptyState icon={<Receipt />} title="Payments are not switched on yet" />
      ) : (
        <ErrorState message={err.message || "Could not load your payments."} onRetry={resource.reload} />
      );
  } else if (resource.state.data.items.length === 0) {
    content = (
      <EmptyState
        icon={<Receipt />}
        title="No payments yet"
        body="When you pay for an order with bKash or choose cash on delivery, it shows here."
      />
    );
  } else {
    const data = resource.state.data;
    content = (
      <div className="space-y-3">
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {data.items.map((p) => (
            <li key={p.payment_id}>
              <Link
                to={`/orders/${encodeURIComponent(p.order_id)}`}
                className="flex flex-col gap-2 p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {p.crop_name ? t(p.crop_name) : t("Order")}
                    {p.farmer_name && <span className="font-normal text-muted-foreground"> · {p.farmer_name}</span>}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t(PAYMENT_METHOD_LABEL[p.method] ?? p.method)} · {t(formatDateTime(p.paid_at ?? p.created_at))}
                    {p.provider_trx_id && <span className="ml-1 font-mono">· {p.provider_trx_id}</span>}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <Taka value={p.amount} className="font-display text-lg font-semibold" />
                  <StatusPill info={paymentStatusInfo(p.status)} />
                </div>
              </Link>
              {Number(p.refunded_amount) > 0 && (
                <p className="px-4 pb-3 text-xs text-muted-foreground">
                  {t("Refunded")}: <Taka value={p.refunded_amount} />
                </p>
              )}
            </li>
          ))}
        </ul>
        <Pager page={data.page} pages={data.pages} onPage={(next) => setParams({ page: String(next) })} />
      </div>
    );
  }

  return (
    <TradePageFrame
      title="My payments"
      description="Every payment you made on Biponi, with its bKash transaction ID."
      actions={
        // Baki (credit under agreed payment terms) belongs with the buyer's money, under Wallet.
        <Link
          to="/baki"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border bg-card px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HandCoins className="size-4" aria-hidden />
          {t("Baki")}
        </Link>
      }
    >
      {content}
    </TradePageFrame>
  );
}
