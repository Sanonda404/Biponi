import { useRef, useState, type FormEvent } from "react";
import { Ban, Loader2, MapPin, Navigation, PlayCircle } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ActionError } from "../trade/TradeBits";
import { currentPosition, nextStepAction, progressLabel, validateCancelTransport, validateProgressNote } from "../../lib/transport-format";
import { transportApi } from "../../lib/transport-api";
import type { LatLng, TransportJobDetail } from "../../lib/transport-types";
import { useJobAction } from "../../hooks/use-job-action";

const field = "mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm";

/** Assigned driver: start, then report each milestone in turn (with an optional position). */
function DriverProgress({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run, setError } = useJobAction(onChange);
  const [note, setNote] = useState("");
  const [shareLocation, setShareLocation] = useState(true);
  // Finding the position can take seconds; the form stays locked meanwhile (no second report).
  const [locating, setLocating] = useState(false);
  const locatingRef = useRef(false);
  const next = job.permissions.next_progress_pct;

  async function report(event: FormEvent) {
    event.preventDefault();
    if (next === null || busy || locatingRef.current) return;
    const checked = validateProgressNote(note);
    if (!checked.ok) {
      setError(checked.error);
      return;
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
    if (await run(() => transportApi.reportProgress(job.job_id, { progress_pct: next, note: checked.value, ...(position ?? {}) }))) {
      setNote("");
    }
  }

  if (job.permissions.can_start) {
    return (
      <div className="space-y-2">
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
        <h3 className="font-semibold">{t("Update delivery progress")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("Next step")}: {t(progressLabel(next))}
        </p>
      </div>
      <label className="block text-xs font-medium">
        {t("Note (optional)")}
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} />
        <Navigation className="size-4 text-primary" />
        {t("Share my current location with this update")}
      </label>
      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={busy || locating}>
        {busy || locating ? <Loader2 className="animate-spin" /> : <MapPin />}
        {t(nextStepAction(next) ?? "")}
      </Button>
      <ActionError message={error} />
    </form>
  );
}

function CancelTransport({ job, onChange }: { job: TransportJobDetail; onChange: (job: TransportJobDetail) => void }) {
  const { t } = useLanguage();
  const { busy, error, run, setError } = useJobAction(onChange);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!job.permissions.can_cancel) return null;
  return (
    <div className="space-y-2">
      {!open ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Ban />
          {t(job.my_relation === "driver" ? "Release this delivery" : "Cancel transport request")}
        </Button>
      ) : (
        <form
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const checked = validateCancelTransport(reason);
            if (!checked.ok) return setError(checked.error);
            void run(() => transportApi.cancelJob(job.job_id, checked.value));
          }}
        >
          <label className="block text-xs font-medium">
            {t("Reason (optional)")}
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={field} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Ban />}
              {t("Confirm cancellation")}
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
      <DriverProgress job={job} onChange={onChange} />
      <CancelTransport job={job} onChange={onChange} />
    </div>
  );
}
