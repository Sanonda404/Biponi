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
 * Plain-language summary of offers, orders, active posts, and earnings.
 */
export function DashboardStatsGrid({ summary }: DashboardStatsGridProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  const formatBdt = (amount: number): string =>
    `৳${Number(amount).toLocaleString(locale, { maximumFractionDigits: 2 })}`;

  const stock = stockParts(summary.total_available_kg, summary.total_available_pieces)
    .map((part) => t(part))
    .join(" · ");
  const rating = summary.avg_rating === null ? null : Number(summary.avg_rating);

  return (
    <section aria-label={t("Your farm summary")} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile
          label={t("Waiting for reply")}
          value={summary.pending_offers_count.toLocaleString(locale)}
          hint={t("Buyer offers needing your answer")}
          icon={<Inbox />}
          tone={summary.pending_offers_count > 0 ? "clay" : "default"}
          to="/negotiations"
        />
        <StatTile
          label={t("Running orders")}
          value={summary.active_orders_count.toLocaleString(locale)}
          hint={`${summary.completed_orders_count.toLocaleString(locale)} ${t("finished orders")}`}
          icon={<Truck />}
          tone="primary"
          to="/orders"
        />
        <StatTile
          label={t("Live crop posts")}
          value={summary.active_listings_count.toLocaleString(locale)}
          hint={`${stock} ${t("ready to sell")}`}
          icon={<Package />}
          tone="primary"
          to="/listings"
        />
        <StatTile
          label={t("Money earned")}
          value={formatBdt(summary.total_sales_amount_bdt)}
          hint={t("From completed sales")}
          icon={<Coins />}
          tone="primary"
        />
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 text-sm shadow-xs lg:grid-cols-4">
        {[
          {
            label: t("Open buyer chats"),
            value: summary.open_negotiations_count.toLocaleString(locale),
            icon: MessageSquare,
            hint: `${summary.unread_notifications_count.toLocaleString(locale)} ${t("new alerts")}`,
          },
          {
            label: t("Crop left to sell"),
            value: stock || t("None"),
            icon: Scale,
            hint: t("Across your active posts"),
          },
          {
            label: t("Finished orders"),
            value: summary.completed_orders_count.toLocaleString(locale),
            icon: CheckCircle2,
            hint: t("Completed sales"),
          },
          {
            label: t("Buyer rating"),
            value:
              rating !== null && Number.isFinite(rating)
                ? `${rating.toFixed(1)} / 5.0`
                : t("No ratings yet"),
            icon: Star,
            hint: t("Score from buyers"),
          },
        ].map(({ label, value, icon: Icon, hint }) => (
          <div key={label} className="flex min-w-0 items-start gap-2.5">
            <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <dt className="truncate text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="text-base font-bold text-foreground tabular">{value}</dd>
              <dd className="sr-only">{hint}</dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}