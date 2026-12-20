// /orders/:orderId/checkout — the buyer chooses how to pay for one order: bKash (redirect to
// bKash's own page, or gated mock bKash in non-production) or cash on delivery. Every amount is
// the server's; the browser only picks a method.
import { useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { Banknote, CheckCircle2, Loader2, Lock, Smartphone, Truck } from "lucide-react";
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
import { formatDate, isListingId as isUuid } from "../lib/marketplace-query";
import { newIdempotencyKey, paymentApi } from "../lib/payment-api";
import { isPositive, orderPaymentStateInfo } from "../lib/payment-format";
import type { OrderPayment, PaymentConfig } from "../lib/payment-types";
import { termsLabel } from "../lib/payment-terms";
import { cn } from "../lib/utils";

type Method = "bkash" | "cod";
type Portion = "due_now" | "all" | "fee";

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
  const cfg = config.state.status === "success" ? (config.state.data as PaymentConfig & { bkash_mock_mode?: boolean }) : null;
  const sandbox = cfg?.bkash_mode === "sandbox";
  const bkashMockMode = Boolean(cfg?.bkash_mock_mode);
  const codChosen = data.state === "cod";
  const bkashSelectable = data.options.bkash || bkashMockMode;
  const [method, setMethod] = useState<Method>(bkashSelectable || codChosen ? "bkash" : "cod");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const options = data.options;
  const hasTerms = Boolean(options.payment_terms);
  const dueNow = options.due_now ?? options.bkash_amount;
  const [portion, setPortion] = useState<Portion>(isPositive(dueNow) ? "due_now" : "all");
  const feeLeft = options.confirmation_fee_left ?? "0";
  const feeOwed = isPositive(feeLeft);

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
  const fullAmount = hasTerms && portion === "due_now" ? dueNow : options.bkash_amount;
  const bkashAmount = portion === "fee" ? feeLeft : fullAmount;
  const amount = method === "bkash" ? bkashAmount : options.cod_amount;
  const splitChoice = hasTerms && isPositive(options.due_later ?? "0");
  const smallest = splitChoice && isPositive(dueNow) ? dueNow : options.bkash_amount;
  const feeChoice = feeOwed && Number(feeLeft) < Number(smallest);
  const portionChoice = (splitChoice || feeChoice) && method === "bkash";
  const bkashReady = data.options.bkash || bkashMockMode;

  async function pay() {
    setBusy(true);
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      if (method === "bkash") {
        const payPortion = portion === "fee" ? "fee" : hasTerms ? portion : "due_now";
        if (bkashMockMode) {
          const next = await paymentApi.payBkashMock(data.order_id, key.current, payPortion);
          key.current = null;
          void next;
          refresh();
          toast.success(t("Mock bKash payment completed. Order is now confirmed."));
          navigate(`/orders/${encodeURIComponent(data.order_id)}`);
          return;
        }
        const started = await paymentApi.startBkash(data.order_id, key.current, payPortion);
        const url = started.redirect_url ?? started.payment.redirect_url;
        if (!url) throw new Error("bKash did not return a payment page. Please try again.");
        window.location.assign(url);
        return;
      }
      const next = await paymentApi.chooseCod(data.order_id, key.current);
      key.current = null;
      onChange(next);
      toast.success(t("Cash on delivery chosen. Your delivery code is on the order page."));
      navigate(`/orders/${encodeURIComponent(data.order_id)}`);
    } catch (err) {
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
              disabled={!bkashReady}
              icon={<Smartphone />}
              title="bKash"
              body={
                bkashMockMode
                  ? "Mock bKash mode is active. Pay now to immediately confirm this order without leaving Biponi."
                  : "Pay now from your bKash account. You confirm with your PIN on bKash's secure page."
              }
              amount={bkashAmount}
              reason={bkashReady ? null : data.options.bkash_reason}
              badge={bkashMockMode ? "Mock mode" : sandbox ? "Test mode" : null}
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

        {feeOwed && (
          <p className="flex gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
            <Truck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>
              {t("Pay the Biponi confirmation fee to confirm this order. You can request transport once it is paid.")}
            </span>
          </p>
        )}

        {portionChoice && (
          <Panel title={t("How much to pay now")}>
            <div role="radiogroup" aria-label={t("How much to pay now")} className="grid gap-2 sm:grid-cols-2">
              {feeChoice && (
                <PortionCard
                  selected={portion === "fee"}
                  disabled={false}
                  onSelect={() => {
                    setPortion("fee");
                    key.current = null;
                  }}
                  title="Confirmation fee only"
                  amount={feeLeft}
                  note="Confirms the order. Pay the rest later as agreed."
                />
              )}
              {splitChoice && (
                <PortionCard
                  selected={portion === "due_now"}
                  disabled={!isPositive(dueNow)}
                  onSelect={() => {
                    setPortion("due_now");
                    key.current = null;
                  }}
                  title={isPositive(data.paid) ? "Pay what is due now" : "Advance payment"}
                  amount={dueNow}
                  note={isPositive(dueNow) ? null : "Nothing is payable yet under the agreed terms."}
                />
              )}
              <PortionCard
                selected={portion === "all"}
                disabled={false}
                onSelect={() => {
                  setPortion("all");
                  key.current = null;
                }}
                title="Pay everything now"
                amount={options.bkash_amount}
                note={null}
              />
            </div>
          </Panel>
        )}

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
            disabled={busy || verifying || (method === "bkash" ? !bkashReady : !data.options.cod || codChosen)}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Lock />}
            {method === "bkash" ? (
              bkashMockMode ? (
                <>
                  {t("Mock pay")} <Taka value={amount} /> {t("& confirm order")}
                </>
              ) : (
                <>
                  {t("Pay")} <Taka value={amount} /> {t("with bKash")}
                </>
              )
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
          {options.confirmation_fee && isPositive(options.confirmation_fee) && (
            <p className="mt-3 flex justify-between gap-3 text-sm">
              <span className="text-muted-foreground">{t("Confirmation fee")}</span>
              <span className={feeOwed ? "font-medium text-[var(--clay)]" : "font-medium text-primary"}>
                {feeOwed ? t("Not paid yet") : t("Paid")}
              </span>
            </p>
          )}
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
          {hasTerms && (
            <dl className="mt-3 space-y-1.5 border-t pt-2.5 text-sm">
              <TermRow label="Payment terms">{t(termsLabel(options.payment_terms))}</TermRow>
              {options.advance_amount && isPositive(options.advance_amount) && (
                <TermRow label="Advance payment">
                  <Taka value={options.advance_amount} />
                </TermRow>
              )}
              <TermRow label="Due now">
                <Taka value={dueNow} />
              </TermRow>
              {isPositive(options.due_later ?? "0") && (
                <TermRow label="Due later">
                  <Taka value={options.due_later ?? "0"} />
                </TermRow>
              )}
              {options.balance_due_date && (
                <TermRow label="Payment due date">{t(formatDate(options.balance_due_date))}</TermRow>
              )}
              {options.overdue && (
                <p className="rounded-md bg-destructive/10 px-2 py-1.5 text-xs font-medium text-destructive">
                  {t("The payment date has passed. Please pay the outstanding amount.")}
                </p>
              )}
            </dl>
          )}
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

function TermRow({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{t(label)}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function PortionCard({
  selected,
  disabled,
  onSelect,
  title,
  amount,
  note,
}: {
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  title: string;
  amount: string;
  note: string | null;
}) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      onClick={() => !disabled && onSelect()}
      className={cn(
        "rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && !disabled ? "border-primary bg-primary/5" : "bg-card hover:border-primary/40",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <span className="block text-sm font-semibold">{t(title)}</span>
      <Taka value={amount} className="mt-0.5 block font-display text-lg text-primary" />
      {note && <span className="mt-1 block text-xs text-muted-foreground">{t(note)}</span>}
    </button>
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