import { api } from "./api";
import type {
  AgentActivityItem,
  AgentOverview,
  DistrictAgentProfile,
  DistrictFarmerSummary,
  FarmerMessageItem,
  FarmerMessageReplyPayload,
  ListingReviewPayload,
  ListingReviewResult,
  MessageStatus,
  PendingListingItem,
  AgentSample,
  SampleDriverBody,
} from "../types/districtAgent";
import type { SampleDeliveryStage } from "../lib/trade-types";

const BASE = "/api/district-agents";

export const districtAgentApi = {
  async getMe(): Promise<DistrictAgentProfile> {
    const { data } = await api.get<DistrictAgentProfile>(`${BASE}/me`);
    return data;
  },

  async overview(signal?: AbortSignal): Promise<AgentOverview> {
    const { data } = await api.get<AgentOverview>(`${BASE}/overview`, { signal });
    return data;
  },

  async activity(limit = 50, signal?: AbortSignal): Promise<AgentActivityItem[]> {
    const { data } = await api.get<AgentActivityItem[]>(`${BASE}/activity`, {
      params: { limit },
      signal,
    });
    return Array.isArray(data) ? data : [];
  },

  /** One post in the agent's district, in any status (404 outside it). */
  async getListing(listingId: string): Promise<PendingListingItem> {
    const { data } = await api.get<PendingListingItem>(`${BASE}/listings/${listingId}`);
    return data;
  },

  async listFarmers(verifiedOnly?: boolean): Promise<DistrictFarmerSummary[]> {
    const { data } = await api.get<DistrictFarmerSummary[]>(`${BASE}/farmers`, {
      params: verifiedOnly === undefined ? undefined : { verified_only: verifiedOnly },
    });
    return Array.isArray(data) ? data : [];
  },

  async verifyFarmer(farmerId: string): Promise<DistrictFarmerSummary> {
    const { data } = await api.post<DistrictFarmerSummary>(
      `${BASE}/farmers/${farmerId}/verify`,
    );
    return data;
  },

  /** Buyers of the agent's district; verifying one is Premium Verification. */
  async listBuyers(verifiedOnly?: boolean): Promise<DistrictFarmerSummary[]> {
    const { data } = await api.get<DistrictFarmerSummary[]>(`${BASE}/buyers`, {
      params: verifiedOnly === undefined ? undefined : { verified_only: verifiedOnly },
    });
    return Array.isArray(data) ? data : [];
  },

  async verifyBuyer(buyerId: string): Promise<DistrictFarmerSummary> {
    const { data } = await api.post<DistrictFarmerSummary>(`${BASE}/buyers/${buyerId}/verify`);
    return data;
  },

  /** Sample requests of the agent's district (company-provided drivers, migration 017). */
  async listSamples(): Promise<AgentSample[]> {
    const { data } = await api.get<AgentSample[]>(`${BASE}/samples`);
    return Array.isArray(data) ? data : [];
  },

  async assignSampleDriver(sampleId: string, body: SampleDriverBody): Promise<AgentSample> {
    const { data } = await api.put<AgentSample>(`${BASE}/samples/${sampleId}/driver`, body);
    return data;
  },

  async updateSampleStage(sampleId: string, stage: Exclude<SampleDeliveryStage, "assigned">): Promise<AgentSample> {
    const { data } = await api.post<AgentSample>(`${BASE}/samples/${sampleId}/stage`, { stage });
    return data;
  },

  /** Not approved: the account stays unverified and its holder is notified with the reason. */
  async rejectVerification(userId: string, reason: string): Promise<void> {
    await api.post(`${BASE}/accounts/${userId}/reject`, { reason });
  },

  async listPendingListings(): Promise<PendingListingItem[]> {
    const { data } = await api.get<PendingListingItem[]>(`${BASE}/listings/pending`);
    return Array.isArray(data) ? data : [];
  },

  async reviewListing(
    listingId: string,
    payload: ListingReviewPayload,
  ): Promise<ListingReviewResult> {
    const { data } = await api.post<ListingReviewResult>(
      `${BASE}/listings/${listingId}/review`,
      payload,
    );
    return data;
  },

  async listInboxMessages(status?: MessageStatus): Promise<FarmerMessageItem[]> {
    const { data } = await api.get<FarmerMessageItem[]>(`${BASE}/messages/inbox`, {
      params: status ? { status } : undefined,
    });
    return Array.isArray(data) ? data : [];
  },

  async replyToMessage(
    messageId: string,
    payload: FarmerMessageReplyPayload,
  ): Promise<FarmerMessageItem> {
    const { data } = await api.post<FarmerMessageItem>(
      `${BASE}/messages/${messageId}/reply`,
      payload,
    );
    return data;
  },
};