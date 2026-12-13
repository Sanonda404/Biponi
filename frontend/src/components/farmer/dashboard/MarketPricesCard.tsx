import { TrendingUp } from "lucide-react";
import type { MarketPriceSnapshot } from "../../../types/types";

interface MarketPricesCardProps {
  prices: MarketPriceSnapshot[];
}

export function MarketPricesCard({ prices }: MarketPricesCardProps) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">Market Price & AI Forecast</h2>
        </div>
        <span className="text-xs text-muted-foreground">
          {prices.length} {prices.length === 1 ? "crop" : "crops"}
        </span>
      </div>

      {prices.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No market price snapshots available.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {prices.map((item) => (
            <div
              key={`${item.crop_id}-${item.district_id}`}
              className="rounded-lg border bg-muted/30 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">
                    {item.crop_name_bn}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({item.crop_name_en})
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.district_name_en} (District #{item.district_id})
                  </p>
                </div>
              </div>

              <div className="mt-3 flex items-baseline justify-between border-t pt-2.5 text-sm">
                <div>
                  <span className="block text-[11px] text-muted-foreground">
                    Current Price
                  </span>
                  <strong className="text-primary">
                    {item.price_per_kg !== null
                      ? `৳${item.price_per_kg.toLocaleString("en-BD")}/kg`
                      : "N/A"}
                  </strong>
                </div>

                <div className="text-right">
                  <span className="block text-[11px] text-muted-foreground">
                    Forecast
                  </span>
                  <strong className="font-medium">
                    {item.latest_forecast_price !== null
                      ? `৳${item.latest_forecast_price.toLocaleString("en-BD")}/kg`
                      : "N/A"}
                  </strong>
                </div>
              </div>

              {(item.recorded_on || item.forecast_date) && (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {item.recorded_on ? `Recorded: ${item.recorded_on}` : ""}
                  {item.recorded_on && item.forecast_date ? " · " : ""}
                  {item.forecast_date ? `Forecast date: ${item.forecast_date}` : ""}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}