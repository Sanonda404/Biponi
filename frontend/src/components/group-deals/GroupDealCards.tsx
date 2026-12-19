import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  MapPin,
  Scale,
  ShoppingCart,
  Sprout,
  Truck,
  Users,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { useLiveResource } from "../../hooks/use-live-resource";
import { marketplaceApi } from "../../lib/marketplace-api";
import { cropName } from "../../lib/marketplace-query";
import { Button } from "../ui/button";
import type {
  GroupBuyOut,
  GroupDealMode,
  GroupRelationship,
  GroupSellOut,
  GroupStatus,
  PickupMode,
} from "../../types/groupDeals";

const STATUS_BADGE: Record<GroupStatus, string> = {
  open: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  closed:
    "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  fulfilled:
    "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  cancelled: "bg-destructive/15 text-destructive border-destructive/30",
};

const RELATIONSHIP_LABELS: Record<GroupRelationship, string> = {
  creator: "Pool Creator",
  joined: "Already Joined",
  invited: "Invited",
  requested: "Join Request Sent",
  near_upazila: "Same Upazila",
  near_district: "Same District",
};

export function pickupModeLabel(mode: string): string {
  switch (mode as PickupMode) {
    case "hub_pickup":
      return "Hub Pickup";
    case "shared_transport":
      return "Shared Transport";
    case "seller_pickup":
      return "Seller Pickup";
    default:
      return mode;
  }
}

export function QuantityProgressBar({
  curQty,
  maxQty,
}: {
  curQty: string | number;
  maxQty: string | number | null;
}) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const current = Number(curQty) || 0;
  const max = maxQty !== null && maxQty !== undefined ? Number(maxQty) : null;
  const pct =
    max && max > 0 ? Math.min(100, Math.round((current / max) * 100)) : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Scale className="size-3.5 shrink-0 text-primary" />
          {t("Committed quantity")}
        </span>
        <span className="font-semibold text-foreground">
          {current.toLocaleString(locale)} {t("kg")}
          {max !== null
            ? ` / ${max.toLocaleString(locale)} ${t("kg")} (${pct}%)`
            : ` (${t("Uncapped pool")})`}
        </span>
      </div>
      {max !== null && (
        <p className="text-xs text-muted-foreground">
          {t("Remaining")}:{" "}
          <span className="font-semibold text-foreground">
            {Math.max(0, max - current).toLocaleString(locale)} {t("kg")}
          </span>
        </p>
      )}

      {pct !== null ? (
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : (
        <div className="h-2 w-full overflow-hidden rounded-full bg-primary/15">
          <div className="h-full w-full rounded-full bg-primary/40" />
        </div>
      )}
    </div>
  );
}

export function PickupBadge({
  pickupMode,
  pickupLocation,
}: {
  pickupMode: string;
  pickupLocation: string | null;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
      <span className="inline-flex items-center gap-1 font-medium text-foreground">
        <Truck className="size-3.5 shrink-0 text-primary" />
        {t(pickupModeLabel(pickupMode))}
      </span>
      <span className="text-muted-foreground">·</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <MapPin className="size-3.5 shrink-0 text-primary" />
        {pickupLocation?.trim()
          ? pickupLocation
          : t("Pickup location to be confirmed")}
      </span>
    </div>
  );
}

interface GroupDealCardProps {
  mode: GroupDealMode;
  deal: GroupSellOut | GroupBuyOut;
  relationship?: GroupRelationship;
  memberCount?: number;
  onSelect?: (mode: GroupDealMode, groupId: string) => void;
}

export function GroupDealCard({
  mode,
  deal,
  relationship,
  memberCount,
  onSelect,
}: GroupDealCardProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const status = (deal.status ?? "open") as GroupStatus;
  const badgeStyle = STATUS_BADGE[status] ?? STATUS_BADGE.open;

  // The group answers carry only the listing id: the product name comes from the listing itself.
  const listing = useLiveResource(`group-listing-${deal.listing_id}`, (signal) =>
    marketplaceApi.listing(deal.listing_id, signal),
  );
  const product = listing.state.status === "success" ? cropName(listing.state.data.crop, language) : null;

  const isSell = mode === "sell";
  const priceValue = isSell
    ? (deal as GroupSellOut).min_price
    : (deal as GroupBuyOut).max_price;

  return (
    <article className="flex flex-col justify-between rounded-xl border bg-card p-5 shadow-xs transition hover:border-primary/40">
      <div className="space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {isSell ? (
                <Sprout className="size-3.5" />
              ) : (
                <ShoppingCart className="size-3.5" />
              )}
              {t(isSell ? "Group Sell" : "Group Buy")}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${badgeStyle}`}
            >
              {t(status)}
            </span>
            {relationship && (
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
                {t(RELATIONSHIP_LABELS[relationship] ?? relationship)}
              </span>
            )}
          </div>

          <div className="shrink-0 text-right">
            <span className="block text-[11px] text-muted-foreground">
              {t(isSell ? "Group floor price" : "Maximum acceptable price")}
            </span>
            <strong className="text-base font-bold text-primary">
              ৳{Number(priceValue).toLocaleString(locale)}/{t("kg")}
            </strong>
          </div>
        </div>

        {product && <h3 className="font-display text-lg font-semibold leading-tight">{product}</h3>}

        <p className="text-xs text-muted-foreground">
          {t(
            isSell
              ? "Highest joined farmer minimum sets the pool floor."
              : "Lowest joined buyer maximum caps the pool price.",
          )}
        </p>

        <QuantityProgressBar curQty={deal.cur_qty} maxQty={deal.max_qty ?? null} />

        <PickupBadge
          pickupMode={deal.pickup_mode}
          pickupLocation={deal.pickup_location ?? null}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Users className="size-3.5 shrink-0" />
          <span>
            {memberCount !== undefined
              ? `${memberCount.toLocaleString(locale)} ${t("members")}`
              : t("Active pool")}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="sm" asChild>
            <Link to={`/listings/${deal.listing_id}`}>
              {t("View listing")}
            </Link>
          </Button>
          {onSelect ? (
            <Button
              type="button"
              size="sm"
              onClick={() => onSelect(mode, deal.group_id)}
            >
              {t("View details")}
              <ArrowUpRight className="size-4" />
            </Button>
          ) : (
            <Button size="sm" asChild>
              <Link to={`/group-deals/${mode}/${deal.group_id}`}>
                {t("View details")}
                <ArrowUpRight className="size-4" />
              </Link>
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}