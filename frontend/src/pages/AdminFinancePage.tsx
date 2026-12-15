// /admin/finance — Biponi's money in one place for admins: balances from the ledger, payments,
// refunds, withdrawals to send by hand, bKash numbers to verify, cash on delivery to reconcile,
// fees and commissions, and the audit log. The page is behind AdminAccess and every request
// is authorised again by the backend.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownToLine,
  Banknote,
  CheckCircle2,
  Hourglass,
  Landmark,
  Loader2,
  PiggyBank,
  RefreshCw,
  Scale,
  TrendingUp,
  Vault,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { PageHeader } from "../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { StatTile } from "../components/kit/StatTile";
import { TabPanel, UnderlineTabs } from "../components/kit/UnderlineTabs";
import { Panel, Taka } from "../components/payments/PaymentBits";
import {
  AccountsSection,
  AuditSection,
  CodSection,
  PaymentsSection,
  PayoutsSection,
  RefundsSection,
} from "../components/finance/FinanceSections";
import { FinanceSettingsPanel } from "../components/finance/FinanceSettingsPanel";
import { Button } from "../components/ui/button";
import { useLiveResource, type LiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { financeAdminApi } from "../lib/payment-api";
import type { FinanceOverview } from "../lib/payment-types";
import { cn } from "../lib/utils";

type Tab = "overview" | "payments" | "refunds" | "payouts" | "accounts" | "cod" | "settings" | "audit";
const TABS: readonly Tab[] = ["overview", "payments", "refunds", "payouts", "accounts", "cod", "settings", "audit"];

export function AdminFinancePage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "overview";
  const overview = useLiveResource("finance-overview", (signal) => financeAdminApi.overview(signal), { pollMs: 30_000 });
  const counts = overview.state.status === "success" ? overview.state.data.counts : {};
  const go = (next: Tab) => setParams({ tab: next }, { replace: true });
  const badge = (n: number | undefined) =>
    n ? (
      <span className="rounded-full bg-warning/30 px-1.5 text-[11px] font-semibold tabular text-warning-foreground">{t(String(n))}</span>
    ) : undefined;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("Admin")}
        title={t("Finance")}
        description={t("Payments, refunds, withdrawals, cash on delivery and fees. Every figure comes from the ledger.")}
      />
      <div>
        <UnderlineTabs
          label={t("Finance sections")}
          idPrefix="finance"
          value={tab}
          onChange={go}
          items={[
            { value: "overview", label: t("Overview") },
            { value: "payments", label: t("Payments"), badge: badge(counts.payments_unfinished) },
            { value: "refunds", label: t("Refunds"), badge: badge(counts.refunds_waiting) },
            { value: "payouts", label: t("Withdrawals"), badge: badge(counts.payouts_waiting) },
            { value: "accounts", label: t("bKash numbers"), badge: badge(counts.accounts_to_verify) },
            { value: "cod", label: t("Cash on delivery"), badge: badge((counts.cod_to_reconcile ?? 0) + (counts.cod_locked ?? 0)) },
            { value: "settings", label: t("Fees") },
            { value: "audit", label: t("Audit log") },
          ]}
        />
        <TabPanel idPrefix="finance" value={tab} className="pt-5">
          {tab === "overview" && <OverviewTab resource={overview} go={go} />}
          {tab === "payments" && <PaymentsSection />}
          {tab === "refunds" && <RefundsSection />}
          {tab === "payouts" && <PayoutsSection />}
          {tab === "accounts" && <AccountsSection />}
          {tab === "cod" && <CodSection />}
          {tab === "settings" && <FinanceSettingsPanel />}
          {tab === "audit" && <AuditSection />}
        </TabPanel>
      </div>
    </div>
  );
}

function OverviewTab({ resource, go }: { resource: LiveResource<FinanceOverview>; go: (tab: Tab) => void }) {
  const { t, language } = useLanguage();
  if (resource.state.status === "loading") return <SkeletonRows rows={3} />;
  if (resource.state.status === "error") {
    const err = resource.state.error;
    return err instanceof ApiError && err.status === 503 ? (
      <EmptyState title="Payments are not switched on yet" body="Migration 009 has not been applied to this database." />
    ) : (
      <ErrorState message={err.message || "Could not load the finance overview."} onRetry={resource.reload} />
    );
  }
  const o = resource.state.data;
  const c = o.counts;
  const todo: { tab: Tab; n: number; label: string }[] = [
    { tab: "refunds", n: c.refunds_waiting ?? 0, label: "Refunds waiting" },
    { tab: "payouts", n: c.payouts_waiting ?? 0, label: "Withdrawals to send" },
    { tab: "accounts", n: c.accounts_to_verify ?? 0, label: "bKash numbers to verify" },
    { tab: "cod", n: c.cod_to_reconcile ?? 0, label: "Cash to reconcile" },
    { tab: "cod", n: c.cod_locked ?? 0, label: "Locked collections" },
    { tab: "payments", n: c.payments_unfinished ?? 0, label: "Unfinished bKash payments" },
    { tab: "payments", n: c.payments_failed_24h ?? 0, label: "Failed payments (24 h)" },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <LedgerStatus overview={o} />
        <BkashStatus overview={o} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label={t("Paid today")} value={<Taka value={o.paid_today} />} hint={t(language === "bn" ? `${o.payments_today}টি পেমেন্ট` : `${o.payments_today} payments`)} icon={<TrendingUp />} tone="primary" />
        <StatTile label={t("Biponi revenue")} value={<Taka value={o.revenue} />} icon={<PiggyBank />} tone="primary" />
        <StatTile label={t("Money held by Biponi")} value={<Taka value={o.platform_cash} />} icon={<Vault />} hint={t("Received, not yet paid out")} />
        <StatTile label={t("Waiting for delivery")} value={<Taka value={o.escrow} />} icon={<Hourglass />} hint={t("Paid orders not delivered yet")} />
        <StatTile label={t("Wallets (available)")} value={<Taka value={o.wallets_available} />} icon={<Landmark />} />
        <StatTile label={t("Wallets (pending)")} value={<Taka value={o.wallets_pending} />} icon={<Hourglass />} />
        <StatTile label={t("Withdrawals on hold")} value={<Taka value={o.payouts_on_hold} />} icon={<ArrowDownToLine />} />
        <StatTile label={t("Cash with collectors")} value={<Taka value={o.cash_with_collectors} />} icon={<Banknote />} tone="warning" />
      </div>

      <Panel title={t("To do")}>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {todo.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                onClick={() => go(item.tab)}
                className={cn(
                  "flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  item.n > 0 && "border-warning/60 bg-warning/5",
                )}
              >
                <span>{t(item.label)}</span>
                <span className={cn("font-display text-lg font-semibold tabular", item.n === 0 && "text-muted-foreground")}>{t(String(item.n))}</span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <ReconcileButton onDone={resource.refresh} />
    </div>
  );
}

function LedgerStatus({ overview }: { overview: FinanceOverview }) {
  const { t, language } = useLanguage();
  const ok = overview.ledger.balanced;
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border p-4", ok ? "border-primary/30 bg-primary/5" : "border-destructive/40 bg-destructive/5")}>
      {ok ? <Scale className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden /> : <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />}
      <div className="text-sm">
        <p className="font-semibold">{t(ok ? "Ledger balanced" : "Ledger out of balance")}</p>
        <p className="text-muted-foreground">
          {ok
            ? t("Every journal's debits equal its credits.")
            : t(
                language === "bn"
                  ? `${overview.ledger.unbalanced_journals}টি জার্নাল মিলছে না। পেআউট বন্ধ রাখুন এবং অডিট লগ দেখুন।`
                  : `${overview.ledger.unbalanced_journals} journals do not balance. Stop payouts and check the audit log.`,
              )}
        </p>
      </div>
    </div>
  );
}

function BkashStatus({ overview }: { overview: FinanceOverview }) {
  const { t } = useLanguage();
  const ok = overview.bkash_configured;
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border p-4", ok ? "border-primary/30 bg-primary/5" : "border-warning/50 bg-warning/5")}>
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden /> : <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning-foreground" aria-hidden />}
      <div className="text-sm">
        <p className="font-semibold">{t(ok ? "bKash connected" : "bKash not available")}</p>
        <p className="text-muted-foreground">
          {ok ? t("Buyers can pay with bKash.") : t(overview.bkash_unavailable_reason ?? "bKash is not configured on the server.")}
        </p>
      </div>
    </div>
  );
}

function ReconcileButton({ onDone }: { onDone: () => void }) {
  const { t, language } = useLanguage();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const r = await financeAdminApi.reconcilePayments();
      toast.success(
        t(
          language === "bn"
            ? `${r.checked}টি পেমেন্ট দেখা হয়েছে: ${r.paid}টি পরিশোধিত, ${r.failed}টি ব্যর্থ, ${r.expired}টি মেয়াদোত্তীর্ণ, ${r.still_pending}টি এখনও অপেক্ষমাণ।`
            : `Checked ${r.checked} payments: ${r.paid} paid, ${r.failed} failed, ${r.expired} expired, ${r.still_pending} still waiting.`,
        ),
      );
      onDone();
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        {t("Check unfinished bKash payments")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("Asks bKash about payments that never came back, and expires old ones.")}</p>
    </div>
  );
}
