// Types mirroring backend/src/schemas/tracking.py (Milestone 6 live driver tracking).
import type { LatLng, MapPoint } from "./transport-types";

export type TrackingStatus = "off" | "active" | "paused" | "stopped";
export type Freshness = "live" | "recent" | "stale" | "none";

export interface TrackedPosition extends LatLng {
  accuracy_m: number | null;
  reported_at: string;
}

/** A road route from the routing provider, or why there is none (geometry empty then). */
export interface RouteInfo {
  available: boolean;
  from_point: "driver" | "pickup" | null;
  distance_km: number | null;
  duration_min: number | null;
  geometry: LatLng[];
  provider: string | null;
  reason: string | null;
}

export interface Tracking {
  job_id: string;
  job_status: string;
  progress_pct: number | null;
  my_relation: "buyer" | "farmer" | "driver";
  status: TrackingStatus;
  consent_at: string | null;
  started_at: string | null;
  paused_at: string | null;
  stopped_at: string | null;
  stop_reason: "driver" | "delivered" | "cancelled" | null;
  position: TrackedPosition | null;
  age_seconds: number | null;
  freshness: Freshness;
  trail: LatLng[];
  pickup: MapPoint | null;
  destination: MapPoint | null;
  route: RouteInfo;
  /** The caller is the assigned driver and the delivery is assigned or in progress. */
  can_share: boolean;
  poll_seconds: number;
  min_report_seconds: number;
}

export interface PingAck {
  reported_at: string;
  next_report_after_seconds: number;
}

export interface PingBody extends LatLng {
  accuracy_m: number | null;
}

export interface DeliveryLocation {
  order_id: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  can_edit: boolean;
}

export interface DeliveryLocationBody extends LatLng {
  address: string;
}
