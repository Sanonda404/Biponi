import { ShoppingBag } from "lucide-react";
import type { RecentOrderItem } from "../../../types/types";

interface RecentOrdersCardProps {
  orders: RecentOrderItem[];
}

export function RecentOrdersCard({ orders }: RecentOrdersCardProps) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShoppingBag className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">Recent Orders</h2>
        </div>
        <span className="text-xs text-muted-foreground">
          {orders.length} {orders.length === 1 ? "order" : "orders"}
        </span>
      </div>

      {orders.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No recent orders yet.
        </p>
      ) : (
        <div className="divide-y">
          {orders.map((order) => (
            <div
              key={order.order_id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">
                    {order.crop_name_bn}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({order.crop_name_en})
                    </span>
                  </p>
                  {order.status && (
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">
                      {order.status}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Buyer: <span className="text-foreground">{order.buyer_name}</span>
                  {order.quantity_kg !== null ? ` · ${order.quantity_kg} kg` : ""}
                  {order.price_per_kg !== null ? ` @ ৳${order.price_per_kg}/kg` : ""}
                </p>
              </div>

              <div className="text-right">
                <p className="text-sm font-semibold">
                  {order.total_amount !== null
                    ? `৳${order.total_amount.toLocaleString("en-BD")}`
                    : "—"}
                </p>
                {order.confirmed_at && (
                  <p className="text-[11px] text-muted-foreground">
                    {new Date(order.confirmed_at).toLocaleDateString()}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}