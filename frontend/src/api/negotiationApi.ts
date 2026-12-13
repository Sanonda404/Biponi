import { apiRequest } from "./api";
import type {
  ChatMessage,
  ChatMessageCreate,
  ListingFarmerSummary,
  NegotiationThread,
  NegotiationThreadCreate,
  NegotiationThreadDetail,
  NegotiationThreadStatus,
  Offer,
  OfferAcceptResponse,
  OfferCreate,
} from "../types/negotiation";

export const negotiationApi = {
  listThreads(
    params?: { status?: NegotiationThreadStatus; listing_id?: string },
    signal?: AbortSignal,
  ): Promise<NegotiationThread[]> {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set("status", params.status);
    if (params?.listing_id) searchParams.set("listing_id", params.listing_id);
    const qs = searchParams.toString();
    return apiRequest<NegotiationThread[]>(
      qs ? `/api/negotiations/threads?${qs}` : "/api/negotiations/threads",
      { method: "GET", signal },
    );
  },

  createOrGetThread(
    payload: NegotiationThreadCreate,
    signal?: AbortSignal,
  ): Promise<NegotiationThread> {
    return apiRequest<NegotiationThread>("/api/negotiations/threads", {
      method: "POST",
      body: payload,
      signal,
    });
  },

  getThreadDetail(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<NegotiationThreadDetail> {
    return apiRequest<NegotiationThreadDetail>(
      `/api/negotiations/threads/${encodeURIComponent(threadId)}`,
      { method: "GET", signal },
    );
  },

  proposeOffer(
    threadId: string,
    payload: OfferCreate,
  ): Promise<Offer> {
    return apiRequest<Offer>(
      `/api/negotiations/threads/${encodeURIComponent(threadId)}/offers`,
      { method: "POST", body: payload },
    );
  },

  acceptOffer(
    offerId: string,
    deliveryAddress?: string | null,
  ): Promise<OfferAcceptResponse> {
    return apiRequest<OfferAcceptResponse>(
      `/api/negotiations/offers/${encodeURIComponent(offerId)}/accept`,
      {
        method: "POST",
        body:
          deliveryAddress && deliveryAddress.trim()
            ? { delivery_address: deliveryAddress.trim() }
            : {},
      },
    );
  },

  rejectOffer(offerId: string): Promise<Offer> {
    return apiRequest<Offer>(
      `/api/negotiations/offers/${encodeURIComponent(offerId)}/reject`,
      { method: "POST" },
    );
  },

  listMessages(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<ChatMessage[]> {
    return apiRequest<ChatMessage[]>(
      `/api/negotiations/threads/${encodeURIComponent(threadId)}/messages`,
      { method: "GET", signal },
    );
  },

  sendMessage(
    threadId: string,
    payload: ChatMessageCreate,
  ): Promise<ChatMessage> {
    return apiRequest<ChatMessage>(
      `/api/negotiations/threads/${encodeURIComponent(threadId)}/messages`,
      { method: "POST", body: payload },
    );
  },

  /**
   * Loads summary stats for a farmer's listing. Tries `/api/listings/{id}/summary`
   * if implemented on backend, and falls back to deriving negotiation counts
   * from `/api/negotiations/threads`.
   */
  async getListingSummary(
    listingId: string,
    signal?: AbortSignal,
  ): Promise<ListingFarmerSummary> {
    try {
      return await apiRequest<ListingFarmerSummary>(
        `/api/listings/${encodeURIComponent(listingId)}/summary`,
        { method: "GET", signal },
      );
    } catch {
      const threads = await this.listThreads(undefined, signal);
      const matching = threads.filter((th) => th.listing_id === listingId);
      const openCount = matching.filter((th) => th.status === "open").length;
      return {
        listing_id: listingId,
        total_earned_bdt: 0,
        orders_count: 0,
        negotiations_count: matching.length,
        open_negotiations_count: openCount,
      };
    }
  },
};