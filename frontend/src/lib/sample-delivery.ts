import type { SampleDeliveryStage } from "./trade-types";

/** The stages of a sample delivery by a company-provided driver, in order (migration 017). */
export const SAMPLE_STAGES: { stage: SampleDeliveryStage; label: string }[] = [
  { stage: "assigned", label: "Driver assigned" },
  { stage: "picked_up", label: "Picked up" },
  { stage: "in_transit", label: "In transit" },
  { stage: "delivered", label: "Delivered" },
];
