import { BadgeCheck, CheckCircle2, Circle, Star, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatTaka } from "../../lib/marketplace-query";
import { formatDateTime } from "../../lib/trade-format";
import {
  PROGRESS_STEPS,
  jobStatusInfo,
  milestoneTimeline,
  progressLabel,
  vehicleLabel,
  verificationLabel,
} from "../../lib/transport-format";
import type { DriverPublic, TransportJob, TransportJobDetail } from "../../lib/transport-types";

const TONES = {
  neutral: "bg-muted text-muted-foreground",
  active: "bg-secondary text-secondary-foreground",
  success: "bg-primary text-primary-foreground",
  warning: "bg-accent text-accent-foreground",
  danger: "bg-destructive/10 text-destructive",
} as const;

export function JobStatusBadge({ status }: { status: TransportJob["status"] }) {
  const { t } = useLanguage();
  const info = jobStatusInfo(status);
  return (
    <span className={cn("inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold", TONES[info.tone])}>
      {t(info.label)}
    </span>
  );
}

/** A driver's public details: name, verification, rating and vehicle. */
export function DriverLine({ driver }: { driver: DriverPublic }) {
  const { t } = useLanguage();
  const rating = driver.avg_rating ? Number(driver.avg_rating) : null;
  return (
    <div className="space-y-0.5 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Truck className="size-4 text-primary" />
        <span className="font-semibold">{driver.full_name}</span>
        {driver.verification_status === "verified" && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
            <BadgeCheck className="size-3.5" />
            {t(verificationLabel(driver.verification_status))}
          </span>
        )}
        {rating !== null && Number.isFinite(rating) && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Star className="size-3 fill-current text-amber-500" />
            {t(rating.toFixed(1))}
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(vehicleLabel(driver.vehicle_type))}
        {driver.vehicle_reg_no ? ` · ${driver.vehicle_reg_no}` : ""}
        {driver.capacity_kg ? ` · ${t(`up to ${Number(driver.capacity_kg).toLocaleString("en-US")} kg`)}` : ""}
      </p>
    </div>
  );
}

/**
 * Live delivery status from the transport API: who is driving, the agreed fare and how
 * far the delivery has come (0, 25, 50, 75, 100%). With a job detail, each reached
 * milestone shows when the driver reported it.
 */
export function DeliveryStatus({ job, showDriver = true }: { job: TransportJob | TransportJobDetail; showDriver?: boolean }) {
  const { t } = useLanguage();
  const progress = job.progress_pct ?? null;
  const timeline = "progress" in job ? milestoneTimeline(job.progress) : null;
  const live = job.status === "assigned" || job.status === "in_progress" || job.status === "completed";

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <JobStatusBadge status={job.status} />
        {job.agreed_fare && live && (
          <span className="font-semibold text-primary">
            {t("Agreed fare")}: {t(formatTaka(job.agreed_fare))}
          </span>
        )}
      </div>
      {showDriver && job.driver && <DriverLine driver={job.driver} />}
      {live && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">{t(progressLabel(progress))}</span>
            <span className="text-muted-foreground">{t(`${progress ?? 0}%`)}</span>
          </div>
          <progress
            aria-label={t("Delivery progress")}
            value={progress ?? 0}
            max={100}
            className="h-2 w-full overflow-hidden rounded-full accent-primary"
          />
          <ol className="grid grid-cols-5 gap-1 text-[11px]" aria-label={t("Delivery milestones")}>
            {(timeline ?? PROGRESS_STEPS.map((s) => ({ ...s, reportedAt: null, note: null }))).map((step) => {
              const reached = progress !== null && step.pct <= progress;
              return (
                <li key={step.pct} className="flex flex-col items-center gap-0.5 text-center" aria-current={step.pct === progress ? "step" : undefined}>
                  {reached ? <CheckCircle2 className="size-4 text-primary" /> : <Circle className="size-4 text-muted-foreground" />}
                  <span className={reached ? "font-medium" : "text-muted-foreground"}>{t(step.label)}</span>
                  {step.reportedAt && <span className="text-muted-foreground">{t(formatDateTime(step.reportedAt))}</span>}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
