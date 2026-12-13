// Community badges (Trusted Farmer, Trusted Buyer, Reliable Driver). The backend awards and
// removes them from reviews; the browser only shows them. They are community reputation,
// shown apart from identity verification (the "Verified" mark), which they never change.
import { Award, Info } from "lucide-react";
import { useLanguage } from "../language-context";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { cn } from "../../lib/utils";
import { BADGE_EXPLANATION, badgeLabel, isBadgeType } from "../../lib/review-format";
import type { BadgeType } from "../../lib/review-types";

const TONES: Record<BadgeType, string> = {
  trusted_farmer: "border-emerald-600/30 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300",
  trusted_buyer: "border-sky-600/30 bg-sky-600/10 text-sky-800 dark:text-sky-300",
  reliable_driver: "border-amber-600/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
};

function BadgeFace({ type, compact }: { type: BadgeType; compact?: boolean }) {
  const { t } = useLanguage();
  return (
    <>
      <Award className={compact ? "size-3" : "size-3.5"} aria-hidden />
      <span>{t(badgeLabel(type))}</span>
    </>
  );
}

/**
 * A badge with its explanation. `interactive` (default) opens the explanation on click,
 * Enter or Space; inside a card that is itself a link, use interactive={false}: the
 * explanation is then the badge's accessible description.
 */
export function TrustBadge({
  type,
  compact = false,
  interactive = true,
  className,
}: {
  type: string;
  compact?: boolean;
  interactive?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  if (!isBadgeType(type)) return null;
  const classes = cn(
    "inline-flex items-center gap-1 rounded-full border font-semibold",
    compact ? "px-1.5 py-0 text-[11px]" : "px-2 py-0.5 text-xs",
    TONES[type],
    className,
  );
  if (!interactive) {
    return (
      <span className={classes} title={t(BADGE_EXPLANATION)} data-badge={type}>
        <BadgeFace type={type} compact={compact} />
        <span className="sr-only">. {t("Community reputation badge, not identity verification.")}</span>
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(classes, "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
          aria-label={`${t(badgeLabel(type))}: ${t("what does this badge mean?")}`}
          data-badge={type}
        >
          <BadgeFace type={type} compact={compact} />
          <Info className="size-3 opacity-70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 text-sm" align="start">
        <p className="flex items-center gap-1.5 font-semibold">
          <Award className="size-4 text-primary" aria-hidden />
          {t(badgeLabel(type))}
        </p>
        <p className="mt-2 text-muted-foreground">{t(BADGE_EXPLANATION)}</p>
        <p className="mt-2 rounded bg-muted px-2 py-1 text-xs">
          {t("Community reputation badge, not identity verification.")}
        </p>
      </PopoverContent>
    </Popover>
  );
}

export function TrustBadges({
  badges,
  compact,
  interactive,
}: {
  badges: readonly string[] | undefined;
  compact?: boolean;
  interactive?: boolean;
}) {
  if (!badges?.length) return null;
  return (
    <>
      {badges.map((type) => (
        <TrustBadge key={type} type={type} compact={compact} interactive={interactive} />
      ))}
    </>
  );
}
