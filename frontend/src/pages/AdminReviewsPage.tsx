// /admin/reviews — review moderation for Biponi moderators (admin accounts). The page is
// behind AdminAccess, and every request it makes is authorised again by the backend.
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Ban, CheckCircle2, EyeOff, Flag, History, Inbox, Loader2, RotateCcw, ShieldAlert, Sprout } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { SignOutButton } from "../components/guard/auth-guards";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { PaginationBar } from "../components/buyer/PaginationBar";
import { ReviewCard, ReviewCardSkeleton } from "../components/reviews/ReviewCard";
import { CharacterCount } from "../components/reviews/ReviewDialogs";
import { StatusChips } from "../components/trade/TradePageFrame";
import { ActionError } from "../components/trade/TradeBits";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { cn } from "../lib/utils";
import { reviewApi } from "../lib/review-api";
import {
  REPORT_STATUS_OPTIONS,
  hideReasonError,
  moderationActionLabel,
  moderationActions,
  reportReasonLabel,
  reportStatusLabel,
  reviewDate,
  reviewRoleLabel,
} from "../lib/review-format";
import { REVIEW_LIMITS, type ModeratorReview, type Report, type ReportStatus } from "../lib/review-types";
import { formatDateTime } from "../lib/trade-format";

type Filter = ReportStatus | "all";
type Pending = { kind: "hide" | "restore" | "dismiss"; report: Report } | null;

function Stat({ label, value, icon, tone }: { label: string; value: number | null; icon: ReactNode; tone?: string }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon}
        {t(label)}
      </p>
      <p className={cn("mt-1 font-display text-3xl font-bold", tone)}>{value === null ? "–" : t(value)}</p>
    </div>
  );
}

function History_({ review }: { review: ModeratorReview }) {
  const { t } = useLanguage();
  const history = review.moderation.history;
  if (history.length === 0) return null;
  return (
    <details className="rounded-md border bg-muted/40 p-3 text-sm">
      <summary className="flex cursor-pointer items-center gap-1.5 font-medium">
        <History className="size-4" aria-hidden />
        {t("Moderation history")} ({t(history.length)})
      </summary>
      <ol className="mt-2 space-y-1.5">
        {history.map((event, i) => (
          <li key={i} className="text-xs">
            <span className="font-semibold">{t(moderationActionLabel(event.action))}</span> · {event.moderator} ·{" "}
            {t(formatDateTime(event.created_at))}
            {event.reason && <span className="block text-muted-foreground">“{event.reason}”</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function ReportCard({ report, onAction }: { report: Report; onAction: (pending: Pending) => void }) {
  const { t } = useLanguage();
  const actions = moderationActions(report);
  return (
    <article className="space-y-3 rounded-lg border bg-card p-4" data-report={report.report_id}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <Flag className="size-4 text-destructive" aria-hidden />
            <span className="font-semibold">{t(reportReasonLabel(report.reason))}</span>
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-xs font-medium",
                report.status === "open" ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {t(reportStatusLabel(report.status))}
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Reported by")} {report.reporter.full_name}
            {report.reporter.role && ` (${t(reviewRoleLabel(report.reporter.role))})`} · {t(reviewDate(report.created_at))}
          </p>
          {report.details && <p className="whitespace-pre-line break-words text-sm">“{report.details}”</p>}
        </div>
      </header>
      <div className="rounded-md border border-dashed p-1">
        <ReviewCard review={report.review} />
      </div>
      {report.review.moderation.hidden_at && (
        <p className="text-xs text-destructive">
          {t("Hidden")} · {report.review.moderation.hidden_by} · {t(formatDateTime(report.review.moderation.hidden_at))}
          {report.review.moderation.hidden_reason && <> · “{report.review.moderation.hidden_reason}”</>}
        </p>
      )}
      <History_ review={report.review} />
      <footer className="flex flex-wrap gap-2 border-t pt-3">
        {actions.canHide && (
          <Button size="sm" variant="destructive" onClick={() => onAction({ kind: "hide", report })}>
            <EyeOff />
            {t("Hide review")}
          </Button>
        )}
        {actions.canRestore && (
          <Button size="sm" variant="outline" onClick={() => onAction({ kind: "restore", report })}>
            <RotateCcw />
            {t("Restore review")}
          </Button>
        )}
        {actions.canDismiss && (
          <Button size="sm" variant="ghost" onClick={() => onAction({ kind: "dismiss", report })}>
            <Ban />
            {t("Dismiss report")}
          </Button>
        )}
      </footer>
    </article>
  );
}

const DIALOG_TEXT = {
  hide: {
    title: "Hide this review?",
    body: "The review disappears from every public page and stops counting towards ratings and badges at once. Open reports on it are marked as actioned.",
    confirm: "Hide review",
  },
  restore: {
    title: "Restore this review?",
    body: "The review becomes public again and counts towards ratings and badges at once.",
    confirm: "Restore review",
  },
  dismiss: {
    title: "Dismiss this report?",
    body: "The review stays as it is. The report is closed as dismissed.",
    confirm: "Dismiss report",
  },
} as const;

function ConfirmAction({ pending, onClose, onDone }: { pending: Pending; onClose: () => void; onDone: () => void }) {
  const { t } = useLanguage();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = pending?.kind ?? "dismiss";
  const text = DIALOG_TEXT[kind];

  async function confirm() {
    if (!pending || busy) return;
    if (kind === "hide") {
      const problem = hideReasonError(reason);
      if (problem) return setError(problem);
    }
    setBusy(true);
    setError(null);
    try {
      const id = pending.report.review.review_id;
      if (kind === "hide") await reviewApi.hide(id, reason.trim());
      else if (kind === "restore") await reviewApi.restore(id, reason.trim() || null);
      else await reviewApi.dismiss(pending.report.report_id);
      setReason("");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          setReason("");
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(text.title)}</DialogTitle>
          <DialogDescription>{t(text.body)}</DialogDescription>
        </DialogHeader>
        {kind !== "dismiss" && (
          <label className="block space-y-1.5 text-sm font-medium">
            {t(kind === "hide" ? "Reason (kept in the moderation history)" : "Note for the moderation history (optional)")}
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={REVIEW_LIMITS.hideReason * 2}
              aria-describedby="moderation-count"
              disabled={busy}
            />
            <CharacterCount id="moderation-count" text={reason} max={REVIEW_LIMITS.hideReason} />
          </label>
        )}
        <ActionError message={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button variant={kind === "hide" ? "destructive" : "default"} onClick={confirm} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t(text.confirm)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AdminReviewsPage() {
  const { t, language, setLanguage } = useLanguage();
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const filter: Filter = raw === "actioned" || raw === "dismissed" || raw === "all" ? raw : "open";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const summary = useLiveResource("review-report-summary", (signal) => reviewApi.reportSummary(signal), { pollMs: 60_000 });
  const reports = useLiveResource(`review-reports:${filter}:${page}`, (signal) => reviewApi.reports(filter, page, signal));
  const [pending, setPending] = useState<Pending>(null);
  const counts = summary.state.status === "success" ? summary.state.data : null;

  let body;
  if (reports.state.status === "loading") {
    body = (
      <div role="status" aria-label={t("Loading reports…")} className="space-y-3">
        <ReviewCardSkeleton />
        <ReviewCardSkeleton />
      </div>
    );
  } else if (reports.state.status === "error") {
    const denied = reports.state.error instanceof ApiError && reports.state.error.status === 403;
    body = denied ? (
      <Notice tone="error" icon={<ShieldAlert className="size-10" />} title={t("Moderators only")}>
        {t("This page is only available to Biponi moderators.")}
      </Notice>
    ) : (
      <ErrorNotice error={reports.state.error} onRetry={reports.reload} title="Could not load reports" />
    );
  } else if (reports.state.data.items.length === 0) {
    body = (
      <Notice icon={<Inbox className="size-10" />} title={t(filter === "open" ? "No reports waiting" : "No reports")}>
        {t(filter === "open" ? "Every reported review has been handled." : "Nothing to show for this filter.")}
      </Notice>
    );
  } else {
    const data = reports.state.data;
    body = (
      <div className="space-y-3">
        <ul className="space-y-3">
          {data.items.map((report) => (
            <li key={report.report_id}>
              <ReportCard report={report} onAction={setPending} />
            </li>
          ))}
        </ul>
        <PaginationBar
          page={data.page}
          pages={data.pages}
          pageSize={data.page_size}
          total={data.total}
          onPage={(next) => setParams({ ...(filter !== "open" ? { status: filter } : {}), page: String(next) })}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-5" aria-hidden />
          </span>
          <span className="font-display text-xl font-bold">{t("Biponi")}</span>
          <span className="hidden text-sm text-muted-foreground sm:inline">· {t("Review moderation")}</span>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setLanguage(language === "bn" ? "en" : "bn")}>
              {language === "bn" ? "English" : "বাংলা"}
            </Button>
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">{t("Review moderation")}</h1>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-live="polite">
          <Stat label="Total reports" value={counts?.total ?? null} icon={<Flag className="size-3.5" />} />
          <Stat label="Pending" value={counts?.open ?? null} icon={<Inbox className="size-3.5" />} tone="text-amber-700 dark:text-amber-300" />
          <Stat label="Actioned" value={counts?.actioned ?? null} icon={<CheckCircle2 className="size-3.5" />} />
          <Stat label="Dismissed" value={counts?.dismissed ?? null} icon={<Ban className="size-3.5" />} />
        </div>
        {counts && (
          <p className="text-xs text-muted-foreground">{t(`Hidden reviews: ${counts.hidden_reviews}`)}</p>
        )}
        <StatusChips
          label="Report status"
          options={REPORT_STATUS_OPTIONS}
          value={filter}
          onChange={(value) => setParams(value && value !== "open" ? { status: value } : {}, { replace: true })}
        />
        {body}
      </main>
      <ConfirmAction
        pending={pending}
        onClose={() => setPending(null)}
        onDone={() => {
          setPending(null);
          reports.refresh();
          summary.refresh();
        }}
      />
    </div>
  );
}
