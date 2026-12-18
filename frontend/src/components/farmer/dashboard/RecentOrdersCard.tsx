import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { statusInfo } from "../../../lib/trade-format";
import { formatLongDate, perUnitText } from "../../../lib/farmer-listings";
import type { RecentOrderItem } from "../../../types/types";
import { useLanguage } from "../../language-context";
import { Button } from "../../ui/button";

interface RecentOrdersCardProps {
  orders: RecentOrderItem[];
  viewAllTo?: string;
}

function formatOrderedAmount(
  qtyRaw: string | number | null | undefined,
  unit: string | null | undefined,
  language: string,
): string | null {
  if (qtyRaw === null || qtyRaw === undefined || qtyRaw === "") return null;
  const qty = Number(qtyRaw);
  if (!Number.isFinite(qty)) return null;
  const isBn = language === "bn";
  const locale = isBn ? "bn-BD" : "en-BD";
  const unitText =
    unit === "piece" ? (isBn ? "পিস" : "pieces") : isBn ? "কেজি" : "kg";
  const formattedQty = qty.toLocaleString(locale, { maximumFractionDigits: 2 });
  return isBn ? `পরিমাণ: ${formattedQty} ${unitText}` : `Ordered: ${formattedQty} ${unitText}`;
}

export function RecentOrdersCard({
  orders,
  viewAllTo = "/orders",
}: RecentOrdersCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  return (
    <section className="rounded-2xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-foreground">
            {t("Recent orders")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("Buyer orders placed on your product posts.")}
          </p>
        </div>

        <Button variant="ghost" size="sm" asChild className="font-semibold">
          <Link to={viewAllTo}>
            {t("See all orders")}
            <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </div>

      {orders.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-muted/20 py-8 text-center text-sm text-muted-foreground">
          {t("No orders yet.")}
        </p>
      ) : (
        <div className="divide-y">
          {orders.map((order) => {
            const primaryCrop = language === "bn" ? order.crop_name_bn : order.crop_name_en;
            const secondaryCrop = language === "bn" ? order.crop_name_en : order.crop_name_bn;
            const amountText = formatOrderedAmount(order.quantity_kg, order.selling_unit, language);
            const confirmedText = formatLongDate(order.confirmed_at, language);

            return (
              <div
                key={order.order_id}
                className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/orders/${encodeURIComponent(order.order_id)}`}
                      className="text-base font-bold text-foreground underline-offset-4 hover:text-primary hover:underline"
                    >
                      {primaryCrop}
                    </Link>
                    {secondaryCrop && secondaryCrop !== primaryCrop && (
                      <span className="text-xs text-muted-foreground">
                        ({secondaryCrop})
                      </span>
                    )}
                    {order.status && (
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
                        {t(statusInfo("order", order.status).label)}
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-foreground/90">
                    {t("Bought by")}: <strong>{order.buyer_name}</strong>
                  </p>

                  <p className="text-xs text-muted-foreground">
                    {[
                      amountText,
                      order.price_per_kg !== null && order.price_per_kg !== undefined
                        ? `${t("Rate")}: ৳${Number(order.price_per_kg).toLocaleString(locale)} ${t(perUnitText(order))}`
                        : null,
                      confirmedText ? `${t("Ordered on")}: ${confirmedText}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>

                <div className="shrink-0 sm:text-right">
                  <p className="text-xs text-muted-foreground">{t("Order total")}</p>
                  <p className="text-base font-bold text-foreground">
                    {order.total_amount !== null && order.total_amount !== undefined
                      ? `৳${Number(order.total_amount).toLocaleString(locale)}`
                      : "—"}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}