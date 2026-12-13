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
import type { DashboardSummary } from "../../../types/types";

interface DashboardStatsGridProps {
  summary: DashboardSummary;
}

function formatBdt(amount: number): string {
  return `৳${amount.toLocaleString("en-BD", {
    maximumFractionDigits: 2,
  })}`;
}

function formatKg(kg: number): string {
  return `${kg.toLocaleString("en-BD", {
    maximumFractionDigits: 2,
  })} kg`;
}

export function DashboardStatsGrid({ summary }: DashboardStatsGridProps) {
  const cards = [
    {
      label: "Active Listings",
      value: summary.active_listings_count.toLocaleString(),
      subtext: `${formatKg(summary.total_available_kg)} available`,
      icon: Package,
    },
    {
      label: "Total Sales",
      value: formatBdt(summary.total_sales_amount_bdt),
      subtext: `${summary.completed_orders_count} completed orders`,
      icon: Coins,
    },
    {
      label: "Active Orders",
      value: summary.active_orders_count.toLocaleString(),
      subtext: `${summary.pending_offers_count} pending offers`,
      icon: Truck,
    },
    {
      label: "Open Negotiations",
      value: summary.open_negotiations_count.toLocaleString(),
      subtext: `${summary.unread_notifications_count} unread alerts`,
      icon: MessageSquare,
    },
    {
      label: "Available Stock",
      value: formatKg(summary.total_available_kg),
      subtext: "Across active harvests",
      icon: Scale,
    },
    {
      label: "Pending Offers",
      value: summary.pending_offers_count.toLocaleString(),
      subtext: "Awaiting your response",
      icon: Inbox,
    },
    {
      label: "Completed Orders",
      value: summary.completed_orders_count.toLocaleString(),
      subtext: "Settled transactions",
      icon: CheckCircle2,
    },
    {
      label: "Average Rating",
      value:
        summary.avg_rating !== null ? `${summary.avg_rating.toFixed(1)} / 5.0` : "No ratings yet",
      subtext: "Buyer feedback score",
      icon: Star,
    },
  ];

  return (
    <section aria-label="Dashboard summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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