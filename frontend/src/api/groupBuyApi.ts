import { api } from "./api";
import type {
  GroupDealSummaryOut,
  GroupSellCreate,
  GroupSellDetailOut,
  GroupSellMemberInvite,
  GroupSellMemberOut,
  GroupSellOut,
  GroupSellUpdate,
  GroupStatus,
  NearMemberOut,
} from "../types/groupDeals";

export type NearbyScope = "upazila" | "district";

export const groupDealsApi = {
  // Group Sell endpoints (/api/group-deals/sell)
  async createGroupSell(payload: GroupSellCreate): Promise<GroupSellOut> {
    const res = await api.post<GroupSellOut>("/api/group-deals/sell", payload);
    return res.data;
  },

  async listGroupSells(
    params?: { status?: GroupStatus | string; listing_id?: string },
    signal?: AbortSignal,
  ): Promise<GroupSellOut[]> {
    const res = await api.get<GroupSellOut[]>("/api/group-deals/sell", {
      params,
      signal,
    });
    return res.data;
  },

  async getGroupSellDetail(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<GroupSellDetailOut> {
    const res = await api.get<GroupSellDetailOut>(
      `/api/group-deals/sell/${groupId}`,
      { signal },
    );
    return res.data;
  },

  async updateGroupSell(
    groupId: string,
    payload: GroupSellUpdate,
  ): Promise<GroupSellOut> {
    const res = await api.patch<GroupSellOut>(
      `/api/group-deals/sell/${groupId}`,
      payload,
    );
    return res.data;
  },

  async inviteToGroupSell(
    groupId: string,
    payload: GroupSellMemberInvite,
  ): Promise<GroupSellMemberOut> {
    const res = await api.post<GroupSellMemberOut>(
      `/api/group-deals/sell/${groupId}/invite`,
      payload,
    );
    return res.data;
  },

  // Nearby members (/api/group-deals/near_members/*)
  async getNearMembersByUpazila(signal?: AbortSignal): Promise<NearMemberOut[]> {
    const res = await api.get<NearMemberOut[]>(
      "/api/group-deals/near_members/upazila",
      { signal },
    );
    return res.data;
  },

  async getNearMembersByDistrict(signal?: AbortSignal): Promise<NearMemberOut[]> {
    const res = await api.get<NearMemberOut[]>(
      "/api/group-deals/near_members/district",
      { signal },
    );
    return res.data;
  },

  async getNearMembers(
    scope: NearbyScope = "upazila",
    signal?: AbortSignal,
  ): Promise<NearMemberOut[]> {
    return scope === "district"
      ? this.getNearMembersByDistrict(signal)
      : this.getNearMembersByUpazila(signal);
  },

  // My groups (/api/group-deals/my)
  async listMyGroups(
    status?: GroupStatus | "all" | string,
    signal?: AbortSignal,
  ): Promise<GroupDealSummaryOut[]> {
    const res = await api.get<GroupDealSummaryOut[]>("/api/group-deals/my", {
      params: status ? { status } : undefined,
      signal,
    });
    return res.data;
  },
};