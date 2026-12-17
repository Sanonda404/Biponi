import { useRef, useState, type FormEvent } from "react";
import { Ban, CheckCircle2, KeyRound, Loader2, MapPin, Navigation, PackageCheck, PlayCircle } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ActionError } from "../trade/TradeBits";
import {
  HANDOVER_METHODS,
  currentPosition,
  nextStepAction,
  progressLabel,
  validateCancelTransport,
  validateHandoverCode,
  validateProgressNote,
} from "../../lib/transport-format";
import { formatDateTime } from "../../lib/trade-format";
import { transportApi } from "../../lib/transport-api";
import type { LatLng, TransportJobDetail } from "../../lib/transport-types";
import { useJobAction } from "../../hooks/use-job-action";

const field = "mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm";

/** Assigned driver: start, then report each milestone in turn (with an optional position).
 * "Delivered" needs proof of handover: the buyer's code, unless the buyer already confirmed. */
function DriverProgress({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run, setError } = useJobAction(onChange);
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [shareLocation, setShareLocation] = useState(true);
  // Finding the position can take seconds; the form stays locked meanwhile (no second report).
  const [locating, setLocating] = useState(false);
  const locatingRef = useRef(false);
  const next = job.permissions.next_progress_pct;
  const handover = job.handover ?? null;
  const needsCode = next === 100 && handover !== null && handover.confirmed_at === null;

  async function report(event: FormEvent) {
    event.preventDefault();
    if (next === null || busy || locatingRef.current) return;
    const checked = validateProgressNote(note);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    let handoverCode: string | null = null;
    if (needsCode) {
      const typed = validateHandoverCode(code);
      if (!typed.ok) {
        setError(typed.error);
        return;
      }
      handoverCode = typed.value;
    }
    let position: LatLng | null = null;
    if (shareLocation) {
      locatingRef.current = true;
      setLocating(true);
      try {
        position = await currentPosition();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Location is not available.");
        return;
      } finally {
        locatingRef.current = false;
        setLocating(false);
      }
    }
    const body = { progress_pct: next, note: checked.value, ...(position ?? {}), ...(handoverCode ? { handover_code: handoverCode } : {}) };
    if (await run(() => transportApi.reportProgress(job.job_id, body))) {
      setNote("");
      setCode("");
    }
  }

  if (job.permissions.can_start) {
    return (
      <div className="space-y-2 rounded-xl border border-primary/30 bg-secondary/40 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">{t("Your next step")}</p>
        <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => run(() => transportApi.startDelivery(job.job_id))}>
          {busy ? <Loader2 className="animate-spin" /> : <PlayCircle />}
          {t("Start delivery")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("Start when you set off for the pickup.")}</p>
        <ActionError message={error} />
      </div>
    );
  }
  if (!job.permissions.can_update_progress || next === null) return null;
  return (
    <form onSubmit={report} className="space-y-3 rounded-xl border border-primary/30 bg-secondary/40 p-4" noValidate>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">{t("Your next step")}</p>
        <h3 className="font-semibold">{t(progressLabel(next))}</h3>
      </div>
      {next === 100 && handover?.confirmed_at && handover.method && (
        <p className="flex items-start gap-2 rounded-lg bg-card p-2 text-sm">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          {t(HANDOVER_METHODS[handover.method])}
        </p>
      )}
      {needsCode && (
        <label className="block text-xs font-medium">
          <span className="flex items-center gap-1.5">
            <KeyRound className="size-3.5 text-primary" aria-hidden />
            {t("Buyer's handover code")}
          </span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            placeholder="123456"
            className={`${field} max-w-40 font-mono text-lg tracking-[0.3em]`}
            aria-describedby={`handover-help-${job.job_id}`}
          />
          <span id={`handover-help-${job.job_id}`} className="mt-1 block font-normal text-muted-foreground">
            {t("Ask the buyer for it after they have received and checked the harvest.")}
            {handover && handover.attempts_left < 5 && ` ${t("Attempts left")}: ${t(String(handover.attempts_left))}`}
          </span>
        </label>
      )}
      <label className="block text-xs font-medium">
        {t("Note (optional)")}
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} />
        <Navigation className="size-4 text-primary" />
        {t("Share my current location with this update")}
      </label>
      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={busy || locating || (needsCode && handover?.attempts_left === 0)}>
        {busy || locating ? <Loader2 className="animate-spin" /> : <MapPin />}
        {t(nextStepAction(next) ?? "")}
      </Button>
      <ActionError message={error} />
    </form>
  );
}

/** The handover for the buyer (their code and "I received it"), the farmer and the driver. */
function HandoverPanel({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run } = useJobAction(onChange);
  const [confirming, setConfirming] = useState(false);
  const handover = job.handover;
  if (!handover) return null;

  if (handover.confirmed_at) {
    return (
      <div role="status" className="flex items-start gap-2 rounded-lg border bg-card p-3 text-sm">
        <PackageCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div>
          <p className="font-medium">{t("Handover confirmed")}</p>
          <p className="text-xs text-muted-foreground">
            {handover.method ? t(HANDOVER_METHODS[handover.method]) : null} · {t(formatDateTime(handover.confirmed_at))}
          </p>
        </div>
      </div>
    );
  }
  if (job.my_relation !== "buyer" || !handover.code) return null;
  return (
    <section aria-label={t("Handover code")} className="space-y-3 rounded-xl border border-primary/30 bg-secondary/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">{t("Your handover code")}</p>
          <p className="font-mono text-3xl font-bold tracking-[0.3em] tabular">{handover.code}</p>
        </div>
        <KeyRound className="size-8 text-primary/60" aria-hidden />
      </div>
      <p className="text-sm text-muted-foreground">
        {t("Give this code to the driver only after you have received and checked the harvest. It completes the delivery and releases the payment.")}
      </p>
      {handover.can_buyer_confirm && (
        <div className="space-y-2 border-t pt-3">
          {!confirming ? (
            <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
              <PackageCheck />
              {t("I received the harvest")}
            </Button>
          ) : (
            <div className="space-y-2 rounded-lg border bg-card p-3">
              <p className="text-sm">{t("Confirm only if the harvest is in your hands. The driver can then complete the delivery without the code.")}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy} onClick={() => run(() => transportApi.confirmReceipt(job.job_id))}>
                  {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
                  {t("Yes, I received it")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
                  {t("Not yet")}
                </Button>
              </div>
            </div>
          )}
          <ActionError message={error} />
        </div>
      )}
    </section>
  );
}

function CancelTransport({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run, setError } = useJobAction(onChange);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!job.permissions.can_cancel) return null;
  const isDriver = job.my_relation === "driver";
  const needsReason = Boolean(job.permissions.cancel_needs_reason);
  return (
    <div className="space-y-2">
      {!open ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Ban />
          {t(isDriver ? "Release this delivery" : "Cancel transport request")}
        </Button>
      ) : (
        <form
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const checked = validateCancelTransport(reason, needsReason);
            if (!checked.ok) return setError(checked.error);
            void run(() => transportApi.cancelJob(job.job_id, checked.value));
          }}
        >
          {isDriver && (
            <p className="text-xs text-muted-foreground">
              {t("You can release a delivery until the harvest is picked up. The buyer is told and can book another driver.")}
            </p>
          )}
          <label className="block text-xs font-medium">
            {t(needsReason ? "Reason (required)" : "Reason (optional)")}
            <input value={reason} maxLength={500} required={needsReason} onChange={(e) => setReason(e.target.value)} className={field} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Ban />}
              {t(isDriver ? "Release delivery" : "Confirm cancellation")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t("Keep it")}
            </Button>
          </div>
        </form>
      )}
      <ActionError message={error} />
    </div>
  );
}

export function DeliveryActions({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  return (
    <div className="space-y-3">
      <HandoverPanel job={job} onChange={onChange} />
      <DriverProgress job={job} onChange={onChange} />
      <CancelTransport job={job} onChange={onChange} />
    </div>
  );
}
