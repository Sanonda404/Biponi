import {
  CheckCircle2,
  Coins,
  Inbox,
  MessageSquare,
  Package,
  Scale,
  Star,
  Truck,
} from "lucide-react";
import { useLanguage } from "../../language-context";
import { stockParts } from "../../../lib/farmer-listings";
import type { DashboardSummary } from "../../../types/types";
import { StatTile } from "../../kit/StatTile";

interface DashboardStatsGridProps {
  summary: DashboardSummary;
}

/**
 * The farmer's figures: the four that need attention first (each opens its page), then four
 * quieter totals. Phones show two per row so every figure stays readable without zooming.
 */
export function DashboardStatsGrid({ summary }: DashboardStatsGridProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  const formatBdt = (amount: number): string =>
    `৳${Number(amount).toLocaleString(locale, { maximumFractionDigits: 2 })}`;

  // kg and piece stock are shown side by side, never added together.
  const stock = stockParts(summary.total_available_kg, summary.total_available_pieces)
    .map((part) => t(part))
    .join(" · ");
  const rating = summary.avg_rating === null ? null : Number(summary.avg_rating);

  return (
    <section aria-label={t("Dashboard summary")} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile
          label={t("Pending Offers")}
          value={summary.pending_offers_count.toLocaleString(locale)}
          hint={t("Awaiting your response")}
          icon={<Inbox />}
          tone={summary.pending_offers_count > 0 ? "clay" : "default"}
          to="/negotiations"
        />
        <StatTile
          label={t("Active Orders")}
          value={summary.active_orders_count.toLocaleString(locale)}
          hint={`${summary.completed_orders_count.toLocaleString(locale)} ${t("completed orders")}`}
          icon={<Truck />}
          tone="primary"
          to="/orders"
        />
        <StatTile
          label={t("Active Listings")}
          value={summary.active_listings_count.toLocaleString(locale)}
          hint={`${stock} ${t("available")}`}
          icon={<Package />}
          tone="primary"
          to="/listings"
        />
        <StatTile
          label={t("Total Sales")}
          value={formatBdt(summary.total_sales_amount_bdt)}
          hint={t("Settled transactions")}
          icon={<Coins />}
          tone="primary"
        />
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card/60 px-4 py-3.5 text-sm lg:grid-cols-4">
        {[
          { label: t("Open Negotiations"), value: summary.open_negotiations_count.toLocaleString(locale), icon: MessageSquare,
            hint: `${summary.unread_notifications_count.toLocaleString(locale)} ${t("unread alerts")}` },
          { label: t("Available Stock"), value: stock, icon: Scale, hint: t("Across active harvests") },
          { label: t("Completed Orders"), value: summary.completed_orders_count.toLocaleString(locale), icon: CheckCircle2,
            hint: t("Settled transactions") },
          {
            label: t("Average Rating"),
            value: rating !== null && Number.isFinite(rating) ? `${rating.toFixed(1)} / 5.0` : t("No ratings yet"),
            icon: Star,
            hint: t("Buyer feedback score"),
          },
        ].map(({ label, value, icon: Icon, hint }) => (
          <div key={label} className="flex min-w-0 items-start gap-2.5">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <dt className="truncate text-xs text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular">{value}</dd>
              <dd className="sr-only">{hint}</dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}
