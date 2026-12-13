import { Sprout } from "lucide-react";
import type { ActiveListingItem } from "../../../types/types";

interface RecentListingsCardProps {
  listings: ActiveListingItem[];
}

export function RecentListingsCard({ listings }: RecentListingsCardProps) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sprout className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">Recent Listings</h2>
        </div>
        <span className="text-xs text-muted-foreground">
          {listings.length} {listings.length === 1 ? "item" : "items"}
        </span>
      </div>

      {listings.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No active crop listings found.
        </p>
      ) : (
        <div className="divide-y">
          {listings.map((item) => (
            <div
              key={item.listing_id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">
                    {item.crop_name_bn}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({item.crop_name_en})
                    </span>
                  </p>
                  {item.status && (
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
                      {item.status}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Available: <strong>{item.available_qty_kg} kg</strong> /{" "}
                  {item.quantity_kg} kg
                  {item.harvest_date ? ` · Harvest: ${item.harvest_date}` : ""}
                </p>
              </div>

              <div className="text-right">
                <p className="text-sm font-semibold text-primary">
                  ৳{item.asking_price_per_kg.toLocaleString("en-BD")}/kg
                </p>
                {item.expires_at && (
                  <p className="text-[11px] text-muted-foreground">
                    Expires: {new Date(item.expires_at).toLocaleDateString()}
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