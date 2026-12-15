import { BadgeCheck, Star, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatTaka } from "../../lib/marketplace-query";
import { jobStatusInfo, vehicleLabel, verificationLabel } from "../../lib/transport-format";
import { DeliveryStages, StageHeadline } from "../transport/DeliveryStages";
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
            <Star className="size-3 fill-current text-warning" />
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
 * Live delivery status from the transport API: who is driving, the agreed fare and the stage
 * the delivery is in. With a job detail, every stage shows when the driver reported it.
 */
export function DeliveryStatus({ job, showDriver = true }: { job: TransportJob | TransportJobDetail; showDriver?: boolean }) {
  const { t } = useLanguage();
  const live = job.status === "assigned" || job.status === "in_progress" || job.status === "completed";
  const detail = "progress" in job;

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
      {live && <StageHeadline job={job} />}
      {detail && (live || job.status === "cancelled") && (
        <DeliveryStages job={{ ...job, progress: job.progress }} />
      )}
    </div>
  );
}
