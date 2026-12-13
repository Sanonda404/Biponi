// Published reviews about one person: filter by stars, photos and reviewer role, sort, pages.
import { MessageSquareText } from "lucide-react";
import { useLanguage } from "../language-context";
import { ErrorNotice, Notice } from "../buyer/ListingResults";
import { PaginationBar } from "../buyer/PaginationBar";
import { useLiveResource } from "../../hooks/use-live-resource";
import { cn } from "../../lib/utils";
import { reviewApi, subjectKey } from "../../lib/review-api";
import { SORT_OPTIONS, reviewRoleLabel, reviewerRolesFor } from "../../lib/review-format";
import type { ReputationSubject, Review, ReviewListQuery, ReviewRole, ReviewSort } from "../../lib/review-types";
import { ReviewCard, ReviewCardSkeleton } from "./ReviewCard";

const PAGE_SIZE = 10;

const field =
  "h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ReviewFilters({
  query,
  onChange,
  roles,
}: {
  query: ReviewListQuery;
  onChange: (query: ReviewListQuery) => void;
  roles: readonly ReviewRole[];
}) {
  const { t } = useLanguage();
  const set = (patch: ReviewListQuery) => onChange({ ...query, ...patch, page: 1 });
  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label={t("Filter reviews")}>
      <div role="group" aria-label={t("Stars")} className="flex flex-wrap gap-1">
        {[null, 5, 4, 3, 2, 1].map((stars) => {
          const active = (query.stars ?? null) === stars;
          return (
            <button
              key={stars ?? "all"}
              type="button"
              aria-pressed={active}
              onClick={() => set({ stars })}
              className={cn(
                "h-8 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60",
              )}
            >
              {stars === null ? t("All") : t(`${stars} ★`)}
            </button>
          );
        })}
      </div>
      <label className="flex h-8 cursor-pointer items-center gap-2 rounded-full border bg-card px-3 text-xs font-medium has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input
          type="checkbox"
          checked={!!query.with_photos}
          onChange={(e) => set({ with_photos: e.target.checked })}
          className="accent-primary"
        />
        {t("With photos")}
      </label>
      {roles.length > 1 && (
        <label className="text-xs font-medium text-muted-foreground">
          <span className="sr-only">{t("Reviewer")}</span>
          <select
            value={query.reviewer_role ?? ""}
            onChange={(e) => set({ reviewer_role: (e.target.value || null) as ReviewRole | null })}
            className={field}
          >
            <option value="">{t("All reviewers")}</option>
            {roles.map((role) => (
              <option key={role} value={role}>
                {t(`From ${reviewRoleLabel(role).toLowerCase()}s`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="ml-auto text-xs font-medium text-muted-foreground">
        <span className="sr-only">{t("Sort by")}</span>
        <select
          value={query.sort ?? "newest"}
          onChange={(e) => set({ sort: e.target.value as ReviewSort })}
          className={field}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.label)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function ReviewList({
  subject,
  role,
  query,
  onQuery,
}: {
  subject: ReputationSubject;
  role: string | null | undefined;
  query: ReviewListQuery;
  onQuery: (query: ReviewListQuery) => void;
}) {
  const { t } = useLanguage();
  const key = `${subjectKey(subject)}|${query.stars ?? ""}|${query.with_photos ? 1 : 0}|${query.reviewer_role ?? ""}|${query.sort ?? "newest"}|${query.page ?? 1}`;
  const list = useLiveResource(key, (signal) => reviewApi.reviews(subject, { ...query, page_size: PAGE_SIZE }, signal));
  const filtered = !!(query.stars || query.with_photos || query.reviewer_role);

  const replace = (updated: Review) => {
    if (list.state.status !== "success") return;
    list.setData({
      ...list.state.data,
      items: list.state.data.items.map((r) => (r.review_id === updated.review_id ? updated : r)),
    });
  };

  let body;
  if (list.state.status === "loading") {
    body = (
      <div role="status" aria-label={t("Loading reviews…")} className="space-y-3">
        <ReviewCardSkeleton />
        <ReviewCardSkeleton />
      </div>
    );
  } else if (list.state.status === "error") {
    body = <ErrorNotice error={list.state.error} onRetry={list.reload} title="Could not load reviews" />;
  } else if (list.state.data.items.length === 0) {
    body = (
      <Notice icon={<MessageSquareText className="size-10" />} title={t(filtered ? "No matching reviews" : "No reviews yet")}>
        {t(filtered ? "Try another filter." : "Reviews appear here after completed transactions.")}
      </Notice>
    );
  } else {
    const page = list.state.data;
    body = (
      <>
        <ul className="space-y-3">
          {page.items.map((review) => (
            <li key={review.review_id}>
              <ReviewCard review={review} onChange={replace} />
            </li>
          ))}
        </ul>
        <PaginationBar
          page={page.page}
          pages={page.pages}
          pageSize={page.page_size}
          total={page.total}
          onPage={(next) => onQuery({ ...query, page: next })}
        />
      </>
    );
  }

  return (
    <section className="space-y-3" aria-label={t("Reviews")}>
      <ReviewFilters query={query} onChange={onQuery} roles={reviewerRolesFor(role)} />
      {body}
    </section>
  );
}
