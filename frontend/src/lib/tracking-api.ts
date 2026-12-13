import { apiRequest } from "./api";
import type { DeliveryLocation, DeliveryLocationBody, PingAck, PingBody, Tracking } from "./tracking-types";

const id = encodeURIComponent;
const base = (jobId: string) => `/api/transport/jobs/${id(jobId)}/tracking`;

/**
 * Milestone 6 live tracking API. Only the assigned driver can share; only the order's buyer,
 * farmer and that driver can read. The backend checks both on every call.
 */
export const trackingApi = {
  get: (jobId: string, signal?: AbortSignal) => apiRequest<Tracking>(base(jobId), { signal }),
  start: (jobId: string) => apiRequest<Tracking>(`${base(jobId)}/start`, { method: "POST", body: { consent: true } }),
  pause: (jobId: string) => apiRequest<Tracking>(`${base(jobId)}/pause`, { method: "POST" }),
  resume: (jobId: string) => apiRequest<Tracking>(`${base(jobId)}/resume`, { method: "POST" }),
  stop: (jobId: string) => apiRequest<Tracking>(`${base(jobId)}/stop`, { method: "POST" }),
  report: (jobId: string, body: PingBody) => apiRequest<PingAck>(`${base(jobId)}/location`, { method: "POST", body }),

  deliveryLocation: (orderId: string, signal?: AbortSignal) =>
    apiRequest<DeliveryLocation>(`/api/orders/${id(orderId)}/delivery-location`, { signal }),
  setDeliveryLocation: (orderId: string, body: DeliveryLocationBody) =>
    apiRequest<DeliveryLocation>(`/api/orders/${id(orderId)}/delivery-location`, { method: "PUT", body }),
};

export type TrackingApi = typeof trackingApi;
