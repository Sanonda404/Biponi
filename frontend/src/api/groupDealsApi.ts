import { api } from "../api/api";
import type {
  GroupBuyCreate,
  GroupBuyDetailOut,
  GroupBuyMemberInvite,
  GroupBuyMemberOut,
  GroupBuyMemberRequest,
  GroupBuyMemberStatusUpdate,
  GroupBuyOut,
  GroupBuyPreviewOut,
  GroupBuyUpdate,
  GroupDealSummaryOut,
  GroupSellCreate,
  GroupSellDetailOut,
  GroupSellMemberInvite,
  GroupSellMemberOut,
  GroupSellMemberRequest,
  GroupSellMemberStatusUpdate,
  GroupSellOut,
  GroupSellPreviewOut,
  GroupSellUpdate,
  ListingPriceLimitOut,
  ListingPriceLimitUpsert,
  NearMember,
  NearMemberOut,
} from "../types/groupDeals";

export interface GroupListParams {
  status?: string;
  listing_id?: string;
}

export const groupDealsApi = {
  async getMyGroups(
    statusFilter = "all",
    signal?: AbortSignal,
  ): Promise<GroupDealSummaryOut[]> {
    const { data } = await api.get<GroupDealSummaryOut[]>(
      "/api/group-deals/my",
      {
        params: { status: statusFilter },
        signal,
      },
    );
    return Array.isArray(data) ? data : [];
  },

  async getNearMembers(
    scope: "upazila" | "district",
    signal?: AbortSignal,
  ): Promise<NearMemberOut[]> {
    const { data } = await api.get<NearMemberOut[]>(
      `/api/group-deals/near_members/${scope}`,
      { signal },
    );
    return Array.isArray(data) ? data : [];
  },

  // --- Group Sell ---
  async createGroupSell(payload: GroupSellCreate): Promise<GroupSellOut> {
    const { data } = await api.post<GroupSellOut>(
      "/api/group-deals/sell",
      payload,
    );
    return data;
  },

  async listGroupSells(
    params?: GroupListParams,
    signal?: AbortSignal,
  ): Promise<GroupSellOut[]> {
    const { data } = await api.get<GroupSellOut[]>("/api/group-deals/sell", {
      params,
      signal,
    });
    return data;
  },

  async getGroupSell(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<GroupSellDetailOut> {
    const { data } = await api.get<GroupSellDetailOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}`,
      { signal },
    );
    return data;
  },

  async updateGroupSell(
    groupId: string,
    payload: GroupSellUpdate,
  ): Promise<GroupSellOut> {
    const { data } = await api.patch<GroupSellOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}`,
      payload,
    );
    return data;
  },

  async previewGroupSellJoin(
    groupId: string,
    memberMin: string | number,
    signal?: AbortSignal,
    qty?: string | number | null,
  ): Promise<GroupSellPreviewOut> {
    const { data } = await api.get<GroupSellPreviewOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}/preview`,
      {
        params: { member_min: memberMin, ...(qty ? { qty } : {}) },
        signal,
      },
    );
    return data;
  },

  async requestJoinGroupSell(
    groupId: string,
    payload: GroupSellMemberRequest,
  ): Promise<GroupSellMemberOut> {
    const { data } = await api.post<GroupSellMemberOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}/request`,
      payload,
    );
    return data;
  },

  async inviteToGroupSell(
    groupId: string,
    payload: GroupSellMemberInvite,
  ): Promise<GroupSellMemberOut> {
    const { data } = await api.post<GroupSellMemberOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}/invite`,
      payload,
    );
    return data;
  },

  async updateGroupSellMemberStatus(
    groupId: string,
    memberId: string,
    payload: GroupSellMemberStatusUpdate,
  ): Promise<GroupSellMemberOut> {
    const { data } = await api.patch<GroupSellMemberOut>(
      `/api/group-deals/sell/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}/status`,
      payload,
    );
    return data;
  },

  // --- Group Buy ---
  async createGroupBuy(payload: GroupBuyCreate): Promise<GroupBuyOut> {
    const { data } = await api.post<GroupBuyOut>(
      "/api/group-deals/buy",
      payload,
    );
    return data;
  },

  async listGroupBuys(
    params?: GroupListParams,
    signal?: AbortSignal,
  ): Promise<GroupBuyOut[]> {
    const { data } = await api.get<GroupBuyOut[]>("/api/group-deals/buy", {
      params,
      signal,
    });
    return data;
  },

  async getGroupBuy(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<GroupBuyDetailOut> {
    const { data } = await api.get<GroupBuyDetailOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}`,
      { signal },
    );
    return data;
  },

  async updateGroupBuy(
    groupId: string,
    payload: GroupBuyUpdate,
  ): Promise<GroupBuyOut> {
    const { data } = await api.patch<GroupBuyOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}`,
      payload,
    );
    return data;
  },

  async previewGroupBuyJoin(
    groupId: string,
    memberMax: string | number,
    signal?: AbortSignal,
    qty?: string | number | null,
  ): Promise<GroupBuyPreviewOut> {
    const { data } = await api.get<GroupBuyPreviewOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}/preview`,
      {
        params: { member_max: memberMax, ...(qty ? { qty } : {}) },
        signal,
      },
    );
    return data;
  },

  async requestJoinGroupBuy(
    groupId: string,
    payload: GroupBuyMemberRequest,
  ): Promise<GroupBuyMemberOut> {
    const { data } = await api.post<GroupBuyMemberOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}/request`,
      payload,
    );
    return data;
  },

  async inviteToGroupBuy(
    groupId: string,
    payload: GroupBuyMemberInvite,
  ): Promise<GroupBuyMemberOut> {
    const { data } = await api.post<GroupBuyMemberOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}/invite`,
      payload,
    );
    return data;
  },

  async updateGroupBuyMemberStatus(
    groupId: string,
    memberId: string,
    payload: GroupBuyMemberStatusUpdate,
  ): Promise<GroupBuyMemberOut> {
    const { data } = await api.patch<GroupBuyMemberOut>(
      `/api/group-deals/buy/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}/status`,
      payload,
    );
    return data;
  },

  // --- Listing Price Limit ---
  // --- People with your role near you (to invite; name and area only) ---
  async nearMembers(area: "upazila" | "district", signal?: AbortSignal): Promise<NearMember[]> {
    const { data } = await api.get<NearMember[]>(`/api/group-deals/near_members/${area}`, { signal });
    return data;
  },

  // --- Listing Price Limit (the listing's own farmer only) ---
  async getListingPriceLimit(
    listingId: string,
    signal?: AbortSignal,
  ): Promise<ListingPriceLimitOut | null> {
    const { data } = await api.get<ListingPriceLimitOut | null>(
      `/api/group-deals/listings/${encodeURIComponent(listingId)}/price-limit`,
      { signal },
    );
    return data;
  },

  async upsertListingPriceLimit(
    listingId: string,
    payload: ListingPriceLimitUpsert,
  ): Promise<ListingPriceLimitOut> {
    const { data } = await api.put<ListingPriceLimitOut>(
      `/api/group-deals/listings/${encodeURIComponent(listingId)}/price-limit`,
      payload,
    );
    return data;
  },
};
