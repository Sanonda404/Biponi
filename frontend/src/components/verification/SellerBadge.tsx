// Who is selling: an individual farmer or a registered farm, and whether the district agent
// verified them. "Verified Farmer" and "Verified Farm" look different on purpose, so buyers can
// tell a smallholder from an agricultural business. Unverified sellers get no badge at all,
// and nothing here claims a government registration was checked.
import { BadgeCheck, Sprout, Warehouse } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { STATUS_INFO, sellerDisplay, type SellerIdentity, type VerificationStatus } from "../../lib/seller-verification";

export function VerifiedSellerBadge({ seller, className }: { seller: SellerIdentity; className?: string }) {
  const { t } = useLanguage();
  const display = sellerDisplay(seller);
  if (!display.badge) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        display.isFarm ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" : "bg-primary/10 text-primary",
        className,
      )}
    >
      <BadgeCheck className="size-3.5" aria-hidden />
      {t(display.badge)}
    </span>
  );
}

/** Seller name (the farm's name for a farm), what kind of seller it is, and the badge. */
export function SellerName({
  seller,
  compact = false,
  className,
}: {
  seller: SellerIdentity;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  const display = sellerDisplay(seller);
  const Icon = display.isFarm ? Warehouse : Sprout;
  if (compact) {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
        <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate font-medium text-foreground/90">{display.name}</span>
        {display.badge ? (
          <BadgeCheck className={cn("size-3.5 shrink-0", display.isFarm ? "text-sky-700" : "text-primary")} aria-label={t(display.badge)} />
        ) : null}
        {display.isFarm && <span className="sr-only">{t(display.kind)}</span>}
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Icon className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="font-semibold">{display.name}</span>
        <VerifiedSellerBadge seller={seller} />
      </span>
      <span className="text-xs text-muted-foreground">
        {t(display.kind)}
        {display.representative && ` · ${t("Represented by")} ${display.representative}`}
      </span>
    </span>
  );
}

const TONES = {
  neutral: "bg-muted text-foreground",
  info: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  success: "bg-primary/12 text-primary",
  danger: "bg-destructive/12 text-destructive",
} as const;

export function VerificationStatusPill({ status, className }: { status: VerificationStatus; className?: string }) {
  const { t } = useLanguage();
  const info = STATUS_INFO[status];
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", TONES[info.tone], className)}>
      {t(info.label)}
    </span>
  );
}
