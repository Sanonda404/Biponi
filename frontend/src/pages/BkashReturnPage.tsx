// /payments/bkash/return — bKash sends the buyer back here with ?paymentID=...&status=...
// The status on the URL is never trusted: the page only tells the server which payment to
// look at, and the server asks bKash itself before anything is marked paid.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { Fact, Taka } from "../components/payments/PaymentBits";
import { Button } from "../components/ui/button";
import { paymentApi } from "../lib/payment-api";
import { formatDateTime, isSettling, readBkashReturn } from "../lib/payment-format";
import type { Payment } from "../lib/payment-types";

type View =
  | { kind: "checking" }
  | { kind: "done"; payment: Payment }
  | { kind: "error"; message: string };

const POLL_MS = 3_000;
const POLL_LIMIT = 20; // about a minute; after that the order page keeps checking

export function BkashReturnPage() {
  const { search } = useLocation();
  const [view, setView] = useState<View>({ kind: "checking" });
  // React may run effects twice in development: the callback is sent once and shared.
  const request = useRef<Promise<Payment> | null>(null);

  useEffect(() => {
    const params = readBkashReturn(search);
    if (!params) {
      setView({ kind: "error", message: "This payment link is incomplete. Open your order to see its payment status." });
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (payment: Payment, round: number) => {
      if (cancelled) return;
      setView({ kind: "done", payment });
      if (!isSettling(payment.status) || round >= POLL_LIMIT) return;
      timer = setTimeout(() => {
        paymentApi.payment(payment.payment_id).then(
          (next) => poll(next, round + 1),
          () => poll(payment, round + 1),
        );
      }, POLL_MS);
    };
    request.current ??= paymentApi.bkashCallback(params.paymentId, params.status);
    request.current.then(
      (payment) => poll(payment, 0),
      (err: unknown) => {
        if (!cancelled)
          setView({ kind: "error", message: err instanceof Error ? err.message : "Could not check this payment." });
      },
    );
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [search]);

  return (
    <TradePageFrame title="bKash payment">
      <div className="mx-auto max-w-lg">
        <Result view={view} />
      </div>
    </TradePageFrame>
  );
}

function Result({ view }: { view: View }) {
  const { t } = useLanguage();
  if (view.kind === "checking") {
    return (
      <Card icon={<Loader2 className="animate-spin text-primary" />} title="Checking your payment with bKash…">
        <p>{t("Please keep this page open. It takes a few seconds.")}</p>
      </Card>
    );
  }
  if (view.kind === "error") {
    return (
      <Card icon={<XCircle className="text-destructive" />} title="We could not check this payment">
        <p>{t(view.message)}</p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/orders">{t("My orders")}</Link>
        </Button>
      </Card>
    );
  }
  const p = view.payment;
  const orderLink = `/orders/${encodeURIComponent(p.order_id)}`;
  if (p.status === "paid") {
    return (
      <Card icon={<CheckCircle2 className="text-primary" />} title="Payment successful">
        <p>{t("bKash confirmed your payment. The farmer has been told.")}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-muted/60 p-3 text-left">
          <Fact label="Amount">
            <Taka value={p.amount} />
          </Fact>
          <Fact label="bKash transaction ID">
            <span className="font-mono">{p.provider_trx_id}</span>
          </Fact>
          {p.payer_account && <Fact label="Paid from">{p.payer_account}</Fact>}
          {p.paid_at && <Fact label="Paid on">{t(formatDateTime(p.paid_at))}</Fact>}
        </dl>
        <Button asChild className="mt-4">
          <Link to={orderLink}>{t("Back to order")}</Link>
        </Button>
      </Card>
    );
  }
  if (isSettling(p.status)) {
    return (
      <Card icon={<Clock className="text-warning-foreground" />} title="Still confirming with bKash">
        <p>{t("We have not heard back from bKash yet. Do not pay again: your order page will update as soon as bKash confirms.")}</p>
        <Button asChild variant="outline" className="mt-4">
          <Link to={orderLink}>{t("Back to order")}</Link>
        </Button>
      </Card>
    );
  }
  const title = p.status === "cancelled" ? "Payment cancelled" : p.status === "expired" ? "Payment expired" : "Payment failed";
  return (
    <Card icon={<XCircle className="text-destructive" />} title={title}>
      <p>{t(p.failure_reason ?? "No money was taken. You can try again.")}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button asChild>
          <Link to={`${orderLink}/checkout`}>{t("Try again")}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to={orderLink}>{t("Back to order")}</Link>
        </Button>
      </div>
    </Card>
  );
}

function Card({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <section role="status" aria-live="polite" className="flex flex-col items-center rounded-xl border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
      <span className="mb-3 [&_svg]:size-12">{icon}</span>
      <h2 className="mb-1 font-display text-xl font-semibold text-foreground">{t(title)}</h2>
      {children}
    </section>
  );
}
