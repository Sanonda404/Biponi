// Reviews for one order (or one delivery of it): who the signed-in person can review, who
// they already reviewed, and in plain words why a review is not possible yet. Everything
// here comes from GET /api/orders/{id}/reviews: the backend decides eligibility.
import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, Lock, MessageSquarePlus, Star } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Skeleton } from "../ui/skeleton";
import { ErrorNotice } from "../buyer/ListingResults";
import { useLiveResource } from "../../hooks/use-live-resource";
import { ApiError } from "../../lib/api";
import { cn } from "../../lib/utils";
import { reviewApi } from "../../lib/review-api";
import { formatAverage, participantInfo, progressLabel, reviewPath, reviewRoleLabel } from "../../lib/review-format";
import type { OrderReviews, Participant } from "../../lib/review-types";
import { ReviewForm } from "./ReviewForm";

const TONE_ICON = {
  action: <MessageSquarePlus className="size-4 text-primary" aria-hidden />,
  done: <CheckCircle2 className="size-4 text-primary" aria-hidden />,
  wait: <Clock className="size-4 text-amber-600" aria-hidden />,
  closed: <Lock className="size-4 text-muted-foreground" aria-hidden />,
};

export function ParticipantRow({
  participant,
  onWrite,
}: {
  participant: Participant;
  onWrite: (participant: Participant) => void;
}) {
  const { t } = useLanguage();
  const info = participantInfo(participant);
  const average = formatAverage(participant.avg_rating);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3" data-state={participant.state}>
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-x-2 text-sm">
          {TONE_ICON[info.tone]}
          <span className="font-semibold">{participant.full_name}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {t(reviewRoleLabel(participant.role))}
          </span>
          {average && (
            <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
              <Star className="size-3 fill-current text-amber-500" aria-hidden />
              {t(average)}
            </span>
          )}
        </p>
        <p className={cn("text-xs", info.tone === "action" ? "text-primary" : "text-muted-foreground")}>
          {t(info.label)}
          {info.detail && <> · {t(info.detail)}</>}
        </p>
      </div>
      {participant.state === "can_review" && (
        <Button size="sm" onClick={() => onWrite(participant)}>
          <MessageSquarePlus />
          {t("Write a review")}
        </Button>
      )}
      {participant.state === "reviewed" && participant.my_review_id && (
        <Button size="sm" variant="outline" asChild>
          <Link to={reviewPath(participant.my_review_id)}>{t("View your review")}</Link>
        </Button>
      )}
    </li>
  );
}

export function OrderReviewsView({
  status,
  jobId,
  onWrite,
}: {
  status: OrderReviews;
  jobId?: string | null;
  onWrite: (participant: Participant) => void;
}) {
  const { t } = useLanguage();
  const participants = jobId ? status.participants.filter((p) => p.job_id === jobId) : status.participants;
  if (participants.length === 0) return null;
  const written = participants.filter((p) => p.state === "reviewed").length;
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-5" aria-labelledby={`reviews-${status.order_id}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`reviews-${status.order_id}`} className="font-display text-xl font-semibold">
          {t(jobId ? "Review this delivery" : "Reviews")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {t(progressLabel({ reviews_written: written, reviews_possible: participants.length }))}
        </span>
      </header>
      {!status.reviewable && status.reason && (
        <p className="flex items-start gap-2 rounded-md bg-muted p-2.5 text-sm text-muted-foreground" role="note">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t(status.reason)}
        </p>
      )}
      <ul className="space-y-2">
        {participants.map((p) => (
          <ParticipantRow key={`${p.role}-${p.job_id ?? ""}`} participant={p} onWrite={onWrite} />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t("Reviews are public. You can edit yours for 24 hours, until the other person responds.")}
      </p>
    </section>
  );
}

/** The order page's (or delivery page's) review section. Renders nothing for non-participants. */
export function OrderReviewsSection({ orderId, jobId }: { orderId: string; jobId?: string | null }) {
  const { t } = useLanguage();
  const status = useLiveResource(`order-reviews:${orderId}`, (signal) => reviewApi.orderReviews(orderId, signal));
  const [writing, setWriting] = useState<Participant | null>(null);

  if (status.state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading reviews…")}>
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (status.state.status === "error") {
    const error = status.state.error;
    if (error instanceof ApiError && [403, 404].includes(error.status)) return null;
    return <ErrorNotice error={error} onRetry={status.reload} title="Could not load reviews" />;
  }
  const data = status.state.data;
  return (
    <>
      <OrderReviewsView status={data} jobId={jobId} onWrite={setWriting} />
      <Dialog
        open={writing !== null}
        onOpenChange={(open) => {
          if (open) return;
          setWriting(null);
          status.refresh();
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Write a review")}</DialogTitle>
            {writing && (
              <DialogDescription>
                {writing.full_name} · {t(reviewRoleLabel(writing.role))}
              </DialogDescription>
            )}
          </DialogHeader>
          {writing && (
            <ReviewForm
              target={{
                kind: "create",
                orderId: data.order_id,
                rateeRole: writing.role,
                jobId: writing.job_id,
                rateeName: writing.full_name,
              }}
              categories={data.categories[writing.role] ?? []}
              onSaved={() => status.refresh()}
              onCancel={() => {
                setWriting(null);
                status.refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
