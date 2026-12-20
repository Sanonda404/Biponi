import { apiRequest } from "./api";
import type {
  AcceptOfferResult,
  FarmerListing,
  FarmerListingSummary,
  ListingActivity,
  ListingCreateBody,
  ListingUpdateBody,
  MakeOfferBody,
  Message,
  MessagePage,
  Order,
  OrderStatus,
  Page,
  Sample,
  SampleRequestBody,
  SampleStatus,
  StartNegotiationBody,
  ThreadDetail,
  Thread,
  ThreadStatus,
  TradeSummary,
} from "./trade-types";
import type { CropSummary, ListingStatus } from "./marketplace-types";

const id = encodeURIComponent;

function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `?${search}` : "";
}

const post = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  apiRequest<T>(path, { method: "POST", ...(body === undefined ? {} : { body }), signal });

export interface PageQuery {
  page?: number;
  page_size?: number;
}

/**
 * Milestone 3 trade API: one function per endpoint. Who may do what is decided by the
 * backend from the verified account; screens read the `permissions` blocks it returns.
 */
export const tradeApi = {
  // buyer
  startNegotiation: (listingId: string, body: StartNegotiationBody) =>
    post<ThreadDetail>(`/api/listings/${id(listingId)}/negotiations`, body),
  myActivity: (listingId: string, signal?: AbortSignal) =>
    apiRequest<ListingActivity>(`/api/listings/${id(listingId)}/my-activity`, { signal }),
  requestSample: (listingId: string, body: SampleRequestBody) =>
    post<Sample>(`/api/listings/${id(listingId)}/samples`, body),
  /** Step 2: buyer creates a pending_payment order (24h window) from an agreed negotiation thread. */
  createOrderFromNegotiation: (threadId: string) =>
    post<Order>(`/api/negotiations/${id(threadId)}/order`),

  // farmer
  approveSample: (sampleId: string) => post<Sample>(`/api/samples/${id(sampleId)}/approve`),
  rejectSample: (sampleId: string) => post<Sample>(`/api/samples/${id(sampleId)}/reject`),

  // shared
  summary: (signal?: AbortSignal) => apiRequest<TradeSummary>("/api/trade/summary", { signal }),
  negotiations: (
    params: PageQuery & { status?: ThreadStatus | null; listing_id?: string | null } = {},
    signal?: AbortSignal,
  ) => apiRequest<Page<Thread>>(`/api/negotiations${query({ ...params })}`, { signal }),
  negotiation: (threadId: string, signal?: AbortSignal) =>
    apiRequest<ThreadDetail>(`/api/negotiations/${id(threadId)}`, { signal }),
  makeOffer: (threadId: string, body: MakeOfferBody) =>
    post<ThreadDetail>(`/api/negotiations/${id(threadId)}/offers`, body),
  acceptOffer: (offerId: string) => post<AcceptOfferResult>(`/api/offers/${id(offerId)}/accept`),
  rejectOffer: (offerId: string, reason?: string | null) =>
    post<ThreadDetail>(`/api/offers/${id(offerId)}/reject`, reason ? { reason } : undefined),
  withdrawOffer: (offerId: string) => post<ThreadDetail>(`/api/offers/${id(offerId)}/withdraw`),
  closeNegotiation: (threadId: string, reason?: string | null) =>
    post<ThreadDetail>(`/api/negotiations/${id(threadId)}/close`, reason ? { reason } : undefined),
  messages: (threadId: string, params: { before?: string | null; limit?: number } = {}, signal?: AbortSignal) =>
    apiRequest<MessagePage>(`/api/negotiations/${id(threadId)}/messages${query(params)}`, { signal }),
  /** clientId: the app's id for this send, so a retry never posts the message twice. */
  sendMessage: (threadId: string, body: string, clientId?: string) =>
    post<Message>(
      `/api/negotiations/${id(threadId)}/messages`,
      clientId ? { body, client_message_id: clientId } : { body },
    ),
  markRead: (threadId: string) => post<null>(`/api/negotiations/${id(threadId)}/read`),
  orders: (params: PageQuery & { status?: OrderStatus | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<Order>>(`/api/orders${query({ ...params })}`, { signal }),
  order: (orderId: string, signal?: AbortSignal) => apiRequest<Order>(`/api/orders/${id(orderId)}`, { signal }),
  cancelOrder: (orderId: string, reason: string) => post<Order>(`/api/orders/${id(orderId)}/cancel`, { reason }),
  samples: (params: PageQuery & { status?: SampleStatus | null; listing_id?: string | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<Sample>>(`/api/samples${query({ ...params })}`, { signal }),
  sample: (sampleId: string, signal?: AbortSignal) => apiRequest<Sample>(`/api/samples/${id(sampleId)}`, { signal }),

  // farmer listings and crops
  crops: (signal?: AbortSignal) => apiRequest<CropSummary[]>("/api/crops", { signal }),
  myListings: (params: PageQuery & { status?: ListingStatus | null } = {}, signal?: AbortSignal) =>
    apiRequest<Page<FarmerListing>>(`/api/farmer/listings${query({ ...params })}`, { signal }),
  listingSummary: (listingId: string, signal?: AbortSignal) =>
    apiRequest<FarmerListingSummary>(`/api/listings/${id(listingId)}/summary`, { signal }),
  myListing: (listingId: string, signal?: AbortSignal) =>
    apiRequest<FarmerListing>(`/api/farmer/listings/${id(listingId)}`, { signal }),
  createListing: (body: ListingCreateBody) => post<FarmerListing>("/api/farmer/listings", body),
  updateListing: (listingId: string, body: ListingUpdateBody) =>
    apiRequest<FarmerListing>(`/api/farmer/listings/${id(listingId)}`, { method: "PATCH", body }),
  cancelListing: (listingId: string, reason?: string | null) =>
    post<FarmerListing>(`/api/farmer/listings/${id(listingId)}/cancel`, reason ? { reason } : undefined),
};