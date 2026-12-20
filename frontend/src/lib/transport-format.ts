// Pure helpers for the transport screens: labels, milestone steps, validation and map
// wording. Every returned string is an English translation key for t(). Fares shown in
// forms are checked here only for quick feedback: the server validates everything again.

import { paymentNotificationTarget } from "./payment-format";
import { addDays, dhakaToday, toHundredths } from "./trade-format";
import { TRANSPORT_LIMITS } from "./transport-types";
import { reviewNotificationTarget } from "./review-format";
import type {
  DeliveryMap,
  DriverBlocker,
  DriverPaymentMode,
  JobStatus,
  LatLng,
  NextProgressPct,
  Notification,
  ProgressEntry,
  ProgressPct,
  TransportOfferBody,
  TransportRequestBody,
  VehicleType,
} from "./transport-types";
import type { SellingUnit } from "./marketplace-types";
import { DRIVER_ACTIONS } from "./delivery-stages";

export const VEHICLE_TYPES: readonly VehicleType[] = ["pickup", "mini_truck", "truck", "van"];

const VEHICLE_LABELS: Record<VehicleType, string> = {
  pickup: "Pickup",
  mini_truck: "Mini truck",
  truck: "Truck",
  van: "Van",
};

export const vehicleLabel = (vehicle: VehicleType | null | undefined): string =>
  vehicle ? VEHICLE_LABELS[vehicle] : "Any vehicle";

/**
 * The recorded delivery milestones (0 is recorded when the driver is assigned; 10 needs
 * migration 008, and a database without it simply never records it). See delivery-stages.ts
 * for the stages people see, including "Heading to pickup", which has no milestone.
 */
export const PROGRESS_STEPS: readonly { pct: ProgressPct; label: string }[] = [
  { pct: 0, label: "Assigned" },
  { pct: 10, label: "Arrived at pickup" },
  { pct: 25, label: "Harvest picked up" },
  { pct: 50, label: "Heading to buyer" },
  { pct: 75, label: "Arrived at destination" },
  { pct: 100, label: "Delivered" },
];

export function progressLabel(pct: number | null | undefined): string {
  return PROGRESS_STEPS.find((step) => step.pct === pct)?.label ?? "Not started";
}

/** Each milestone with the time it was reported (null: not reached yet). */
export function milestoneTimeline(progress: readonly ProgressEntry[]): { pct: ProgressPct; label: string; reportedAt: string | null; note: string | null }[] {
  const byPct = new Map(progress.map((entry) => [entry.progress_pct, entry]));
  return PROGRESS_STEPS.map((step) => ({
    pct: step.pct,
    label: step.label,
    reportedAt: byPct.get(step.pct)?.reported_at ?? null,
    note: byPct.get(step.pct)?.note ?? null,
  }));
}

/** What a driver's progress button should say for the next milestone (what they just did). */
export function nextStepAction(next: NextProgressPct | null): string | null {
  if (next === null) return null;
  return DRIVER_ACTIONS[next] ?? progressLabel(next);
}

const JOB_STATUS: Record<JobStatus, { label: string; tone: "neutral" | "active" | "success" | "warning" | "danger" }> = {
  open: { label: "Looking for a driver", tone: "active" },
  assigned: { label: "Driver assigned", tone: "success" },
  in_progress: { label: "Delivery under way", tone: "active" },
  completed: { label: "Delivered", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
};

export const jobStatusInfo = (status: JobStatus) => JOB_STATUS[status] ?? { label: status, tone: "neutral" as const };

const BLOCKERS: Record<DriverBlocker, string> = {
  profile: "Create your driver profile.",
  verification: "Your account is not allowed to take work. Contact Biponi support.",
  availability: "You are set as unavailable.",
  vehicle_type: "Add your vehicle type.",
  vehicle_reg_no: "Add your vehicle registration number.",
  capacity_kg: "Add your vehicle's carrying capacity.",
};

export const blockerText = (blocker: DriverBlocker): string => BLOCKERS[blocker] ?? blocker;

const VERIFICATION: Record<string, string> = {
  pending: "Verification pending",
  verified: "Verified driver",
  rejected: "Verification rejected",
  suspended: "Suspended",
};

export const verificationLabel = (status: string): string => VERIFICATION[status] ?? status;

/** "500 kg" for the load to carry (always kilograms, whatever the crop's selling unit). */
export const loadText = (kg: string | null | undefined): string =>
  kg ? `${Number(kg).toLocaleString("en-US", { maximumFractionDigits: 2 })} kg` : "Load not stated";

/** The map's honest caption: no road routing is configured. */
export function mapCaption(map: DeliveryMap): string[] {
  const lines: string[] = [];
  if (map.straight_line_km !== null) lines.push(`Straight-line distance: ${map.straight_line_km} km (not a road route)`);
  if (map.pickup?.precision === "area" || map.destination?.precision === "area") {
    lines.push("Points marked as area show the union, not the exact address.");
  }
  if (!map.pickup && !map.destination) lines.push("No stored location for this delivery yet.");
  return lines;
}

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------
export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateFare(fare: string): Validated<string> {
  const cents = toHundredths(fare.trim());
  if (cents === null) return { ok: false, error: "Enter a fare in taka, with at most two decimal places." };
  const min = toHundredths(TRANSPORT_LIMITS.minFare) ?? 100n;
  const max = toHundredths(TRANSPORT_LIMITS.maxFare) ?? 100000000n;
  if (cents < min || cents > max) return { ok: false, error: "The fare must be between ৳1 and ৳10,00,000." };
  return { ok: true, value: fare.trim() };
}

function cleanText(value: string | undefined, limit: number, what: string): Validated<string | null> {
  const cleaned = (value ?? "").trim();
  if (cleaned.length > limit) return { ok: false, error: `The ${what} can be at most ${limit} characters.` };
  return { ok: true, value: cleaned || null };
}

function checkDates(pickup: string, delivery: string, today: string): string | null {
  const last = addDays(today, TRANSPORT_LIMITS.maxScheduleDays);
  if (!pickup || !delivery) return "Choose the pickup and delivery dates.";
  if (pickup < today || pickup > last || delivery < today || delivery > last) {
    return "Choose dates between today and 90 days from now.";
  }
  if (delivery < pickup) return "The delivery date cannot be before the pickup date.";
  return null;
}

export interface TransportRequestForm {
  pickupDate: string;
  deliveryDate: string;
  vehicle: VehicleType | "";
  loadKg: string;
  conditions: string;
  driver_payment_mode : DriverPaymentMode
}

export function validateTransportRequest(
  form: TransportRequestForm,
  unit: SellingUnit,
  today: string = dhakaToday(),
): Validated<TransportRequestBody> {
  const dateError = checkDates(form.pickupDate, form.deliveryDate, today);
  if (dateError) return { ok: false, error: dateError };
  let load: string | null = null;
  if (form.loadKg.trim()) {
    const cents = toHundredths(form.loadKg.trim());
    if (cents === null || cents <= 0n) return { ok: false, error: "Enter the load weight in kg (more than 0)." };
    load = form.loadKg.trim();
  } else if (unit === "piece") {
    return { ok: false, error: "Enter the estimated load weight in kg for crops sold by the piece." };
  }
  const conditions = cleanText(form.conditions, TRANSPORT_LIMITS.maxConditions, "conditions");
  if (!conditions.ok) return conditions;
  return {
    ok: true,
    value: {
      pickup_date: form.pickupDate,
      expected_delivery_date: form.deliveryDate,
      required_vehicle_type: form.vehicle || null,
      estimated_load_kg: load,
      conditions: conditions.value,
      driver_payment_mode: form.driver_payment_mode
    },
  };
}

export interface FareForm {
  fare: string;
  pickupDate: string;
  deliveryDate: string;
  conditions: string;
}

export function validateFareOffer(form: FareForm, today: string = dhakaToday()): Validated<TransportOfferBody> {
  const fare = validateFare(form.fare);
  if (!fare.ok) return fare;
  if (form.pickupDate || form.deliveryDate) {
    const dateError = checkDates(form.pickupDate || form.deliveryDate, form.deliveryDate || form.pickupDate, today);
    if (dateError) return { ok: false, error: dateError };
  }
  const conditions = cleanText(form.conditions, TRANSPORT_LIMITS.maxConditions, "conditions");
  if (!conditions.ok) return conditions;
  return {
    ok: true,
    value: {
      fare: fare.value,
      pickup_date: form.pickupDate || null,
      expected_delivery_date: form.deliveryDate || null,
      conditions: conditions.value,
    },
  };
}

export function validateProgressNote(note: string): Validated<string | null> {
  return cleanText(note, TRANSPORT_LIMITS.maxNote, "note");
}

export function validateCancelTransport(reason: string, required = false): Validated<string | null> {
  const cleaned = reason.trim();
  if (!cleaned && required) return { ok: false, error: "Tell the buyer why you are releasing this delivery." };
  if (!cleaned) return { ok: true, value: null };
  if (cleaned.length < TRANSPORT_LIMITS.minReason || cleaned.length > TRANSPORT_LIMITS.maxReason) {
    return { ok: false, error: "The reason must be 3 to 500 characters." };
  }
  return { ok: true, value: cleaned };
}

/** The buyer's 6-digit handover code, as the driver types it ("123 456" is fine). */
export function validateHandoverCode(raw: string): Validated<string> {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^[0-9]{6}$/.test(digits)) return { ok: false, error: "Enter the buyer's 6-digit handover code." };
  return { ok: true, value: digits };
}

/** How the handover was proven, in words for every role. */
export const HANDOVER_METHODS: Record<"code" | "buyer" | "cash", string> = {
  code: "The driver entered the buyer's handover code",
  buyer: "The buyer confirmed receipt in the app",
  cash: "Cash on delivery was collected with the buyer's code",
};

/** A browser position is used only when it is inside Bangladesh (same box as the server). */
export function inBangladesh(lat: number, lng: number): boolean {
  const [minLat, maxLat] = TRANSPORT_LIMITS.bdLat;
  const [minLng, maxLng] = TRANSPORT_LIMITS.bdLng;
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
}

/** Driver dashboard tabs. */
export const DRIVER_TABS = [
  { value: "requests", label: "Available requests" },
  { value: "offers", label: "My offers" },
  { value: "assigned", label: "Assigned" },
  { value: "in_progress", label: "Active" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export type DriverTab = (typeof DRIVER_TABS)[number]["value"];

export function isDriverTab(value: string | null): value is DriverTab {
  return DRIVER_TABS.some((tab) => tab.value === value);
}

// ---------------------------------------------------------------------------
// links and the browser's position
// ---------------------------------------------------------------------------
export const jobPath = (jobId: string) => `/transport/${encodeURIComponent(jobId)}`;

/**
 * Where a notification leads (only references the app knows how to open). With the reader's
 * role, payment, wallet and order notifications link too (see paymentNotificationTarget).
 */
export function notificationTarget(note: Pick<Notification, "ref_type" | "ref_id">, role?: string | null): string | null {
  if (note.ref_type === "transport_job" && note.ref_id) return jobPath(note.ref_id);
  // Group Deals: invitations, requests and approvals open the group.
  if (note.ref_type === "group_sell" && note.ref_id) return `/group-deals/sell/${encodeURIComponent(note.ref_id)}`;
  if (note.ref_type === "group_buy" && note.ref_id) return `/group-deals/buy/${encodeURIComponent(note.ref_id)}`;
  // A district agent answered the farmer's help request: open their help page.
  if (note.ref_type === "farmer_message") return role === "agent" ? "/agent/messages" : "/help";
  // Payments (migration 009): orders, wallet, withdrawals and the admin finance console.
  const payment = paymentNotificationTarget(note, role);
  if (payment) return payment;
  // Milestone 7: new reviews and responses open the review; badge changes open the reputation page.
  return reviewNotificationTarget(note);
}

/** The browser's current position, only when the driver allows it and it is in Bangladesh. */
export function currentPosition(): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This device cannot share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!inBangladesh(coords.latitude, coords.longitude)) reject(new Error("This location is outside Bangladesh."));
        else resolve({ lat: Number(coords.latitude.toFixed(6)), lng: Number(coords.longitude.toFixed(6)) });
      },
      () => reject(new Error("Location permission was not given.")),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}
