// /orders/:orderId/checkout — the buyer chooses how to pay for one order: bKash (redirect to
// bKash's own page, where the PIN and OTP are entered) or cash on delivery. Every amount is the
// server's; the browser only picks a method. A payment is only "paid" after the server has
// verified it with bKash (see BkashReturnPage).
import { useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { Banknote, CheckCircle2, Loader2, Lock, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { ActionError } from "../components/trade/TradeBits";
import { ErrorState, EmptyState } from "../components/kit/States";
import { BreakdownList, Panel, SecureNote, StatusPill, Taka } from "../components/payments/PaymentBits";
import { Button } from "../components/ui/button";
import { useApiResource } from "../hooks/use-api-resource";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { newIdempotencyKey, paymentApi } from "../lib/payment-api";
import { isPositive, orderPaymentStateInfo } from "../lib/payment-format";
import type { OrderPayment } from "../lib/payment-types";
import { cn } from "../lib/utils";

type Method = "bkash" | "cod";

export function CheckoutPage() {
  const { orderId } = useParams();
  const valid = isUuid(orderId);
  const resource = useLiveResource(valid ? (orderId ?? null) : null, (signal) => paymentApi.order(orderId ?? "", signal), {
    pollMs: 20_000,
  });
  const back = { to: `/orders/${encodeURIComponent(orderId ?? "")}`, label: "Back to order" };

  let content;
  if (!valid) content = <EmptyState title="Order not found" body="This order was not found." />;
  else if (resource.state.status === "loading") content = <div className="skeleton h-80 w-full rounded-xl" aria-hidden />;
  else if (resource.state.status === "error") {
    const err = resource.state.error;
    content =
      err instanceof ApiError && err.status === 503 ? (
        <EmptyState title="Online payment is not available yet" body="Biponi has not switched payments on. Please try again later." />
      ) : (
        <ErrorState message={err.message || "Could not load this order."} onRetry={resource.reload} />
      );
  } else if (resource.state.data.my_role !== "buyer") {
    return <Navigate to={back.to} replace />;
  } else content = <Checkout data={resource.state.data} onChange={resource.setData} refresh={resource.refresh} />;

  return (
    <TradePageFrame title="Checkout" back={back} description="Choose how you want to pay for this order.">
      {content}
    </TradePageFrame>
  );
}

function Checkout({ data, onChange, refresh }: { data: OrderPayment; onChange: (d: OrderPayment) => void; refresh: () => void }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const config = useApiResource("payment-config", (signal) => paymentApi.config(signal));
  const sandbox = config.state.status === "success" && config.state.data.bkash_mode === "sandbox";
  const codChosen = data.state === "cod";
  const [method, setMethod] = useState<Method>(data.options.bkash || codChosen ? "bkash" : "cod");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per click-through; a retry after a network error reuses it so the server never
  // starts two payments for one press.
  const key = useRef<string | null>(null);

  if (!isPositive(data.due)) {
    return (
      <EmptyState
        icon={<CheckCircle2 />}
        title="Nothing to pay"
        body={data.state === "paid" ? "This order is fully paid. Thank you!" : "There is no payment due for this order."}
        action={
          <Button asChild variant="outline">
            <Link to={`/orders/${encodeURIComponent(data.order_id)}`}>{t("Back to order")}</Link>
          </Button>
        }
      />
    );
  }

  const verifying = data.live_payment?.status === "verifying";
  const amount = method === "bkash" ? data.options.bkash_amount : data.options.cod_amount;

  async function pay() {
    setBusy(true);
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      if (method === "bkash") {
        const started = await paymentApi.startBkash(data.order_id, key.current);
        const url = started.redirect_url ?? started.payment.redirect_url;
        if (!url) throw new Error("bKash did not return a payment page. Please try again.");
        // Leave for bKash's own page; it sends the buyer back to /payments/bkash/return.
        window.location.assign(url);
        return;
      }
      const next = await paymentApi.chooseCod(data.order_id, key.current);
      key.current = null;
      onChange(next);
      toast.success(t("Cash on delivery chosen. Your delivery code is on the order page."));
      navigate(`/orders/${encodeURIComponent(data.order_id)}`);
    } catch (err) {
      // A definite answer from the server ends this attempt; a network error keeps the key.
      if (err instanceof ApiError && err.status > 0) key.current = null;
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      if (err instanceof ApiError && err.status === 409) refresh();
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-4">
        <Panel title={t("Payment method")}>
          <div role="radiogroup" aria-label={t("Payment method")} className="grid gap-3">
            <MethodCard
              value="bkash"
              selected={method === "bkash"}
              onSelect={setMethod}
              disabled={!data.options.bkash}
              icon={<Smartphone />}
              title="bKash"
              body="Pay now from your bKash account. You confirm with your PIN on bKash's secure page."
              amount={data.options.bkash_amount}
              reason={data.options.bkash ? null : data.options.bkash_reason}
              badge={sandbox ? "Test mode" : null}
            />
            <MethodCard
              value="cod"
              selected={method === "cod"}
              onSelect={setMethod}
              disabled={!data.options.cod || codChosen}
              icon={<Banknote />}
              title="Cash on delivery"
              body="Pay in cash when the crop is handed over. You give the driver or farmer a 6-digit code."
              amount={data.options.cod_amount}
              reason={codChosen ? "You have already chosen cash on delivery." : data.options.cod ? null : data.options.cod_reason}
            />
          </div>
        </Panel>

        {verifying && (
          <p className="rounded-md bg-secondary/60 p-3 text-sm">
            {t("We are confirming your last bKash payment. This page updates by itself.")}
          </p>
        )}
        <ActionError message={error} />
        <div className="space-y-3">
          <Button
            size="lg"
            className="w-full sm:w-auto"
            onClick={pay}
            disabled={busy || verifying || (method === "bkash" ? !data.options.bkash : !data.options.cod || codChosen)}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Lock />}
            {method === "bkash" ? (
              <>
                {t("Pay")} <Taka value={amount} /> {t("with bKash")}
              </>
            ) : (
              t("Confirm cash on delivery")
            )}
          </Button>
          <SecureNote />
        </div>
      </div>

      <aside className="order-first space-y-4 lg:order-none">
        <Panel
          title={t("Order summary")}
          action={<StatusPill info={orderPaymentStateInfo(data.state)} />}
          description={
            <>
              {data.crop_name ? t(data.crop_name) : null}
              {data.counterparty_name ? ` · ${t("Farmer")}: ${data.counterparty_name}` : null}
            </>
          }
        >
          <BreakdownList breakdown={data.charges} />
          {isPositive(data.paid) && (
            <p className="mt-3 flex justify-between text-sm">
              <span className="text-muted-foreground">{t("Already paid")}</span>
              <Taka value={data.paid} />
            </p>
          )}
          <p className="mt-2 flex items-baseline justify-between border-t pt-2.5">
            <span className="font-semibold">{t("To pay now")}</span>
            <span className="font-display text-2xl font-semibold text-primary">
              <Taka value={amount} />
            </span>
          </p>
          {data.delivery_fee_pending && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t("The delivery fee is added once a driver accepts the transport request.")}
            </p>
          )}
        </Panel>
      </aside>
    </div>
  );
}

function MethodCard({
  value,
  selected,
  onSelect,
  disabled,
  icon,
  title,
  body,
  amount,
  reason,
  badge,
}: {
  value: Method;
  selected: boolean;
  onSelect: (m: Method) => void;
  disabled: boolean;
  icon: React.ReactNode;
  title: string;
  body: string;
  amount: string;
  reason: string | null;
  badge?: string | null;
}) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      onClick={() => !disabled && onSelect(value)}
      className={cn(
        "flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && !disabled ? "border-primary bg-primary/5 shadow-soft" : "bg-card hover:border-primary/40",
        disabled && "cursor-not-allowed opacity-60 hover:border-border",
      )}
    >
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-lg [&_svg]:size-5",
          selected && !disabled ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            {t(title)}
            {badge && <span className="rounded bg-warning/25 px-1.5 py-0.5 text-[11px] font-semibold text-warning-foreground">{t(badge)}</span>}
          </span>
          {!disabled && <Taka value={amount} className="font-semibold" />}
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{t(body)}</span>
        {reason && <span className="mt-1.5 block text-xs font-medium text-destructive">{t(reason)}</span>}
      </span>
      <span
        aria-hidden
        className={cn(
          "mt-1 flex size-5 shrink-0 items-center justify-center rounded-full border-2",
          selected && !disabled ? "border-primary" : "border-muted-foreground/40",
        )}
      >
        {selected && !disabled && <span className="size-2.5 rounded-full bg-primary" />}
      </span>
    </button>
  );
}
