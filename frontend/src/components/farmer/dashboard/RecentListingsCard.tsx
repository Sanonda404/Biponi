import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import {
  formatLongDate,
  getFriendlyListingStatus,
  perUnitText,
} from "../../../lib/farmer-listings";
import type { ActiveListingItem } from "../../../types/types";
import { useLanguage } from "../../language-context";
import { Button } from "../../ui/button";
import { ListingPhoto } from "../../buyer/ListingPhoto";
import { reviewCover } from "../../../lib/listing-review-format";

interface RecentListingsCardProps {
  listings: ActiveListingItem[];
  viewAllTo?: string;
}

function unitLabel(unit: string | null | undefined, isBn: boolean): string {
  if (unit === "piece") {
    return isBn ? "পিস" : "pieces";
  }
  return isBn ? "কেজি" : "kg";
}

function formatRemainingStock(
  availableRaw: string | number | null | undefined,
  totalRaw: string | number | null | undefined,
  unit: string | null | undefined,
  language: string,
): string {
  const isBn = language === "bn";
  const locale = isBn ? "bn-BD" : "en-BD";
  const label = unitLabel(unit, isBn);

  const availNum = Number(availableRaw);
  const totalNum = Number(totalRaw);

  if (!Number.isFinite(availNum)) {
    return isBn ? "বিক্রির পরিমাণ দেখা যাচ্ছে না" : "Remaining amount not set";
  }

  if (availNum <= 0) {
    return isBn ? "সব বিক্রি হয়ে গেছে" : "All sold out";
  }

  const availText = `${availNum.toLocaleString(locale, { maximumFractionDigits: 2 })} ${label}`;

  if (Number.isFinite(totalNum) && totalNum > 0) {
    const totalText = `${totalNum.toLocaleString(locale, { maximumFractionDigits: 2 })} ${label}`;
    return isBn
      ? `মোট ${totalText}-এর মধ্যে ${availText} এখনো বিক্রি বাকি`
      : `${availText} still left to sell out of ${totalText}`;
  }

  return isBn
    ? `${availText} এখনো বিক্রি বাকি`
    : `${availText} still left to sell`;
}

export function RecentListingsCard({
  listings,
  viewAllTo = "/listings",
}: RecentListingsCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";

  return (
    <section className="rounded-2xl border bg-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-foreground">
            {t("Your recent product posts")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("Your latest posts and how much is still left to sell.")}
          </p>
        </div>

        <Button variant="ghost" size="sm" asChild className="font-semibold">
          <Link to={viewAllTo}>
            {t("See all posts")}
            <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </div>

      {listings.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-muted/20 py-8 text-center text-sm text-muted-foreground">
          {t("You have not posted any products yet.")}
        </p>
      ) : (
        <div className="divide-y">
          {listings.map((item) => {
            const primaryCrop = language === "bn" ? item.crop_name_bn : item.crop_name_en;
            const secondaryCrop = language === "bn" ? item.crop_name_en : item.crop_name_bn;
            const statusLabel = item.status
              ? t(getFriendlyListingStatus(item.status).label)
              : null;
            const remainingText = formatRemainingStock(
              item.available_qty_kg,
              item.quantity_kg,
              item.selling_unit,
              language,
            );
            const harvestText = formatLongDate(item.harvest_date, language);
            const expiresText = formatLongDate(item.expires_at, language);

            return (
              <div
                key={item.listing_id}
                className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                {/* The post's cover photo (the same one buyers see), or the crop's icon. */}
                <Link
                  to={`/listings/${encodeURIComponent(item.listing_id)}`}
                  tabIndex={-1}
                  aria-hidden
                  className="shrink-0 overflow-hidden rounded-xl border"
                >
                  <ListingPhoto
                    url={reviewCover(item)}
                    alt=""
                    category={item.crop?.category}
                    className="size-14 [&_svg]:size-6"
                  />
                </Link>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/listings/${encodeURIComponent(item.listing_id)}`}
                      className="text-base font-bold text-foreground underline-offset-4 hover:text-primary hover:underline"
                    >
                      {primaryCrop}
                    </Link>
                    {secondaryCrop && secondaryCrop !== primaryCrop && (
                      <span className="text-xs text-muted-foreground">
                        ({secondaryCrop})
                      </span>
                    )}
                    {statusLabel && (
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground">
                        {statusLabel}
                      </span>
                    )}
                  </div>

                  <p className="text-sm font-medium text-foreground/90">
                    {remainingText}
                  </p>

                  {(harvestText || expiresText) && (
                    <p className="text-xs text-muted-foreground">
                      {harvestText ? `${t("Harvested")}: ${harvestText}` : ""}
                      {harvestText && expiresText ? " · " : ""}
                      {expiresText ? `${t("Available until")}: ${expiresText}` : ""}
                    </p>
                  )}
                </div>
                </div>

                <div className="shrink-0 sm:text-right">
                  <p className="text-base font-bold text-primary">
                    ৳{Number(item.asking_price_per_kg).toLocaleString(locale)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {t(perUnitText(item))}
                    </span>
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