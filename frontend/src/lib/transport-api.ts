import { apiRequest } from "./api";
import type { Page } from "./trade-types";
import type {
  DriverDashboard,
  DriverJobFilter,
  DriverProfileView,
  JobStatus,
  LatLng,
  Notification,
  NotificationPage,
  ProgressBody,
  TransportJob,
  TransportJobDetail,
  TransportOfferBody,
  TransportRequestBody,
  TransportSummary,
} from "./transport-types";

const id = encodeURIComponent;

function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "" && value !== false) search.set(key, String(value));
  }
  return search.size ? `?${search}` : "";
}

const post = <T>(path: string, body?: unknown) =>
  apiRequest<T>(path, { method: "POST", ...(body === undefined ? {} : { body }) });

interface PageQuery {
  page?: number;
  page_size?: number;
}

/**
 * Milestone 5 transport API: one function per endpoint. Identity and role come from the
 * signed-in account's token; the backend checks every record belongs to the caller.
 */
export const transportApi = {
  // driver
  driverProfile: (signal?: AbortSignal) => apiRequest<DriverProfileView>("/api/driver/profile", { signal }),
  reportLocation: (position: LatLng) =>
    apiRequest<DriverProfileView>("/api/driver/location", { method: "PUT", body: position }),
  driverDashboard: (signal?: AbortSignal) => apiRequest<DriverDashboard>("/api/driver/dashboard", { signal }),
  driverJobs: (params: PageQuery & { status?: DriverJobFilter | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<TransportJob>>(`/api/driver/jobs${query({ ...params })}`, { signal }),
  driverOffers: (params: PageQuery & { pending_only?: boolean } = {}, signal?: AbortSignal) =>
    apiRequest<Page<TransportJob>>(`/api/driver/offers${query({ ...params })}`, { signal }),
  openRequests: (params: PageQuery & { district_id?: number | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<TransportJob>>(`/api/transport/requests${query({ ...params })}`, { signal }),
  makeOffer: (jobId: string, body: TransportOfferBody) =>
    post<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}/offers`, body),
  startDelivery: (jobId: string) => post<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}/start`),
  reportProgress: (jobId: string, body: ProgressBody) =>
    post<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}/progress`, body),

  // buyer and farmer
  requestTransport: (orderId: string, body: TransportRequestBody) =>
    post<TransportJobDetail>(`/api/orders/${id(orderId)}/transport`, body),
  orderTransport: (orderId: string, signal?: AbortSignal) =>
    apiRequest<TransportJob[]>(`/api/orders/${id(orderId)}/transport`, { signal }),
  partyJobs: (params: PageQuery & { status?: JobStatus | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<TransportJob>>(`/api/transport/jobs${query({ ...params })}`, { signal }),
  summary: (signal?: AbortSignal) => apiRequest<TransportSummary>("/api/transport/summary", { signal }),

  // shared
  job: (jobId: string, signal?: AbortSignal) =>
    apiRequest<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}`, { signal }),
  /** Buyer: "I received the harvest" (from pickup on), so the driver can finish without the code. */
  confirmReceipt: (jobId: string) => post<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}/confirm-receipt`),
  cancelJob: (jobId: string, reason?: string | null) =>
    post<TransportJobDetail>(`/api/transport/jobs/${id(jobId)}/cancel`, reason ? { reason } : undefined),
  acceptOffer: (offerId: string) => post<TransportJobDetail>(`/api/transport/offers/${id(offerId)}/accept`),
  rejectOffer: (offerId: string) => post<TransportJobDetail>(`/api/transport/offers/${id(offerId)}/reject`),
  counterOffer: (offerId: string, body: TransportOfferBody) =>
    post<TransportJobDetail>(`/api/transport/offers/${id(offerId)}/counter`, body),
  withdrawOffer: (offerId: string) => post<TransportJobDetail>(`/api/transport/offers/${id(offerId)}/withdraw`),

  // notifications
  notifications: (params: PageQuery & { unread_only?: boolean } = {}, signal?: AbortSignal) =>
    apiRequest<NotificationPage>(`/api/notifications${query({ ...params })}`, { signal }),
  markRead: (notificationId: string) => post<Notification>(`/api/notifications/${id(notificationId)}/read`),
  markAllRead: () => post<{ updated: number }>("/api/notifications/read-all"),
};
