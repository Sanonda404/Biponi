// /baki (buyers and farmers) and /admin/baki — outstanding balances (বাকি) under the payment terms
// agreed on each order. Every amount is the server's. Buyers pay through the normal checkout;
// farmers and admins can send the buyer one reminder per order a day. No interest or penalty.
import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../hooks/use-auth";
import { BellRing, CalendarClock, HandCoins, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { AdminFrame } from "../components/admin/AdminKit";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { StatusPill, Taka } from "../components/payments/PaymentBits";
import { Button } from "../components/ui/button";
import { useApiResource } from "../hooks/use-api-resource";
import { ApiError } from "../lib/api";
import { formatDate } from "../lib/marketplace-query";
import { paymentApi } from "../lib/payment-api";
import { formatDateTime } from "../lib/payment-format";
import { stateInfo, termsLabel } from "../lib/payment-terms";
import type { BakiRow, BakiSummary } from "../lib/payment-types";
import { cn } from "../lib/utils";

const INTRO: Record<BakiSummary["role"], string> = {
  buyer: "What you still owe on your orders, and by when.",
  farmer: "What buyers still owe you for your crops, and by when.",
  admin: "Every order that still owes money under its payment terms, overdue first.",
};

export function BakiPage() {
  const { state } = useAuth();
  // Farmers see their baki in My Wallet (one place for all their money); buyers keep this page.
  if (state.status === "authenticated" && state.user.role === "farmer") return <Navigate to="/wallet?tab=baki" replace />;
  return (
    <TradePageFrame title="Outstanding amount" description="Advance payments, part payments and baki on your orders.">
      <BakiContent load={(signal) => paymentApi.baki(signal)} cacheKey="baki-mine" />
    </TradePageFrame>
  );
}

export function AdminBakiPage() {
  return (
    <AdminFrame title="Baki" description="Outstanding and overdue balances across all orders. Reminders only; nothing is charged.">
      <BakiContent load={(signal) => paymentApi.adminBaki(signal)} cacheKey="baki-admin" />
    </AdminFrame>
  );
}

/** The signed-in buyer's or farmer's own outstanding amounts (the farmer's My Wallet tab). */
export function MyBakiContent() {
  return <BakiContent load={(signal) => paymentApi.baki(signal)} cacheKey="baki-mine" />;
}

function BakiContent({ load, cacheKey }: { load: (signal: AbortSignal) => Promise<BakiSummary>; cacheKey: string }) {
  const { t } = useLanguage();
  const resource = useApiResource(cacheKey, load);
  const [overrides, setOverrides] = useState<Record<string, BakiRow>>({});

  if (resource.state.status === "loading") return <SkeletonRows rows={4} />;
  if (resource.state.status === "error") {
    const err = resource.state.error;
    return err instanceof ApiError && err.status === 503 ? (
      <EmptyState icon={<HandCoins />} title="Payments are not switched on yet" />
    ) : (
      <ErrorState message={err.message || "Could not load outstanding amounts."} onRetry={resource.reload} />
    );
  }
  const data = resource.state.data;
  const rows = data.items.map((r) => overrides[r.order_id] ?? r);

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{t(INTRO[data.role])}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label={data.role === "farmer" ? "To receive (baki)" : "Outstanding amount"} value={data.total_outstanding} />
        <Tile label="Overdue" value={data.total_overdue} tone={data.overdue_count > 0 ? "danger" : undefined} />
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t("Orders")}</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular">{t(String(rows.length))}</p>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={<HandCoins />} title="Nothing outstanding" body="Orders that still owe money will show here." />
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <BakiCard
              key={row.order_id}
              row={row}
              role={data.role}
              onReminded={(next) => setOverrides((current) => ({ ...current, [next.order_id]: next }))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "danger" }) {
  const { t } = useLanguage();
  return (
    <div className={cn("rounded-xl border bg-card p-4", tone === "danger" && "border-destructive/40")}>
      <p className="text-xs text-muted-foreground">{t(label)}</p>
      <Taka value={value} className={cn("mt-1 block font-display text-2xl font-semibold", tone === "danger" && "text-destructive")} />
    </div>
  );
}

export function BakiCard({ row, role, onReminded }: { row: BakiRow; role: BakiSummary["role"]; onReminded: (row: BakiRow) => void }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const who = role === "buyer" ? row.farmer_name : role === "farmer" ? row.buyer_name : `${row.buyer_name ?? "—"} → ${row.farmer_name ?? "—"}`;
  const payable = Number(row.due_now) > 0;

  async function remind() {
    setBusy(true);
    try {
      onReminded(await paymentApi.remindBaki(row.order_id));
      toast.success(t("Reminder sent to the buyer."));
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={cn("rounded-xl border bg-card p-4", row.overdue && "border-destructive/40")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={role === "admin" ? `/admin/orders?q=${encodeURIComponent(row.order_id)}` : `/orders/${encodeURIComponent(row.order_id)}`} className="font-semibold hover:underline">
            {row.crop_name ? t(row.crop_name) : t("Order")}
          </Link>
          {who && <span className="text-sm text-muted-foreground"> · {who}</span>}
          <p className="mt-0.5 text-xs text-muted-foreground">{t(termsLabel(row.payment_terms))}</p>
        </div>
        <StatusPill info={stateInfo(row.state)} />
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label="Total">
          <Taka value={row.total} />
        </Fact>
        <Fact label="Paid">
          <Taka value={row.paid} />
        </Fact>
        <Fact label={role === "farmer" ? "To receive for the crop" : "Outstanding amount"}>
          <Taka value={role === "farmer" ? row.product_outstanding : row.outstanding} className="font-semibold text-primary" />
        </Fact>
        <Fact label="Payment due date">
          {row.balance_due_date ? (
            <span className={cn("inline-flex items-center gap-1", row.overdue && "font-semibold text-destructive")}>
              <CalendarClock className="size-3.5" aria-hidden />
              {t(formatDate(row.balance_due_date))}
            </span>
          ) : (
            t(payable ? "Now" : "On delivery")
          )}
        </Fact>
      </dl>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          {payable ? (
            <>
              {t("Due now")}: <Taka value={row.due_now} />
            </>
          ) : (
            <>
              {t("Payable after delivery")}: <Taka value={row.due_later} />
            </>
          )}
          {row.last_reminded_at && (
            <>
              {" · "}
              {t("Last reminder")}: {t(formatDateTime(row.last_reminded_at))}
            </>
          )}
        </p>
        {role === "buyer" ? (
          <Button asChild size="sm" variant={payable ? "default" : "outline"}>
            <Link to={`/orders/${encodeURIComponent(row.order_id)}/checkout`}>{t(payable ? "Pay outstanding" : "Pay early")}</Link>
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={remind} disabled={busy || !row.can_remind}>
            {busy ? <Loader2 className="animate-spin" /> : <BellRing />}
            {t("Send reminder")}
          </Button>
        )}
      </div>
    </li>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t(label)}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
