import { Link } from "react-router-dom";
import { statusInfo } from "../../../lib/trade-format";
import { ArrowUpRight, ShoppingBag } from "lucide-react";
import { useLanguage } from "../../language-context";
import { Button } from "../../ui/button";
import { perUnitText, quantityText } from "../../../lib/farmer-listings";
import type { RecentOrderItem } from "../../../types/types";

interface RecentOrdersCardProps {
  orders: RecentOrderItem[];
  viewAllTo?: string;
}

export function RecentOrdersCard({
  orders,
  viewAllTo = "/orders",
}: RecentOrdersCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShoppingBag className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">{t("Recent Orders")}</h2>
          <span className="text-xs text-muted-foreground">
            ({orders.length.toLocaleString(locale)}{" "}
            {orders.length === 1 ? t("order") : t("orders")})
          </span>
        </div>

        <Button variant="ghost" size="sm" asChild>
          <Link to={viewAllTo}>
            {t("View all orders")}
            <ArrowUpRight className="size-4" />
          </Link>
        </Button>
      </div>

      {orders.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t("No recent orders yet.")}
        </p>
      ) : (
        <div className="divide-y">
          {orders.map((order) => {
            const primaryCrop =
              language === "bn" ? order.crop_name_bn : order.crop_name_en;
            const secondaryCrop =
              language === "bn" ? order.crop_name_en : order.crop_name_bn;

            return (
              <div
                key={order.order_id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">
                      <Link
                        to={`/orders/${encodeURIComponent(order.order_id)}`}
                        className="underline-offset-4 hover:text-primary hover:underline"
                      >
                        {primaryCrop}
                      </Link>{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({secondaryCrop})
                      </span>
                    </p>
                    {order.status && (
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">
                        {t(statusInfo("order", order.status).label)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Buyer")}:{" "}
                    <span className="text-foreground">{order.buyer_name}</span>
                    {order.quantity_kg !== null
                      ? ` · ${t(quantityText(order.quantity_kg, order))}`
                      : ""}
                    {order.price_per_kg !== null
                      ? ` @ ৳${Number(order.price_per_kg).toLocaleString(locale)} ${t(perUnitText(order))}`
                      : ""}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-sm font-semibold">
                    {order.total_amount !== null
                      ? `৳${order.total_amount.toLocaleString(locale)}`
                      : "—"}
                  </p>
                  {order.confirmed_at && (
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(order.confirmed_at).toLocaleDateString(locale)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}