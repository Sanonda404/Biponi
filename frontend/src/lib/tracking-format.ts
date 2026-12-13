// Pure rules for live driver tracking (Milestone 6): when the driver's browser sends a
// position, how fresh a position is, and how routes and statuses are described.
import type { LatLng } from "./transport-types";
import type { Freshness, RouteInfo, Tracking, TrackingStatus } from "./tracking-types";

/** Send at most every 15 s, or sooner after moving 50 m (never faster than the server allows). */
export const SEND_EVERY_MS = 15_000;
export const SEND_AFTER_METERS = 50;
/** Positions less accurate than this are not sent (indoor or cell-tower fixes). */
export const MAX_SEND_ACCURACY_M = 1_000;

// Same box as the backend (backend/src/schemas/transport.py BD_LAT / BD_LNG).
export const BD_LAT: [number, number] = [20.3, 26.8];
export const BD_LNG: [number, number] = [87.9, 92.8];

export function inBangladesh(p: LatLng): boolean {
  return p.lat >= BD_LAT[0] && p.lat <= BD_LAT[1] && p.lng >= BD_LNG[0] && p.lng <= BD_LNG[1];
}

/** Great-circle distance in metres. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface SentFix {
  at: number;
  position: LatLng;
}

export type SendDecision = "send" | "wait" | "inaccurate" | "outside";

/**
 * Should this browser position be sent? `blockedUntil` is when the server said the next
 * report is allowed (429 Retry-After, or next_report_after_seconds).
 */
export function sendDecision(
  fix: LatLng & { accuracy: number | null },
  last: SentFix | null,
  now: number,
  blockedUntil = 0,
): SendDecision {
  if (!inBangladesh(fix)) return "outside";
  if (fix.accuracy !== null && fix.accuracy > MAX_SEND_ACCURACY_M) return "inaccurate";
  if (now < blockedUntil) return "wait";
  if (!last) return "send";
  const elapsed = now - last.at;
  if (elapsed >= SEND_EVERY_MS) return "send";
  return distanceMeters(last.position, fix) >= SEND_AFTER_METERS ? "send" : "wait";
}

export const FRESHNESS: Record<Freshness, { label: string; tone: string }> = {
  live: { label: "Live", tone: "bg-green-600 text-white" },
  recent: { label: "A few minutes old", tone: "bg-amber-500 text-black" },
  stale: { label: "Not updated recently", tone: "bg-muted text-foreground" },
  none: { label: "No position yet", tone: "bg-muted text-muted-foreground" },
};

export const STATUS_TEXT: Record<TrackingStatus, string> = {
  off: "Location sharing is off",
  active: "Sharing live location",
  paused: "Location sharing paused",
  stopped: "Location sharing ended",
};

export const STOP_REASON: Record<string, string> = {
  driver: "The driver stopped sharing.",
  delivered: "The delivery is complete, so sharing ended and the trail was deleted.",
  cancelled: "The delivery was cancelled, so sharing ended and the trail was deleted.",
};

/** "2 min ago" style age, in English (translate() converts digits). */
export function ageText(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

/** Route summary, or the honest reason there is none. Never a straight-line distance. */
export function routeText(route: RouteInfo): { summary: string; detail: string | null } {
  if (!route.available) return { summary: "No road route available", detail: route.reason };
  const from = route.from_point === "driver" ? "From the driver" : "From the pickup";
  const km = route.distance_km !== null ? `${route.distance_km} km` : null;
  const eta = route.duration_min !== null ? `about ${Math.round(route.duration_min)} min by road` : null;
  return { summary: [from, km, eta].filter(Boolean).join(" · "), detail: route.provider ? `Route: ${route.provider}` : null };
}

/** The driver can send positions only while sharing is active for an active delivery. */
export function canReport(tracking: Pick<Tracking, "can_share" | "status">): boolean {
  return tracking.can_share && tracking.status === "active";
}

export const ADDRESS_MIN = 5;
export const ADDRESS_MAX = 300;

/** Why the buyer's delivery point cannot be saved yet, or null (same rules as the backend). */
export function deliveryPointProblem(point: LatLng | null, address: string): string | null {
  if (!point) return "Choose the delivery point on the map.";
  if (!inBangladesh(point)) return "The delivery point must be in Bangladesh.";
  const cleaned = address.trim().replace(/\s+/g, " ");
  if (cleaned.length < ADDRESS_MIN || cleaned.length > ADDRESS_MAX) return "Write the address (5 to 300 characters).";
  return null;
}

/** Plain-language geolocation errors (codes from the GeolocationPositionError interface). */
export function geolocationMessage(code: number): string {
  if (code === 1) return "Location permission was denied. Allow location for this site in your browser settings to share.";
  if (code === 2) return "Your position is not available right now. Check that location (GPS) is turned on.";
  if (code === 3) return "Finding your position took too long. Sharing will keep trying.";
  return "Your position could not be read.";
}
