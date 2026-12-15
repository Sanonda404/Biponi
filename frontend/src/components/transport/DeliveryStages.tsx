import { Check, Minus } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../../lib/trade-format";
import { currentStage, stageFraction, stageLabel, stageSteps } from "../../lib/delivery-stages";
import type { JobStatus, ProgressEntry } from "../../lib/transport-types";

interface StageSource {
  status: JobStatus | string;
  progress_pct: number | null;
  started_at?: string | null;
  progress?: readonly ProgressEntry[];
}

/** "Heading to buyer" with a bar underneath: the one-line answer to "where is my harvest?". */
export function StageHeadline({ job, className }: { job: StageSource; className?: string }) {
  const { t } = useLanguage();
  const stage = currentStage(job.status, job.progress_pct);
  const fraction = stageFraction(stage);
  return (
    <div className={cn("space-y-2", className)}>
      <p className="font-display text-lg font-semibold leading-tight">{t(stageLabel(stage))}</p>
      <div
        role="progressbar"
        aria-label={t("Delivery progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        aria-valuetext={t(stageLabel(stage))}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-[var(--ease-out-soft)] motion-reduce:transition-none"
          style={{ transform: `scaleX(${Math.max(fraction, 0.04)})` }}
        />
      </div>
    </div>
  );
}

/**
 * Every stage of the delivery, top to bottom, with the time the backend recorded it. The
 * current stage is marked; a stage passed without a record shows a dash, never a made-up time.
 */
export function DeliveryStages({ job, compact = false }: { job: StageSource; compact?: boolean }) {
  const { t } = useLanguage();
  const steps = stageSteps(job);
  return (
    <ol aria-label={t("Delivery stages")} className="relative space-y-0">
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        const passed = step.state === "done" || step.state === "skipped";
        return (
          <li key={step.id} className="relative flex gap-3 pb-3 last:pb-0" aria-current={step.state === "current" ? "step" : undefined}>
            {!last && (
              <span
                aria-hidden
                className={cn(
                  "absolute left-[0.6875rem] top-6 h-[calc(100%-1.25rem)] w-0.5 rounded-full transition-colors duration-300",
                  passed ? "bg-primary" : "bg-border",
                )}
              />
            )}
            <span
              aria-hidden
              className={cn(
                "relative z-10 mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-300",
                step.state === "done" && "border-primary bg-primary text-primary-foreground",
                step.state === "skipped" && "border-primary/50 bg-card text-primary/70",
                step.state === "current" && "border-primary bg-card",
                step.state === "upcoming" && "border-border bg-card",
              )}
            >
              {step.state === "done" && <Check className="size-3.5" strokeWidth={3} />}
              {step.state === "skipped" && <Minus className="size-3.5" />}
              {step.state === "current" && (
                <>
                  <span className="absolute inset-0 rounded-full bg-primary/25 motion-safe:animate-ping" />
                  <span className="size-2.5 rounded-full bg-primary" />
                </>
              )}
            </span>
            <div className={cn("min-w-0 pt-0.5", compact ? "text-xs" : "text-sm")}>
              <p
                className={cn(
                  "leading-5",
                  step.state === "current" ? "font-semibold text-foreground" : passed ? "font-medium" : "text-muted-foreground",
                )}
              >
                {t(step.label)}
                <span className="sr-only">
                  {" "}
                  ({t(step.state === "current" ? "now" : passed ? "done" : "not yet")})
                </span>
              </p>
              {step.at && step.state !== "upcoming" && (
                <p className="text-xs text-muted-foreground tabular">{t(formatDateTime(step.at))}</p>
              )}
              {!compact && step.note && <p className="mt-0.5 text-xs text-muted-foreground">“{step.note}”</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
