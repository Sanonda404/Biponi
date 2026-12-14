import { useSearchParams } from "react-router-dom";
import { PenLine } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { PaginationBar } from "../components/buyer/PaginationBar";
import { ReputationPanel } from "../components/reviews/ReputationPanel";
import { ReviewCard, ReviewCardSkeleton } from "../components/reviews/ReviewCard";
import { StatusChips, TradePageFrame } from "../components/trade/TradePageFrame";
import { useLiveResource } from "../hooks/use-live-resource";
import { reviewApi } from "../lib/review-api";
import type { Review } from "../lib/review-types";

const TABS = [
  { value: "about" as const, label: "Reviews about me" },
  { value: "written" as const, label: "Reviews I wrote" },
];
type Tab = (typeof TABS)[number]["value"];

function MyReviews({ page, onPage }: { page: number; onPage: (page: number) => void }) {
  const { t } = useLanguage();
  const list = useLiveResource(`my-reviews:${page}`, (signal) => reviewApi.mine(page, 10, signal));
  if (list.state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading reviews…")} className="space-y-3">
        <ReviewCardSkeleton />
        <ReviewCardSkeleton />
      </div>
    );
  }
  if (list.state.status === "error") {
    return <ErrorNotice error={list.state.error} onRetry={list.reload} title="Could not load reviews" />;
  }
  const data = list.state.data;
  if (data.items.length === 0) {
    return (
      <Notice icon={<PenLine className="size-10" />} title={t("You have not written any reviews yet")}>
        {t("After an order is delivered, open it to review the other people in the transaction.")}
      </Notice>
    );
  }
  const replace = (updated: Review) =>
    list.setData({ ...data, items: data.items.map((r) => (r.review_id === updated.review_id ? updated : r)) });
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {data.items.map((review) => (
          <li key={review.review_id}>
            <ReviewCard review={review} onChange={replace} showReviewee link />
          </li>
        ))}
      </ul>
      <PaginationBar page={data.page} pages={data.pages} pageSize={data.page_size} total={data.total} onPage={onPage} />
    </div>
  );
}

/** /reputation — the signed-in person's own reputation, reviews received and reviews written. */
export function ReputationPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "written" ? "written" : "about";
  const page = Math.max(1, Number(params.get("page")) || 1);
  return (
    <TradePageFrame title="My reputation">
      <StatusChips
        label="Reviews"
        options={TABS}
        value={tab}
        onChange={(value) => setParams(value === "written" ? { tab: "written" } : {}, { replace: true })}
      />
      {tab === "about" ? (
        <ReputationPanel subject={{ kind: "me" }} />
      ) : (
        <MyReviews page={page} onPage={(next) => setParams({ tab: "written", page: String(next) })} />
      )}
    </TradePageFrame>
  );
}
