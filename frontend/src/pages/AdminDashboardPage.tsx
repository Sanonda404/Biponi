// /admin — the admin workspace's home. It answers, in this order:
//   1. What needs me?      one list of the work waiting, most urgent first (only what waits);
//   2. What is happening?  the marketplace, people and money, each a compact strip of figures;
//   3. How is it going?    30-day charts of the real rows.
// Every figure comes from the database when the page loads (GET /api/admin/dashboard) and opens
// the page behind it.
import { BadgeCheck, RefreshCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "../components/language-context";
import { AdminFrame, AttentionList, MetricStrip, ToneDot } from "../components/admin/AdminKit";
import { ErrorState, SkeletonCards } from "../components/kit/States";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { attentionItems } from "../lib/admin-attention";
import { adminApi, humanize, taka, type DayPoint, type NamedCount, formatWhen } from "../lib/admin-api";

const tooltipStyle = {
  contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "var(--popover-foreground)" },
  cursor: { fill: "var(--muted)", opacity: 0.6 },
};

function shortDay(iso: string, language: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(language === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short" });
}

/** One series per chart (identity is the title), in the app's primary green. */
function DailyChart({ title, points, metric, unit }: { title: string; points: DayPoint[]; metric: "count" | "amount"; unit: string }) {
  const { t, language } = useLanguage();
  const data = points.map((p) => ({ day: shortDay(p.day, language), value: metric === "count" ? p.count : Number(p.amount) }));
  const total = data.reduce((sum, d) => sum + d.value, 0);
  return (
    <figure className="rounded-xl border bg-card p-4">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{t(title)}</span>
        <span className="text-xs text-muted-foreground tabular">
          {t("Last 30 days")}: {metric === "amount" ? taka(total) : t(String(total))}
        </span>
      </figcaption>
      {total === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t("Nothing recorded in the last 30 days.")}</p>
      ) : (
        <div className="mt-3 h-44" role="img" aria-label={`${t(title)}, ${t("Last 30 days")}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -16 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={10} tickLine={false} interval={6} />
              <YAxis stroke="var(--muted-foreground)" fontSize={10} tickLine={false} allowDecimals={false} width={56} />
              <Tooltip
                {...tooltipStyle}
                formatter={(v) => [metric === "amount" ? taka(Number(v)) : String(v), t(unit)]}
              />
              <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">{t("Show as table")}</summary>
        <table className="mt-2 w-full tabular">
          <tbody>
            {points.filter((p) => p.count > 0).map((p) => (
              <tr key={p.day} className="border-t">
                <td className="py-1">{shortDay(p.day, language)}</td>
                <td className="py-1 text-right">{t(String(p.count))}</td>
                {metric === "amount" && <td className="py-1 text-right">{taka(p.amount)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Labelled horizontal bars: every bar is named on its axis, so one colour is enough. */
function SplitChart({ title, rows, empty }: { title: string; rows: NamedCount[]; empty: string }) {
  const { t } = useLanguage();
  const data = rows.map((r) => ({ name: t(humanize(r.name === "cod" ? "cash on delivery" : r.name === "bkash" ? "bKash" : r.name)), value: r.count }));
  return (
    <figure className="rounded-xl border bg-card p-4">
      <figcaption className="text-sm font-semibold">{t(title)}</figcaption>
      {data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t(empty)}</p>
      ) : (
        <div className="mt-3" style={{ height: Math.max(80, data.length * 36 + 20) }} role="img" aria-label={t(title)}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap={6}>
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis type="category" dataKey="name" width={120} stroke="var(--muted-foreground)" fontSize={11} tickLine={false} />
              <Tooltip {...tooltipStyle} formatter={(v) => [String(v), t("Count")]} />
              <Bar dataKey="value" fill="var(--primary)" radius={[0, 4, 4, 0]} isAnimationActive={false}
                label={{ position: "right", fontSize: 11, fill: "var(--foreground)" }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}

export function AdminDashboardPage() {
  const { t, language } = useLanguage();
  const board = useLiveResource("admin-dashboard", (signal) => adminApi.dashboard(signal), { pollMs: 60_000 });

  if (board.state.status === "loading") {
    return (
      <AdminFrame title="Dashboard">
        <SkeletonCards count={6} />
      </AdminFrame>
    );
  }
  if (board.state.status === "error") {
    return (
      <AdminFrame title="Dashboard">
        <ErrorState message={board.state.error.message} onRetry={board.reload} />
      </AdminFrame>
    );
  }
  const d = board.state.data;
  const n = (v: number) => t(String(v));
  const role = (r: string) => d.users_by_role[r] ?? 0;
  const status = (s: string) => d.orders_by_status[s] ?? 0;
  const attention = (count: number) => (count > 0 ? "attention" : "default") as "attention" | "default";

  return (
    <AdminFrame
      title="Dashboard"
      description="What is happening in Biponi, and what needs you."
      actions={
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {t("Updated")} {formatWhen(d.generated_at, language)}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={board.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        </div>
      }
    >
      <section className="space-y-3" aria-labelledby="needs-attention">
        <h2 id="needs-attention" className="flex items-center gap-2 font-display text-lg font-semibold"><ToneDot tone="red" />{t("Needs your attention")}</h2>
        <AttentionList
          items={attentionItems(d)}
          emptyTitle="All clear"
          emptyText="Nothing is waiting for an admin right now."
        />
      </section>

      <MetricStrip
        tone="amber"
        title="Marketplace"
        metrics={[
          { label: "Live listings", value: n(d.listings_active), to: "/admin/listings?tab=active",
            hint: `${n(d.listings_rejected)} ${t("rejected")}` },
          { label: "All orders", value: n(d.orders_total), to: "/admin/orders" },
          { label: "Completed sales", value: n(status("delivered") + status("completed")), to: "/admin/orders?status=delivered" },
          { label: "Active deliveries", value: n(d.deliveries_active), to: "/admin/orders?status=in_transit",
            hint: `${n(d.deliveries_completed ?? 0)} ${t("delivered in all")}` },
          { label: "Waiting for a driver", value: n(d.transport_requests_open ?? 0), to: "/admin/orders?status=confirmed",
            hint: t("Open transport requests") },
        ]}
      />

      <MetricStrip
        tone="blue"
        title="People"
        metrics={[
          { label: "All accounts", value: n(d.users_total), to: "/admin/users",
            hint: `${n(d.users_verified)} ${t("verified")}` },
          { label: "Farmers", value: n(role("farmer")), to: "/admin/users?role=farmer" },
          { label: "Buyers", value: n(role("buyer")), to: "/admin/users?role=buyer" },
          { label: "Drivers", value: n(role("driver")), to: "/admin/drivers", hint: `${n(d.drivers_verified)} ${t("verified")}` },
          { label: "District agents", value: `${n(d.agents_active)} / ${n(d.agents_total)}`, to: "/admin/agents",
            hint: t("Active / all") },
          { label: "Suspended", value: n(d.users_suspended), to: "/admin/users?status=suspended",
            tone: attention(d.users_suspended) },
        ]}
      />

      <MetricStrip
        tone="teal"
        title="Money"
        metrics={[
          { label: "Payments received", value: taka(d.payments_settled_amount), to: "/admin/finance?tab=payments",
            hint: `${n(d.payments_settled_count)} ${t("payments")}` },
          { label: "Outstanding (baki)", value: taka(d.outstanding_amount), to: "/admin/baki",
            hint: `${n(d.outstanding_orders)} ${t("orders")} · ${n(d.overdue_orders)} ${t("overdue")}`,
            tone: attention(d.overdue_orders) },
          { label: "Confirmation fees due", value: taka(d.confirmation_fees_pending_amount ?? "0"), to: "/admin/finance?tab=payments",
            hint: `${n(d.confirmation_fees_pending_orders ?? 0)} ${t("orders")}` },
          { label: "Cash to collect", value: n(d.collections_pending), to: "/admin/finance?tab=cod",
            hint: t("Cash on delivery") },
          { label: "Biponi fees collected", value: taka(d.platform_fees_collected ?? "0"), to: "/admin/finance",
            hint: `${t("Driver fees")}: ${taka(d.driver_fees_collected ?? "0")}` },
        ]}
      />

      <section className="space-y-3" aria-labelledby="trends">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="trends" className="flex items-center gap-2 font-display text-lg font-semibold"><ToneDot tone="purple" />{t("Last 30 days")}</h2>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <BadgeCheck className="size-3.5" aria-hidden />
            {n(d.agent_reviews_30d ?? 0)} {t("listings reviewed by agents")}
          </span>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <DailyChart title="New accounts" points={d.registrations} metric="count" unit="Accounts" />
          <DailyChart title="Orders confirmed" points={d.orders_daily} metric="count" unit="Orders" />
          <DailyChart title="Payments received" points={d.payments_daily} metric="amount" unit="Amount" />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <SplitChart title="Payment methods (all time)" rows={d.payment_methods} empty="No payment received yet." />
          <SplitChart title="Listing decisions" rows={d.listing_decisions} empty="No listing decided in the last 30 days." />
          <SplitChart title="Deliveries by state" rows={d.delivery_outcomes} empty="No delivery in the last 30 days." />
        </div>
      </section>
    </AdminFrame>
  );
}
