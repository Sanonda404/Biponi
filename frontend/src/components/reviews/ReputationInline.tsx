// One line of reputation for a person shown elsewhere (listing cards, orders, deliveries).
import { Star } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatAverage, reviewCountLabel } from "../../lib/review-format";
import { TrustBadges } from "./TrustBadge";

/** "★ 4.8 · 12 reviews" plus community badges. Shows "No reviews yet" only when asked. */
export function ReputationInline({
  average,
  count,
  badges,
  interactive = true,
  showEmpty = false,
  className,
}: {
  average: string | null | undefined;
  count: number | undefined;
  badges?: readonly string[];
  interactive?: boolean;
  showEmpty?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  const shown = formatAverage(average);
  const reviews = count ?? 0;
  if (!shown && reviews === 0 && !badges?.length && !showEmpty) return null;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs", className)}>
      {shown && reviews > 0 ? (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Star className="size-3 fill-current text-amber-500" aria-hidden />
          <span className="font-semibold text-foreground">{t(shown)}</span>
          <span>· {t(reviewCountLabel(reviews))}</span>
        </span>
      ) : shown && count === undefined ? (
        // Older servers send only the average.
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Star className="size-3 fill-current text-amber-500" aria-hidden />
          {t(shown)}
        </span>
      ) : (
        showEmpty && <span className="text-muted-foreground">{t("No reviews yet")}</span>
      )}
      <TrustBadges badges={badges} compact interactive={interactive} />
    </span>
  );
}
