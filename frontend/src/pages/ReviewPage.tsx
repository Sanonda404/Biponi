import { Link, useParams } from "react-router-dom";
import { Handshake, SearchX, UserRound } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { ReviewCard, ReviewCardSkeleton } from "../components/reviews/ReviewCard";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { Button } from "../components/ui/button";
import { useAuth } from "../hooks/use-auth";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { isListingId as isUuid } from "../lib/marketplace-query";
import { reviewApi } from "../lib/review-api";
import { REPUTATION_PATH } from "../lib/review-format";
import { jobPath } from "../lib/transport-format";

/** /reviews/:reviewId — one review (where review notifications lead), with its actions. */
export function ReviewPage() {
  const { t } = useLanguage();
  const { reviewId } = useParams();
  const { state: auth } = useAuth();
  const driver = auth.status === "authenticated" && auth.user.role === "driver";
  const valid = isUuid(reviewId);
  const review = useLiveResource(valid ? `review:${reviewId}` : null, (signal) => reviewApi.get(reviewId ?? "", signal));

  const missing = (
    <Notice icon={<SearchX className="size-10" />} title={t("Review not found")}>
      {t("This review was not found.")}
    </Notice>
  );

  let content;
  if (!valid) content = missing;
  else if (review.state.status === "loading") {
    content = (
      <div role="status" aria-label={t("Loading reviews…")}>
        <ReviewCardSkeleton />
      </div>
    );
  } else if (review.state.status === "error") {
    const notFound = review.state.error instanceof ApiError && [404, 422].includes(review.state.error.status);
    content = notFound ? missing : (
      <ErrorNotice error={review.state.error} onRetry={review.reload} title="Could not load this review" />
    );
  } else {
    const data = review.state.data;
    content = (
      <div className="max-w-3xl space-y-4">
        <ReviewCard review={data} onChange={review.setData} />
        <div className="flex flex-wrap gap-2">
          {/* Drivers open the delivery; buyers and farmers open the order. */}
          {driver && data.job_id ? (
            <Button variant="outline" size="sm" asChild>
              <Link to={jobPath(data.job_id)}>
                <Handshake />
                {t("Open delivery")}
              </Link>
            </Button>
          ) : (
            !driver &&
            data.order_id && (
              <Button variant="outline" size="sm" asChild>
                <Link to={`/orders/${encodeURIComponent(data.order_id)}`}>
                  <Handshake />
                  {t("Open order")}
                </Link>
              </Button>
            )
          )}
          {(data.is_mine || data.is_about_me) && (
            <Button variant="ghost" size="sm" asChild>
              <Link to={data.is_mine ? `${REPUTATION_PATH}?tab=written` : REPUTATION_PATH}>
                <UserRound />
                {t("My reputation")}
              </Link>
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <TradePageFrame title="Review" back={{ to: REPUTATION_PATH, label: "My reputation" }}>
      {content}
    </TradePageFrame>
  );
}
