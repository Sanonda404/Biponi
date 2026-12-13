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

interface DashboardStatsGridProps {
  summary: DashboardSummary;
}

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

  const cards = [
    {
      label: t("Active Listings"),
      value: summary.active_listings_count.toLocaleString(locale),
      subtext: `${stock} ${t("available")}`,
      icon: Package,
    },
    {
      label: t("Total Sales"),
      value: formatBdt(summary.total_sales_amount_bdt),
      subtext: `${summary.completed_orders_count.toLocaleString(locale)} ${t("completed orders")}`,
      icon: Coins,
    },
    {
      label: t("Active Orders"),
      value: summary.active_orders_count.toLocaleString(locale),
      subtext: `${summary.pending_offers_count.toLocaleString(locale)} ${t("pending offers")}`,
      icon: Truck,
    },
    {
      label: t("Open Negotiations"),
      value: summary.open_negotiations_count.toLocaleString(locale),
      subtext: `${summary.unread_notifications_count.toLocaleString(locale)} ${t("unread alerts")}`,
      icon: MessageSquare,
    },
    {
      label: t("Available Stock"),
      value: stock,
      subtext: t("Across active harvests"),
      icon: Scale,
    },
    {
      label: t("Pending Offers"),
      value: summary.pending_offers_count.toLocaleString(locale),
      subtext: t("Awaiting your response"),
      icon: Inbox,
    },
    {
      label: t("Completed Orders"),
      value: summary.completed_orders_count.toLocaleString(locale),
      subtext: t("Settled transactions"),
      icon: CheckCircle2,
    },
    {
      label: t("Average Rating"),
      value:
        rating !== null && Number.isFinite(rating)
          ? `${rating.toFixed(1)} / 5.0`
          : t("No ratings yet"),
      subtext: t("Buyer feedback score"),
      icon: Star,
    },
  ];

  return (
    <section
      aria-label={t("Dashboard summary")}
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-xl border bg-card p-4 shadow-xs transition-colors hover:border-primary/40"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {card.label}
              </span>
              <Icon className="size-4 shrink-0 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-bold tracking-tight">
              {card.value}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{card.subtext}</p>
          </div>
        );
      })}
    </section>
  );
}