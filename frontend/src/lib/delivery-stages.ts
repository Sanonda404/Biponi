// The delivery as the people involved think of it: named stages, not percentages.
//
// The backend records milestones (0, 10, 25, 50, 75, 100) and the job status; this maps them
// onto the stages the buyer, farmer and driver see. "Heading to pickup" has no milestone of
// its own: it is a started delivery (status in_progress) that has not reached the pickup yet.
// Every time shown comes from the backend (a milestone's reported_at, or started_at): nothing
// is estimated or invented here. Strings are English translation keys for t().
import type { JobStatus, NextProgressPct, ProgressEntry } from "./transport-types";

export type StageId =
  | "assigned"
  | "heading_pickup"
  | "at_pickup"
  | "picked_up"
  | "heading_buyer"
  | "arrived"
  | "delivered";

export interface StageDef {
  id: StageId;
  label: string;
  /** The milestone that records this stage (null: derived from the job status). */
  pct: number | null;
}

export const DELIVERY_STAGES: readonly StageDef[] = [
  { id: "assigned", label: "Driver assigned", pct: 0 },
  { id: "heading_pickup", label: "Heading to pickup", pct: null },
  { id: "at_pickup", label: "Arrived at pickup", pct: 10 },
  { id: "picked_up", label: "Harvest picked up", pct: 25 },
  { id: "heading_buyer", label: "Heading to buyer", pct: 50 },
  { id: "arrived", label: "Arrived at destination", pct: 75 },
  { id: "delivered", label: "Delivered", pct: 100 },
];

/** The stage a delivery is in, or null when no driver is on it (open or cancelled). */
export function currentStage(status: JobStatus | string, pct: number | null | undefined): StageId | null {
  if (status === "completed") return "delivered";
  if (status === "assigned") return "assigned";
  if (status !== "in_progress") return null;
  const reached = pct ?? 0;
  if (reached >= 100) return "delivered";
  if (reached >= 75) return "arrived";
  if (reached >= 50) return "heading_buyer";
  if (reached >= 25) return "picked_up";
  if (reached >= 10) return "at_pickup";
  return "heading_pickup";
}

export const stageLabel = (id: StageId | null): string =>
  DELIVERY_STAGES.find((stage) => stage.id === id)?.label ?? "Waiting for a driver";

export type StepState = "done" | "current" | "upcoming" | "skipped";

export interface StageStep extends StageDef {
  state: StepState;
  /** When the backend recorded it (null: not reached, or no record). */
  at: string | null;
  note: string | null;
}

/** Highest milestone reached, from the job or its recorded progress. */
function reachedPct(pct: number | null | undefined, progress: readonly ProgressEntry[]): number | null {
  const recorded = progress.length ? Math.max(...progress.map((entry) => entry.progress_pct)) : null;
  if (pct === null || pct === undefined) return recorded;
  return recorded === null ? pct : Math.max(pct, recorded);
}

/**
 * Every stage with its state and recorded time. A stage passed without a record of its own
 * (a delivery started before "Arrived at pickup" existed) is "skipped": shown as passed,
 * with no time, rather than given one it never had.
 */
export function stageSteps(job: {
  status: JobStatus | string;
  progress_pct: number | null;
  started_at?: string | null;
  progress?: readonly ProgressEntry[];
}): StageStep[] {
  const progress = job.progress ?? [];
  const byPct = new Map(progress.map((entry) => [entry.progress_pct as number, entry]));
  const reached = reachedPct(job.progress_pct, progress);
  const cancelled = job.status === "cancelled";
  // How far it got. A cancelled delivery keeps what it reached; nothing is "current" then.
  let stage: StageId | null;
  if (!cancelled) stage = currentStage(job.status, reached);
  else if (reached === null) stage = null;
  else if (reached === 0) stage = job.started_at ? "heading_pickup" : "assigned";
  else stage = currentStage("in_progress", reached);
  const upTo = DELIVERY_STAGES.findIndex((s) => s.id === stage);

  return DELIVERY_STAGES.map((def, index) => {
    const entry = def.pct !== null ? byPct.get(def.pct) : undefined;
    const at = entry?.reported_at ?? (def.id === "heading_pickup" ? job.started_at ?? null : null);
    let state: StepState = "upcoming";
    if (job.status === "completed" || index < upTo) state = "done";
    else if (index === upTo) state = cancelled ? "done" : "current";
    if (state === "done" && def.pct !== null && progress.length > 0 && !entry) state = "skipped";
    return { ...def, state, at, note: entry?.note ?? null };
  });
}

/** 0..1 along the stages, for a progress bar (delivered is 1). */
export function stageFraction(id: StageId | null): number {
  if (id === null) return 0;
  const index = DELIVERY_STAGES.findIndex((stage) => stage.id === id);
  return index / (DELIVERY_STAGES.length - 1);
}

/**
 * The assigned driver's next action for a delivery in a list (the job page has the button).
 * Milestones follow the backend order; "Arrived at pickup" (10) is assumed available, as on
 * every database since migration 008.
 */
export function nextDriverStep(status: JobStatus | string, pct: number | null | undefined): string | null {
  if (status === "assigned") return "Start delivery";
  if (status !== "in_progress") return null;
  const reached = pct ?? 0;
  const next = ([10, 25, 50, 75, 100] as const).find((step) => step > reached);
  return next === undefined ? null : DRIVER_ACTIONS[next];
}

/** The driver's button for the next milestone, in words that match what they just did. */
export const DRIVER_ACTIONS: Record<NextProgressPct, string> = {
  10: "I have arrived at the pickup",
  25: "Harvest picked up",
  50: "Heading to the buyer",
  75: "Arrived at the destination",
  100: "Mark as delivered",
};
