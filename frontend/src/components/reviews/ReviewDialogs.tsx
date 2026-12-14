// Respond to a review, report a review (Milestone 7). Both send once: the button is disabled
// while the request is in flight, and the backend refuses a second response or report.
import { useRef, useState, type FormEvent } from "react";
import { Flag, Loader2, MessageSquareReply } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { ActionError, SuccessNote } from "../trade/TradeBits";
import { cn } from "../../lib/utils";
import { reviewApi } from "../../lib/review-api";
import { REPORT_REASONS, counter, createSubmitGuard } from "../../lib/review-format";
import { REVIEW_LIMITS, type ReportReason, type Review } from "../../lib/review-types";

export function CharacterCount({ text, max, id }: { text: string; max: number; id?: string }) {
  const { t } = useLanguage();
  const c = counter(text, max);
  return (
    <p
      id={id}
      className={cn("text-right text-xs tabular-nums", c.over ? "font-semibold text-destructive" : c.near ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}
      aria-live={c.near ? "polite" : "off"}
    >
      {t(c.label)}
    </p>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

/** The reviewed person's one public response. */
export function RespondDialog({ review, onDone }: { review: Review; onDone: (review: Review) => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guard = useRef(createSubmitGuard());
  const count = counter(text, REVIEW_LIMITS.response);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return setError("Write a response first.");
    if (count.over) return setError("A response can be at most 1000 characters.");
    setError(null);
    setBusy(true);
    try {
      const result = await guard.current.run(() => reviewApi.respond(review.review_id, text.trim()));
      if (result) {
        onDone(result);
        setOpen(false);
        setText("");
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <MessageSquareReply />
          {t("Respond")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t("Respond to this review")}</DialogTitle>
            <DialogDescription>
              {t("Your response is public and appears under the review. You can respond once, and the reviewer can no longer change the review afterwards.")}
            </DialogDescription>
          </DialogHeader>
          <label className="block space-y-1.5 text-sm font-medium">
            {t("Your response")}
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
              maxLength={REVIEW_LIMITS.response * 2}
              aria-invalid={count.over || undefined}
              aria-describedby="response-count"
              disabled={busy}
            />
          </label>
          <CharacterCount id="response-count" text={text} max={REVIEW_LIMITS.response} />
          <ActionError message={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={busy || !text.trim() || count.over}>
              {busy && <Loader2 className="animate-spin" />}
              {t(busy ? "Sending…" : "Publish response")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Report a review to the moderators (once per person and review). */
export function ReportDialog({ review, onReported }: { review: Review; onReported?: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const guard = useRef(createSubmitGuard());
  const count = counter(details, REVIEW_LIMITS.reportDetails);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason) return setError("Choose a reason.");
    if (count.over) return setError("Details can be at most 1000 characters.");
    setError(null);
    setBusy(true);
    try {
      const result = await guard.current.run(() =>
        reviewApi.report(review.review_id, reason, details.trim() || null),
      );
      if (result) {
        setSent(true);
        onReported?.();
      }
    } catch (e) {
      const message = errorText(e);
      // Already reported: show it as done rather than as a failure.
      if (message === "You have already reported this review.") setSent(true);
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={sent}>
          <Flag />
          {t(sent ? "Reported" : "Report")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        {sent ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t("Thank you for your report")}</DialogTitle>
              <DialogDescription>
                {t("A Biponi moderator will look at this review. The reviewer is not told who reported it.")}
              </DialogDescription>
            </DialogHeader>
            {error && <SuccessNote message={error} />}
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>{t("Close")}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>{t("Report this review")}</DialogTitle>
              <DialogDescription>{t("Tell the moderators what is wrong with this review.")}</DialogDescription>
            </DialogHeader>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">{t("Reason")}</legend>
              {REPORT_REASONS.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-md border p-2.5 text-sm transition-colors",
                    reason === option.value ? "border-primary bg-primary/5" : "hover:bg-muted/60",
                  )}
                >
                  <input
                    type="radio"
                    name="report-reason"
                    value={option.value}
                    checked={reason === option.value}
                    onChange={() => setReason(option.value)}
                    className="mt-1 accent-primary"
                    disabled={busy}
                  />
                  <span>
                    <span className="block font-medium">{t(option.label)}</span>
                    <span className="block text-xs text-muted-foreground">{t(option.hint)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="block space-y-1.5 text-sm font-medium">
              {t("Details (optional)")}
              <Textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                rows={3}
                maxLength={REVIEW_LIMITS.reportDetails * 2}
                aria-describedby="report-count"
                disabled={busy}
              />
            </label>
            <CharacterCount id="report-count" text={details} max={REVIEW_LIMITS.reportDetails} />
            <ActionError message={error} />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                {t("Cancel")}
              </Button>
              <Button type="submit" variant="destructive" disabled={busy || !reason || count.over}>
                {busy && <Loader2 className="animate-spin" />}
                {t(busy ? "Sending…" : "Send report")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
