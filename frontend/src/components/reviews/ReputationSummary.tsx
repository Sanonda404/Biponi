// A person's reputation overview: average, number of reviews, 5-to-1 star distribution,
// community badges, completed transactions, share of reviews with photos, category averages.
// Identity verification ("Verified") is shown on its own, apart from community badges.
import { BadgeCheck, Camera, Handshake, Star } from "lucide-react";
import { useLanguage } from "../language-context";
import {
  categoryLabel,
  distributionRows,
  formatAverage,
  photoShare,
  reviewCountLabel,
  reviewRoleLabel,
} from "../../lib/review-format";
import type { Reputation, ReviewCategory } from "../../lib/review-types";
import { StarDisplay } from "./StarRating";
import { TrustBadge } from "./TrustBadge";

export function ReputationSummary({
  reputation,
  onStars,
  activeStars,
}: {
  reputation: Reputation;
  /** Clicking a distribution row filters the list to that many stars. */
  onStars?: (stars: number | null) => void;
  activeStars?: number | null;
}) {
  const { t } = useLanguage();
  const average = formatAverage(reputation.average_rating);
  const rows = distributionRows(reputation);
  const categories = Object.entries(reputation.category_averages) as [ReviewCategory, string][];

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-5" aria-label={t("Reputation summary")}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-display text-xl font-semibold">{reputation.is_me ? t("Your reputation") : reputation.full_name}</h2>
        {reputation.role && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {t(reviewRoleLabel(reputation.role))}
          </span>
        )}
        {reputation.is_verified && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary" title={t("Identity verified by Biponi staff")}>
            <BadgeCheck className="size-4" aria-hidden />
            {t("Identity verified")}
          </span>
        )}
      </header>

      <div className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
        <div className="space-y-1">
          {average ? (
            <>
              <p className="font-display text-5xl font-bold leading-none">{t(average)}</p>
              <StarDisplay value={Number(average)} />
              <p className="text-sm text-muted-foreground">{t(reviewCountLabel(reputation.review_count))}</p>
            </>
          ) : (
            <>
              <p className="flex items-center gap-2 text-lg font-semibold">
                <Star className="size-5 text-muted-foreground" aria-hidden />
                {t("No reviews yet")}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("Reviews appear here after completed transactions.")}
              </p>
            </>
          )}
        </div>

        <ul className="space-y-1.5" aria-label={t("Rating distribution")}>
          {rows.map((row) => {
            const content = (
              <>
                <span className="w-12 shrink-0 text-xs tabular-nums">{t(`${row.stars} star`)}</span>
                <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className="block h-full rounded-full bg-amber-500" style={{ width: `${row.percent}%` }} />
                </span>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {t(`${row.percent}%`)} ({t(row.count)})
                </span>
              </>
            );
            return (
              <li key={row.stars}>
                {onStars && row.count > 0 ? (
                  <button
                    type="button"
                    onClick={() => onStars(activeStars === row.stars ? null : row.stars)}
                    aria-pressed={activeStars === row.stars}
                    aria-label={t(`${row.stars} star reviews: ${row.count}`)}
                    className="flex w-full items-center gap-2 rounded px-1 py-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="flex items-center gap-2 px-1 py-0.5" aria-label={t(`${row.stars} star reviews: ${row.count}`)}>
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <dl className="grid grid-cols-2 gap-3 border-t pt-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Handshake className="size-3.5" aria-hidden />
            {t("Completed transactions")}
          </dt>
          <dd className="font-semibold">{t(reputation.completed_transactions)}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Camera className="size-3.5" aria-hidden />
            {t("Reviews with photos")}
          </dt>
          <dd className="font-semibold">{t(`${photoShare(reputation)}%`)}</dd>
        </div>
      </dl>

      {reputation.badges.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="text-sm font-semibold">{t("Community badges")}</h3>
          <ul className="space-y-2">
            {reputation.badges.map((badge) => (
              <li key={badge.badge_type} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <TrustBadge type={badge.badge_type} />
                <span>
                  {t(reviewCountLabel(badge.review_count))} · {t(`${formatAverage(badge.average_rating)} average`)} ·{" "}
                  {t(`${badge.counterparty_count} different reviewers`)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {t("Community badges come from reviews by other Biponi users. They are not identity or document verification.")}
          </p>
        </div>
      )}

      {categories.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="text-sm font-semibold">{t("Ratings by category")}</h3>
          <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {categories.map(([category, value]) => (
              <div key={category} className="flex items-center justify-between gap-2 text-sm">
                <dt className="text-muted-foreground">{t(categoryLabel(category))}</dt>
                <dd className="flex items-center gap-1.5 font-medium">
                  <StarDisplay value={Number(value)} size="sm" />
                  {t(formatAverage(value) ?? "")}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}

export function ReputationSummarySkeleton() {
  return (
    <div role="status" aria-label="Loading" className="space-y-3 rounded-lg border bg-card p-5">
      <div className="h-6 w-48 animate-pulse rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-[13rem_1fr]">
        <div className="h-20 animate-pulse rounded bg-muted" />
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-muted" />
          ))}
        </div>
      </div>
    </div>
  );
}
