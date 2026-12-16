import { TrendingUp } from "lucide-react";
import { useLanguage } from "../../language-context";
import { formatLongDate } from "../../../lib/farmer-listings";
import type { MarketPriceSnapshot } from "../../../types/types";

interface MarketPricesCardProps {
  prices: MarketPriceSnapshot[];
}

export function MarketPricesCard({ prices }: MarketPricesCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  return (
    <section className="rounded-2xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="size-5 text-primary" aria-hidden />
          <h2 className="text-lg font-bold text-foreground">{t("Market prices & future rate")}</h2>
        </div>
        <span className="text-xs font-medium text-muted-foreground">
          {prices.length.toLocaleString(locale)} {prices.length === 1 ? t("crop") : t("crops")}
        </span>
      </div>

      {prices.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-muted/20 py-8 text-center text-sm text-muted-foreground">
          {t("No market price information right now.")}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {prices.map((item) => {
            const primaryCrop = language === "bn" ? item.crop_name_bn : item.crop_name_en;
            const secondaryCrop = language === "bn" ? item.crop_name_en : item.crop_name_bn;
            const districtText =
              item.district_name_en && !/^\d+$/.test(item.district_name_en.trim())
                ? t(item.district_name_en)
                : null;
            const recordedText = formatLongDate(item.recorded_on, language);
            const forecastDateText = formatLongDate(item.forecast_date, language);

            return (
              <div
                key={`${item.crop_id}-${item.district_id}`}
                className="rounded-xl border bg-muted/25 p-4"
              >
                <div>
                  <p className="text-base font-bold text-foreground">
                    {primaryCrop}{" "}
                    {secondaryCrop && secondaryCrop !== primaryCrop && (
                      <span className="text-xs font-normal text-muted-foreground">
                        ({secondaryCrop})
                      </span>
                    )}
                  </p>
                  {districtText && (
                    <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                      {districtText}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex items-baseline justify-between border-t pt-2.5 text-sm">
                  <div>
                    <span className="block text-xs text-muted-foreground">
                      {t("Today's rate")}
                    </span>
                    <strong className="text-base font-bold text-primary">
                      {item.price_per_kg !== null
                        ? `৳${Number(item.price_per_kg).toLocaleString(locale)}/${t("kg")}`
                        : t("Not set")}
                    </strong>
                  </div>

                  <div className="text-right">
                    <span className="block text-xs text-muted-foreground">
                      {t("Expected rate")}
                    </span>
                    <strong className="text-base font-semibold text-foreground">
                      {item.latest_forecast_price !== null
                        ? `৳${Number(item.latest_forecast_price).toLocaleString(locale)}/${t("kg")}`
                        : t("Not set")}
                    </strong>
                  </div>
                </div>

                {(recordedText || forecastDateText) && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {recordedText ? `${t("Updated")}: ${recordedText}` : ""}
                    {recordedText && forecastDateText ? " · " : ""}
                    {forecastDateText ? `${t("For")}: ${forecastDateText}` : ""}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}