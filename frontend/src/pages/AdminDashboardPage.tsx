// /admin — the admin workspace's home: platform figures straight from the database (no
// estimates), each one opening the page behind it, and 30-day charts of the real rows.
import type { ReactNode } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  ClipboardCheck,
  Gavel,
  HandCoins,
  Landmark,
  MapPinned,
  Package,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Truck,
  Users,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "../components/language-context";
import { AdminFrame } from "../components/admin/AdminKit";
import { StatTile } from "../components/kit/StatTile";
import { ErrorState, SkeletonCards } from "../components/kit/States";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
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

function Group({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-muted-foreground">{t(title)}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{children}</div>
    </section>
  );
}

export function AdminDashboardPage() {
  const { t, language } = useLanguage();
  const board = useLiveResource("admin-dashboard", (signal) => adminApi.dashboard(signal), { pollMs: 60_000 });

  if (board.state.status === "loading") {
    return (
      <AdminFrame title="Admin dashboard">
        <SkeletonCards count={8} />
      </AdminFrame>
    );
  }
  if (board.state.status === "error") {
    return (
      <AdminFrame title="Admin dashboard">
        <ErrorState message={board.state.error.message} onRetry={board.reload} />
      </AdminFrame>
    );
  }
  const d = board.state.data;
  const n = (v: number) => t(String(v));
  const role = (r: string) => d.users_by_role[r] ?? 0;
  const status = (s: string) => d.orders_by_status[s] ?? 0;

  return (
    <AdminFrame
      title="Admin dashboard"
      description="Every figure is counted from the database when the page loads."
      actions={
        <Button type="button" variant="outline" size="sm" onClick={board.reload}>
          <RefreshCw aria-hidden />
          {t("Refresh")}
        </Button>
      }
    >
      <p className="-mt-3 text-xs text-muted-foreground">
        {t("Updated")} {formatWhen(d.generated_at, language)}
      </p>

      <Group title="Needs attention">
        <StatTile label={t("Listings waiting for review")} value={n(d.listings_pending)} icon={<ClipboardCheck />}
          tone={d.listings_pending ? "warning" : "default"} to="/admin/listings" hint={t("Review")} />
        <StatTile label={t("Drivers waiting for verification")} value={n(d.drivers_pending)} icon={<Truck />}
          tone={d.drivers_pending ? "warning" : "default"} to="/admin/drivers?status=pending" hint={t("Verify")} />
        <StatTile label={t("Open disputes")} value={n(d.disputes_open)} icon={<Gavel />}
          tone={d.disputes_open ? "clay" : "default"} to="/admin/disputes" hint={t("Handle")} />
        <StatTile label={t("Reported reviews")} value={n(d.reviews_reported)} icon={<ShieldCheck />}
          tone={d.reviews_reported ? "warning" : "default"} to="/admin/reviews" hint={t("Moderate")} />
        <StatTile label={t("Withdrawals waiting")} value={n(d.withdrawals_pending)} icon={<Landmark />}
          tone={d.withdrawals_pending ? "warning" : "default"} to="/admin/finance" hint={t("Finance")} />
        <StatTile label={t("Cash to collect")} value={n(d.collections_pending)} icon={<HandCoins />}
          to="/admin/finance" hint={t("Cash on delivery")} />
        <StatTile label={t("Outstanding (baki)")} value={taka(d.outstanding_amount)} icon={<HandCoins />}
          tone={d.overdue_orders ? "clay" : "default"} to="/admin/orders?payment=baki"
          hint={`${n(d.outstanding_orders)} ${t("orders")} · ${n(d.overdue_orders)} ${t("overdue")}`} />
        <StatTile label={t("Districts without an agent")} value={n(d.districts_without_agent)} icon={<MapPinned />}
          to="/admin/agents" hint={`${n(d.agents_active)} ${t("active agents")}`} />
      </Group>

      <Group title="People">
        <StatTile label={t("All accounts")} value={n(d.users_total)} icon={<Users />} to="/admin/users"
          hint={`${n(d.users_verified)} ${t("verified")} · ${n(d.users_unverified)} ${t("not verified")}`} />
        <StatTile label={t("Farmers")} value={n(role("farmer"))} to="/admin/users?role=farmer" hint={t("Open list")} />
        <StatTile label={t("Buyers")} value={n(role("buyer"))} to="/admin/users?role=buyer" hint={t("Open list")} />
        <StatTile label={t("Drivers")} value={n(role("driver"))} to="/admin/drivers"
          hint={`${n(d.drivers_verified)} ${t("verified")}`} />
        <StatTile label={t("Suspended accounts")} value={n(d.users_suspended)} icon={<AlertTriangle />}
          tone={d.users_suspended ? "clay" : "default"} to="/admin/users?status=suspended" hint={t("Open list")} />
        <StatTile label={t("District agents")} value={`${n(d.agents_active)} / ${n(d.agents_total)}`} icon={<BadgeCheck />}
          to="/admin/agents" hint={t("Active / all")} />
      </Group>

      <Group title="Trade and delivery">
        <StatTile label={t("Live listings")} value={n(d.listings_active)} icon={<Package />} to="/admin/listings?tab=active" hint={t("Open list")} />
        <StatTile label={t("Rejected listings")} value={n(d.listings_rejected)} to="/admin/listings?tab=rejected" hint={t("Open list")} />
        <StatTile label={t("All orders")} value={n(d.orders_total)} to="/admin/orders" hint={t("Monitor")} />
        <StatTile label={t("Completed orders")} value={n(status("delivered") + status("completed"))} to="/admin/orders?status=delivered" hint={t("Open list")} />
        <StatTile label={t("Active deliveries")} value={n(d.deliveries_active)} icon={<Truck />} to="/admin/orders?status=in_transit" hint={t("Open list")} />
        <StatTile label={t("Payments received")} value={taka(d.payments_settled_amount)} icon={<Landmark />}
          to="/admin/finance" hint={`${n(d.payments_settled_count)} ${t("payments")}`} />
      </Group>

      <Group title="Fees, transport and agents">
        <StatTile label={t("Confirmation fees waiting")} value={n(d.confirmation_fees_pending_orders ?? 0)} icon={<Receipt />}
          tone={d.confirmation_fees_pending_orders ? "clay" : "default"} to="/admin/orders?status=confirmed"
          hint={taka(d.confirmation_fees_pending_amount ?? "0")} />
        <StatTile label={t("Biponi fees collected")} value={taka(d.platform_fees_collected ?? "0")} icon={<Landmark />}
          to="/admin/finance" hint={t("Confirmation fees received")} />
        <StatTile label={t("Open transport requests")} value={n(d.transport_requests_open ?? 0)} icon={<Truck />}
          to="/admin/orders" hint={t("Waiting for a driver")} />
        <StatTile label={t("Completed deliveries")} value={n(d.deliveries_completed ?? 0)} icon={<Truck />}
          to="/admin/orders?status=delivered" hint={t("Open list")} />
        <StatTile label={t("Driver fees")} value={taka(d.driver_fees_collected ?? "0")} icon={<HandCoins />}
          to="/admin/finance" hint={`${t("Agreed")}: ${taka(d.driver_fees_agreed ?? "0")}`} />
        <StatTile label={t("Agent reviews (30 days)")} value={n(d.agent_reviews_30d ?? 0)} icon={<BadgeCheck />}
          to="/admin/agents" hint={`${n(d.districts_without_agent)} ${t("districts without an agent")}`} />
      </Group>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Last 30 days")}</h2>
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
