import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, CreditCard, Info, KeyRound, Loader2, Sparkles, Undo2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { ActionError } from "../trade/TradeBits";
import { ErrorState } from "../kit/States";
import { useLiveResource } from "../../hooks/use-live-resource";
import { ApiError } from "../../lib/api";
import { fieldClass } from "../../lib/buyer";
import { newIdempotencyKey, paymentApi } from "../../lib/payment-api";
import {
  PAYMENT_METHOD_LABEL,
  formatDateTime,
  isPositive,
  isSettling,
  orderPaymentStateInfo,
  paymentStatusInfo,
  refundStatusInfo,
} from "../../lib/payment-format";
import type { OrderPayment, PaymentConfig } from "../../lib/payment-types";
import { CodCollectPanel } from "./CodCollectPanel";
import { BreakdownList, StatusPill, Taka } from "./PaymentBits";

/**
 * The money side of one order, on the order page. The buyer sees what is due, pays (through
 * the checkout page or gated mock bKash in non-production), reads the COD delivery code,
 * confirms receipt and asks for a refund.
 * Renders nothing before migration 009 (the endpoint answers 503).
 */
export function OrderPaymentSection({ orderId, onOrderChanged }: { orderId: string; onOrderChanged?: () => void }) {
  const resource = useLiveResource(orderId, (signal) => paymentApi.order(orderId, signal), { pollMs: 30_000 });
  const [bkashMockMode, setBkashMockMode] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    paymentApi
      .config(controller.signal)
      .then((cfg: PaymentConfig & { bkash_mock_mode?: boolean }) => {
        if (!controller.signal.aborted) setBkashMockMode(Boolean(cfg?.bkash_mock_mode));
      })
      .catch(() => {
        if (!controller.signal.aborted) setBkashMockMode(false);
      });
    return () => controller.abort();
  }, [orderId]);

  if (resource.state.status !== "success") {
    if (resource.state.status === "loading") return <div className="skeleton h-40 w-full rounded-xl" aria-hidden />;
    const err = resource.state.error;
    if (err instanceof ApiError && [403, 404, 503].includes(err.status)) return null;
    return <ErrorState message={err.message || "Could not load the payment for this order."} onRetry={resource.reload} />;
  }
  return (
    <OrderPaymentView
      data={resource.state.data}
      bkashMockMode={bkashMockMode}
      onChange={resource.setData}
      refresh={resource.refresh}
      onOrderChanged={onOrderChanged}
    />
  );
}

/** The section for data already loaded (the buyer's or the farmer's side). */
export function OrderPaymentView({
  data,
  bkashMockMode = false,
  onChange,
  refresh,
  onOrderChanged,
}: {
  data: OrderPayment;
  bkashMockMode?: boolean;
  onChange: (data: OrderPayment) => void;
  refresh: () => void;
  onOrderChanged?: () => void;
}) {
  return data.my_role === "buyer" ? (
    <BuyerPayment data={data} bkashMockMode={bkashMockMode} onChange={onChange} refresh={refresh} onOrderChanged={onOrderChanged} />
  ) : (
    <FarmerPayment data={data} refresh={refresh} onOrderChanged={onOrderChanged} />
  );
}

function Shell({ data, children }: { data: OrderPayment; children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5" aria-label={t("Payment")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <CreditCard className="size-5 text-primary" aria-hidden />
          {t("Payment")}
        </h2>
        <StatusPill info={orderPaymentStateInfo(data.state)} />
      </div>
      {children}
    </section>
  );
}

function Totals({ data }: { data: OrderPayment }) {
  const { t } = useLanguage();
  return (
    <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/60 p-3 text-center">
      <div>
        <dt className="text-xs text-muted-foreground">{t("Paid")}</dt>
        <dd className="font-semibold">
          <Taka value={data.paid} />
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t("Refunded")}</dt>
        <dd className="font-semibold">
          <Taka value={data.refunded} />
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t("Due")}</dt>
        <dd className={isPositive(data.due) ? "font-semibold text-warning-foreground" : "font-semibold"}>
          <Taka value={data.due} />
        </dd>
      </div>
    </dl>
  );
}

function Note({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-secondary/60 p-2.5 text-sm text-secondary-foreground">
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon ?? <Info />}</span>
      <span>{children}</span>
    </p>
  );
}

function BuyerPayment({
  data,
  bkashMockMode,
  onChange,
  refresh,
  onOrderChanged,
}: {
  data: OrderPayment;
  bkashMockMode: boolean;
  onChange: (data: OrderPayment) => void;
  refresh: () => void;
  onOrderChanged?: () => void;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [mockBusy, setMockBusy] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const mockIdempotencyRef = useRef<string | null>(null);

  const live = data.live_payment;
  const canPay = isPositive(data.due) && (data.options.bkash || data.options.cod) && !live;
  const canMockBkash = bkashMockMode && isPositive(data.due) && Boolean(data.options.bkash) && !mockBusy;
  const reason = data.options.bkash_reason ?? data.options.cod_reason;

  async function payBkashMock() {
    if (mockBusy) return;
    setMockBusy(true);
    try {
      const key = mockIdempotencyRef.current ?? newIdempotencyKey();
      mockIdempotencyRef.current = key;
      await paymentApi.payBkashMock(data.order_id, key, "due_now");
      mockIdempotencyRef.current = null;
      toast.success(t("Mock bKash payment completed. Order is now confirmed."));
      refresh();
      onOrderChanged?.();
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Mock bKash payment failed."));
      refresh();
    } finally {
      setMockBusy(false);
    }
  }

  async function confirmReceipt() {
    setBusy(true);
    try {
      onChange(await paymentApi.confirmReceipt(data.order_id));
      toast.success(t("Thank you. The order is marked as received."));
      onOrderChanged?.();
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Something went wrong. Please try again."));
      refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell data={data}>
      <BreakdownList breakdown={data.charges} />
      <Totals data={data} />

      {data.group_deal_open && <Note icon={<Clock />}>{t("You can pay once the group deal closes.")}</Note>}
      {data.delivery_fee_pending && (
        <Note icon={<Clock />}>{t("The delivery fee is added once a driver accepts the transport request.")}</Note>
      )}

      {live && live.method === "bkash" && (
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              {t("bKash payment")} · <Taka value={live.amount} />
            </p>
            <StatusPill info={paymentStatusInfo(live.status)} />
          </div>
          {live.status === "initiated" && (
            <Button size="sm" asChild>
              <Link to={`/orders/${encodeURIComponent(data.order_id)}/checkout`}>{t("Continue payment")}</Link>
            </Button>
          )}
          {live.status === "verifying" && (
            <p className="text-sm text-muted-foreground">{t("We are confirming this payment with bKash. This page updates by itself.")}</p>
          )}
        </div>
      )}

      {data.cod && data.cod.status === "pending" && (
        <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="size-4 text-primary" aria-hidden />
            {t("Your delivery code")}
          </p>
          {data.cod.delivery_code ? (
            <p className="font-mono text-3xl font-semibold tracking-[0.35em] text-primary" aria-live="polite">
              {data.cod.delivery_code}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {t("Pay")} <Taka value={data.cod.amount_expected} className="font-semibold text-foreground" />{" "}
            {t(data.cod.collector === "farmer" ? "in cash to the farmer" : "in cash to the driver")}
            {". "}
            {t("Tell them this code only after you have received your crop.")}
          </p>
          {data.cod.locked && (
            <p className="text-sm text-destructive">{t("Too many wrong codes were entered. Biponi support will contact you.")}</p>
          )}
        </div>
      )}

      {(canPay || canMockBkash) && (
        <div className="flex flex-wrap items-center gap-2">
          {canPay && (
            <Button asChild>
              <Link to={`/orders/${encodeURIComponent(data.order_id)}/checkout`}>
                <Wallet />
                {t("Pay")} <Taka value={data.due} />
              </Link>
            </Button>
          )}
          {canMockBkash && (
            <Button type="button" variant="secondary" onClick={() => void payBkashMock()} disabled={mockBusy}>
              {mockBusy ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {t("Mock bKash pay & confirm")}
            </Button>
          )}
        </div>
      )}
      {!canPay && !live && isPositive(data.due) && reason && !data.group_deal_open && (
        <p className="text-sm text-muted-foreground">{t(reason)}</p>
      )}
      {data.state === "cod" && isPositive(data.due) && data.options.bkash && (
        <Button variant="outline" size="sm" asChild>
          <Link to={`/orders/${encodeURIComponent(data.order_id)}/checkout`}>{t("Pay with bKash instead")}</Link>
        </Button>
      )}

      {(data.can_confirm_receipt || data.can_request_refund) && (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          {data.can_confirm_receipt && (
            <Button variant="secondary" onClick={confirmReceipt} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
              {t("I received my order")}
            </Button>
          )}
          {data.can_request_refund && (
            <Button variant="outline" onClick={() => setRefundOpen(true)}>
              <Undo2 />
              {t("Request a refund")}
            </Button>
          )}
        </div>
      )}

      <RefundList data={data} />
      <PaymentHistory data={data} />
      <Link to="/payments" className="inline-block text-sm font-medium text-primary hover:underline">
        {t("All my payments")}
      </Link>

      <RefundRequestDialog
        open={refundOpen}
        orderId={data.order_id}
        onClose={() => setRefundOpen(false)}
        onDone={() => {
          setRefundOpen(false);
          toast.success(t("Refund request sent. Biponi will review it."));
          refresh();
        }}
      />
    </Shell>
  );
}

function FarmerPayment({ data, refresh, onOrderChanged }: { data: OrderPayment; refresh: () => void; onOrderChanged?: () => void }) {
  const { t } = useLanguage();
  return (
    <Shell data={data}>
      <dl className="space-y-2 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">{t("Crop price")}</dt>
          <dd className="font-medium">
            <Taka value={data.charges.subtotal} />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">{t("Buyer has paid")}</dt>
          <dd className="font-medium">
            <Taka value={data.paid} />
          </dd>
        </div>
      </dl>
      {data.state === "cod" && <Note>{t("The buyer pays in cash on delivery.")}</Note>}
      {data.delivery_fee_payer === "farmer" && (
        <Note>{t("You requested transport, so the delivery fee is taken from your earnings for this order.")}</Note>
      )}
      {data.cod && data.cod.collector === "farmer" && data.cod.status === "pending" && (
        <CodCollectPanel
          orderId={data.order_id}
          onCollected={() => {
            refresh();
            onOrderChanged?.();
          }}
        />
      )}
      <p className="text-sm text-muted-foreground">
        {t("Your share is added to your wallet when the order is delivered and fully paid.")}{" "}
        <Link to="/wallet" className="font-medium text-primary hover:underline">
          {t("Open wallet")}
        </Link>
      </p>
    </Shell>
  );
}

function RefundList({ data }: { data: OrderPayment }) {
  const { t } = useLanguage();
  if (data.refunds.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Refunds")}</h3>
      <ul className="space-y-2">
        {data.refunds.map((r) => (
          <li key={r.refund_id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Taka value={r.amount} className="font-semibold" />
              <StatusPill info={refundStatusInfo(r.status)} />
            </div>
            <p className="mt-1 text-muted-foreground">{r.reason}</p>
            {r.decision_note && <p className="mt-1 text-xs text-muted-foreground">{r.decision_note}</p>}
            <p className="mt-1 text-xs text-muted-foreground">{t(formatDateTime(r.created_at))}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PaymentHistory({ data }: { data: OrderPayment }) {
  const { t } = useLanguage();
  const past = data.payments.filter((p) => !isSettling(p.status) && p.status !== "cod_pending");
  if (past.length === 0) return null;
  return (
    <details className="group rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{t("Payment history")}</summary>
      <ul className="mt-2 divide-y">
        {past.map((p) => (
          <li key={p.payment_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              {t(PAYMENT_METHOD_LABEL[p.method] ?? p.method)} · <Taka value={p.amount} />
              {p.provider_trx_id && <span className="ml-1 font-mono text-xs text-muted-foreground">{p.provider_trx_id}</span>}
            </span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t(formatDateTime(p.paid_at ?? p.created_at))}</span>
              <StatusPill info={paymentStatusInfo(p.status)} />
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function RefundRequestDialog({
  open,
  orderId,
  onClose,
  onDone,
}: {
  open: boolean;
  orderId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (reason.trim().length < 3) return setError("Give a reason of at least 3 characters.");
    setBusy(true);
    setError(null);
    try {
      await paymentApi.requestRefund(orderId, reason.trim());
      setReason("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Request a refund")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("Tell Biponi what went wrong. An admin reviews every request and decides how much is refunded.")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div>
          <label htmlFor={`${id}-reason`} className="text-sm font-medium">
            {t("What went wrong?")}
          </label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            maxLength={500}
            className={fieldClass}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
          />
        </div>
        <ActionError message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Back")}</AlertDialogCancel>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t("Send request")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}