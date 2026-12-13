import { Link } from "react-router-dom";
import { ArrowUpRight, Sprout } from "lucide-react";
import { perUnitText, quantityText } from "../../../lib/farmer-listings";
import type { ActiveListingItem } from "../../../types/types";
import { useLanguage } from "../../language-context";
import { Button } from "../../ui/button";

interface RecentListingsCardProps {
  listings: ActiveListingItem[];
  viewAllTo?: string;
}

export function RecentListingsCard({
  listings,
  viewAllTo = "/listings",
}: RecentListingsCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sprout className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">{t("Recent Listings")}</h2>
          <span className="text-xs text-muted-foreground">
            ({listings.length.toLocaleString(locale)}{" "}
            {listings.length === 1 ? t("Listing") : t("Listings")})
          </span>
        </div>

        <Button variant="ghost" size="sm" asChild>
          <Link to={viewAllTo}>
            {t("View all listings")}
            <ArrowUpRight className="size-4" />
          </Link>
        </Button>
      </div>

      {listings.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t("No active crop listings found.")}
        </p>
      ) : (
        <div className="divide-y">
          {listings.map((item) => {
            const primaryCrop =
              language === "bn" ? item.crop_name_bn : item.crop_name_en;
            const secondaryCrop =
              language === "bn" ? item.crop_name_en : item.crop_name_bn;

            return (
              <div
                key={item.listing_id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">
                      {primaryCrop}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({secondaryCrop})
                      </span>
                    </p>
                    {item.status && (
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium capitalize text-secondary-foreground">
                        {t(item.status)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Available")}:{" "}
                    <strong>{t(quantityText(item.available_qty_kg, item))}</strong>{" "}
                    / {t(quantityText(item.quantity_kg, item))}
                    {item.harvest_date
                      ? ` · ${t("Harvest")}: ${item.harvest_date}`
                      : ""}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-sm font-semibold text-primary">
                    ৳{Number(item.asking_price_per_kg).toLocaleString(locale)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">{t(perUnitText(item))}</span>
                  </p>
                  {item.expires_at && (
                    <p className="text-[11px] text-muted-foreground">
                      {t("Expires")}:{" "}
                      {new Date(item.expires_at).toLocaleDateString(locale)}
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