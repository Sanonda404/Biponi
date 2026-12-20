// Milestone 5 transport API contract: TypeScript copies of backend/src/schemas/transport.py.
// Shared by the driver, buyer and farmer screens. Change only together with the backend.
//
// Decimals arrive as strings with two places ("2800.00") and are sent as strings.
// Every job carries `permissions` computed by the server for the caller: screens show
// buttons from them and never re-derive the rules (the backend enforces them).

import type { CropSummary, ListingLocation, SellingUnit } from "./marketplace-types";
import type { Decimal, OrderStatus, Page, Party } from "./trade-types";

export type VehicleType = "pickup" | "mini_truck" | "truck" | "van";
export type JobStatus = "open" | "assigned" | "in_progress" | "completed" | "cancelled";
export type TransportOfferStatus = "pending" | "countered" | "accepted" | "rejected" | "withdrawn" | "cancelled";
export type VerificationStatus = "pending" | "verified" | "rejected" | "suspended";
export type ProgressPct = 0 | 10 | 25 | 50 | 75 | 100;
export type NextProgressPct = 10 | 25 | 50 | 75 | 100;
export type Relation = "buyer" | "farmer" | "driver" | "prospective_driver";
export type DriverBlocker = "profile" | "verification" | "availability" | "vehicle_type" | "vehicle_reg_no" | "capacity_kg";
export type DriverPaymentMode = "on_driver_confirm" | "cash_to_driver"

export interface LatLng {
  lat: number;
  lng: number;
}

/** exact: a stored point; area: a point inside the union's stored boundary. Never made up. */
export interface MapPoint extends LatLng {
  precision: "exact" | "area";
}

export interface DriverPosition extends LatLng {
  reported_at: string;
}

export interface DeliveryMap {
  pickup: MapPoint | null;
  destination: MapPoint | null;
  driver: DriverPosition | null;
  /** Positions the driver sent with milestones, in order. */
  trail: LatLng[];
  /** Great-circle distance between the two points. NOT a road distance. */
  straight_line_km: number | null;
}

/** A driver as buyers and farmers see them (no phone, licence number or id). */
export interface DriverPublic {
  full_name: string;
  is_verified: boolean;
  avg_rating: Decimal | null;
  verification_status: VerificationStatus;
  vehicle_type: VehicleType | null;
  vehicle_reg_no: string | null;
  capacity_kg: Decimal | null;
}

export interface TransportOffer {
  offer_id: string;
  parent_offer_id: string | null;
  proposed_by: "driver" | "requester";
  fare: Decimal;
  vehicle_type: VehicleType | null;
  capacity_kg: Decimal | null;
  pickup_date: string | null;
  expected_delivery_date: string | null;
  conditions: string | null;
  status: TransportOfferStatus;
  created_at: string;
  responded_at: string | null;
}

export interface NegotiationPermissions {
  can_accept: boolean;
  can_reject: boolean;
  can_counter: boolean;
  can_withdraw: boolean;
}

export interface TransportNegotiation {
  driver: DriverPublic;
  is_me: boolean;
  offers: TransportOffer[];
  latest: TransportOffer;
  permissions: NegotiationPermissions;
}

export interface ProgressEntry {
  progress_pct: ProgressPct;
  previous_pct: ProgressPct | null;
  label: string;
  note: string | null;
  location: LatLng | null;
  reported_at: string;
}

export interface OrderBrief {
  order_id: string;
  status: OrderStatus;
  crop: CropSummary;
  quantity_kg: Decimal;
  selling_unit: SellingUnit;
  buyer: Party;
  farmer: Party;
}

export interface TransportCancellation {
  cancelled_at: string | null;
  /** support: Biponi support stopped a delivery that could not be completed. */
  cancelled_by: "buyer" | "farmer" | "driver" | "support" | null;
  reason: string | null;
}

export interface JobPermissions {
  can_offer: boolean;
  can_cancel: boolean;
  can_start: boolean;
  can_update_progress: boolean;
  next_progress_pct: NextProgressPct | null;
  /** Buyer: confirm receipt in the app once the harvest is picked up (backend 17 Dec). */
  can_confirm_receipt?: boolean;
  /** Driver: releasing a delivery already started needs a reason. */
  cancel_needs_reason?: boolean;
}

/** Proof of handover (backend 17 Dec). `code` reaches the buyer only. */
export interface Handover {
  required: boolean;
  confirmed_at: string | null;
  method: "code" | "buyer" | "cash" | null;
  code: string | null;
  attempts_left: number;
  can_buyer_confirm: boolean;
}

export interface TransportJob {
  job_id: string;
  status: JobStatus;
  my_relation: Relation;
  requested_by: "buyer" | "farmer" | null;
  order: OrderBrief;
  pickup_area: ListingLocation | null;
  destination_area: ListingLocation | null;
  pickup_date: string | null;
  expected_delivery_date: string | null;
  required_vehicle_type: VehicleType | null;
  total_load_kg: Decimal | null;
  conditions: string | null;
  agreed_fare: Decimal | null;
  driver: DriverPublic | null;
  assigned_to_me: boolean;
  progress_pct: ProgressPct | null;
  offer_count: number;
  my_latest_offer: TransportOffer | null;
  created_at: string;
  assigned_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancellation: TransportCancellation | null;
  driver_payment_mode?: DriverPaymentMode | null
}

export interface TransportJobDetail extends TransportJob {
  delivery_address: string | null;
  negotiations: TransportNegotiation[];
  progress: ProgressEntry[];
  map: DeliveryMap;
  permissions: JobPermissions;
  handover?: Handover | null;
}

export interface DriverProfileView {
  full_name: string;
  license_no: string | null;
  vehicle_type: VehicleType | null;
  vehicle_reg_no: string | null;
  capacity_kg: Decimal | null;
  is_available: boolean;
  verification_status: VerificationStatus;
  is_verified: boolean;
  avg_rating: Decimal | null;
  home_area: ListingLocation | null;
  last_location: (LatLng & { reported_at: string }) | null;
  blockers: DriverBlocker[];
}

export interface DriverDashboard {
  profile: DriverProfileView;
  counts: {
    available_requests: number;
    pending_offers: number;
    assigned: number;
    active: number;
    completed: number;
    cancelled: number;
  };
  earnings: {
    completed_jobs: number;
    total_bdt: Decimal;
    this_month_bdt: Decimal;
    average_fare_bdt: Decimal | null;
  };
}

export interface TransportSummary {
  open_requests: number;
  offers_waiting: number;
  active_deliveries: number;
  delivered: number;
}

export interface Notification {
  notification_id: string;
  type: string | null;
  title: string | null;
  body: string | null;
  ref_type: string | null;
  ref_id: string | null;
  sent_at: string | null;
  read_at: string | null;
}

export interface NotificationPage extends Page<Notification> {
  unread: number;
}

// --- request bodies -----------------------------------------------------------
export interface TransportRequestBody {
  pickup_date: string;
  expected_delivery_date: string;
  required_vehicle_type?: VehicleType | null;
  /** Required for crops sold by the piece; defaults to the order quantity for kg orders. */
  estimated_load_kg?: Decimal | null;
  conditions?: string | null;
  driver_payment_mode: DriverPaymentMode
}

export interface TransportOfferBody {
  fare: Decimal;
  pickup_date?: string | null;
  expected_delivery_date?: string | null;
  conditions?: string | null;
}

export interface ProgressBody {
  progress_pct: NextProgressPct;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
  /** "Delivered" needs the buyer's 6-digit handover code (unless already confirmed). */
  handover_code?: string | null;
}

export type DriverJobFilter = "assigned" | "in_progress" | "completed" | "cancelled";

/** Limits mirrored from backend/src/schemas/transport.py. */
export const TRANSPORT_LIMITS = {
  minFare: "1.00",
  maxFare: "1000000.00",
  maxConditions: 500,
  maxNote: 500,
  minReason: 3,
  maxReason: 500,
  maxScheduleDays: 90,
  bdLat: [20.3, 26.8] as const,
  bdLng: [87.9, 92.8] as const,
} as const;
