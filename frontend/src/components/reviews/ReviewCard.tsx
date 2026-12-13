// One review: who wrote it (name and role only), stars, title, comment, category ratings,
// photos, date, the reviewed person's response, and the actions the backend allows.
import { useState } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck, EyeOff, Lock, Pencil, ShieldCheck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { cn } from "../../lib/utils";
import {
  categoriesFor,
  categoryLabel,
  editWindowLabel,
  lockedReason,
  reviewDate,
  reviewPath,
  reviewRoleLabel,
} from "../../lib/review-format";
import type { Review } from "../../lib/review-types";
import { PhotoGallery } from "./PhotoGallery";
import { ReportDialog, RespondDialog } from "./ReviewDialogs";
import { ReviewForm } from "./ReviewForm";
import { StarDisplay } from "./StarRating";

export function ReviewEditDialog({
  review,
  open,
  onOpenChange,
  onSaved,
}: {
  review: Review;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (review: Review) => void;
}) {
  const { t } = useLanguage();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Edit your review")}</DialogTitle>
          <DialogDescription>
            {review.reviewee.full_name} · {t(reviewRoleLabel(review.reviewee.role))}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ReviewForm
            target={{ kind: "edit", review }}
            categories={categoriesFor(review.reviewer.role, review.reviewee.role)}
            onSaved={onSaved}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ReviewCard({
  review,
  onChange,
  showReviewee = false,
  link = false,
  now,
}: {
  review: Review;
  onChange?: (review: Review) => void;
  /** "Reviews I wrote": name the person reviewed instead of the reviewer. */
  showReviewee?: boolean;
  /** Add a link to the review's own page. */
  link?: boolean;
  now?: Date;
}) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const person = showReviewee ? review.reviewee : review.reviewer;
  const editLeft = review.permissions.can_edit ? editWindowLabel(review.permissions.edit_deadline, now) : null;
  const locked = lockedReason(review);

  return (
    <article
      className={cn("space-y-3 rounded-lg border bg-card p-4", review.status === "hidden" && "border-dashed opacity-80")}
      aria-label={`${t("Review")} · ${review.reviewer.full_name}`}
      data-review={review.review_id}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            {showReviewee && <span className="text-muted-foreground">{t("You reviewed")}</span>}
            <span className="font-semibold">{person.full_name}</span>
            {person.role && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {t(reviewRoleLabel(person.role))}
              </span>
            )}
            {person.is_verified && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                <BadgeCheck className="size-3.5" aria-hidden />
                {t("Verified")}
              </span>
            )}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <StarDisplay value={review.score} size="sm" />
            <time dateTime={review.created_at}>{t(reviewDate(review.created_at))}</time>
            {review.edited_at && <span>· {t("Edited")}</span>}
            {review.verified_transaction && (
              <span className="inline-flex items-center gap-1 text-primary">
                <ShieldCheck className="size-3.5" aria-hidden />
                {t("Completed transaction")}
              </span>
            )}
          </p>
        </div>
        {review.status === "hidden" && (
          <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
            <EyeOff className="size-3.5" aria-hidden />
            {t("Hidden by a moderator")}
          </span>
        )}
      </header>

      {review.title && <h3 className="font-semibold leading-snug">{review.title}</h3>}
      {review.comment && <p className="whitespace-pre-line break-words text-sm">{review.comment}</p>}

      {review.categories.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t("Category ratings")}>
          {review.categories.map((c) => (
            <li key={c.category} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs">
              <span>{t(categoryLabel(c.category))}</span>
              <span className="font-semibold">{t(`${c.score}/5`)}</span>
            </li>
          ))}
        </ul>
      )}

      <PhotoGallery photos={review.photos} label={`${t("Review photos")} · ${review.reviewer.full_name}`} />

      {review.response && (
        <div className="rounded-md border-l-4 border-primary/50 bg-muted/50 p-3 text-sm">
          <p className="text-xs font-semibold text-muted-foreground">
            {t("Response")} · {review.reviewee.full_name} · {t(reviewDate(review.response.responded_at))}
          </p>
          <p className="mt-1 whitespace-pre-line break-words">{review.response.text}</p>
        </div>
      )}

      {(editLeft || locked) && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {locked ? <Lock className="size-3.5" aria-hidden /> : <Pencil className="size-3.5" aria-hidden />}
          {t(locked ?? editLeft ?? "")}
        </p>
      )}

      {(review.permissions.can_edit || review.permissions.can_respond || review.permissions.can_report || link) && (
        <footer className="flex flex-wrap items-center gap-2 border-t pt-3">
          {review.permissions.can_edit && onChange && (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil />
              {t("Edit review")}
            </Button>
          )}
          {review.permissions.can_respond && onChange && <RespondDialog review={review} onDone={onChange} />}
          {link && (
            <Button variant="link" size="sm" asChild className="px-0">
              <Link to={reviewPath(review.review_id)}>{t("Open review")}</Link>
            </Button>
          )}
          <span className="flex-1" />
          {review.permissions.can_report && <ReportDialog review={review} />}
        </footer>
      )}

      {onChange && review.permissions.can_edit && (
        <ReviewEditDialog
          review={review}
          open={editing}
          onOpenChange={setEditing}
          onSaved={(updated) => {
            onChange(updated);
            setEditing(false);
          }}
        />
      )}
    </article>
  );
}

export function ReviewCardSkeleton() {
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4" aria-hidden>
      <div className="h-4 w-40 animate-pulse rounded bg-muted" />
      <div className="h-3 w-56 animate-pulse rounded bg-muted" />
      <div className="h-12 w-full animate-pulse rounded bg-muted" />
    </div>
  );
}
