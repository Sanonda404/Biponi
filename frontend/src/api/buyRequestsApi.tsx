import { api } from "./api";
import type {
  BidCreatePayload,
  BidDecisionPayload,
  BidItem,
  BidUpdatePayload,
  BuyRequestCreatePayload,
  BuyRequestDetail,
  BuyRequestItem,
  BuyRequestUpdatePayload,
  CatalogCrop,
  FarmerCrop,
  OptimizeBidsParams,
  BestBidsResponse
} from "../types/buyRequests";

export const buyRequestsApi = {
  listCatalogCrops: async (): Promise<CatalogCrop[]> => {
    const { data } = await api.get<CatalogCrop[]>("/api/crops");
    return Array.isArray(data) ? data : [];
  },

  // Farmer crops
  listMyCrops: async (): Promise<FarmerCrop[]> => {
    const { data } = await api.get<FarmerCrop[]>("/api/buy-requests/my-crops");
    return Array.isArray(data) ? data : [];
  },

  addMyCrop: async (cropId: number): Promise<FarmerCrop> => {
    const { data } = await api.post<FarmerCrop>("/api/buy-requests/my-crops", {
      crop_id: cropId,
    });
    return data;
  },

  removeMyCrop: async (cropId: number): Promise<void> => {
    await api.delete(`/api/buy-requests/my-crops/${cropId}`);
  },

  // Buy requests
  listBuyRequests: async (params?: {
    crop_id?: number;
    status?: string;
    mine?: boolean;
    eligible_for_me?: boolean;
  }): Promise<BuyRequestItem[]> => {
    const { data } = await api.get<BuyRequestItem[]>("/api/buy-requests", {
      params,
    });
    return Array.isArray(data) ? data : [];
  },

  createBuyRequest: async (
    payload: BuyRequestCreatePayload,
  ): Promise<BuyRequestItem> => {
    const { data } = await api.post<BuyRequestItem>(
      "/api/buy-requests",
      payload,
    );
    return data;
  },

  getBuyRequestDetail: async (requestId: string): Promise<BuyRequestDetail> => {
    const { data } = await api.get<BuyRequestDetail>(
      `/api/buy-requests/${requestId}`,
    );
    return data;
  },

  updateBuyRequest: async (
    requestId: string,
    payload: BuyRequestUpdatePayload,
  ): Promise<BuyRequestItem> => {
    const { data } = await api.patch<BuyRequestItem>(
      `/api/buy-requests/${requestId}`,
      payload,
    );
    return data;
  },

  // Bids
  createBid: async (
    requestId: string,
    payload: BidCreatePayload,
  ): Promise<BidItem> => {
    const { data } = await api.post<BidItem>(
      `/api/buy-requests/${requestId}/bids`,
      payload,
    );
    return data;
  },

  listBidsForRequest: async (requestId: string): Promise<BidItem[]> => {
    const { data } = await api.get<BidItem[]>(
      `/api/buy-requests/${requestId}/bids`,
    );
    return Array.isArray(data) ? data : [];
  },

  listMyBids: async (status?: string): Promise<BidItem[]> => {
    const { data } = await api.get<BidItem[]>("/api/buy-requests/bids/my", {
      params: status ? { status } : undefined,
    });
    return Array.isArray(data) ? data : [];
  },

  updateBid: async (
    bidId: string,
    payload: BidUpdatePayload,
  ): Promise<BidItem> => {
    const { data } = await api.patch<BidItem>(
      `/api/buy-requests/bids/${bidId}`,
      payload,
    );
    return data;
  },

  decideBid: async (
    bidId: string,
    payload: BidDecisionPayload,
  ): Promise<BidItem> => {
    const { data } = await api.post<BidItem>(
      `/api/buy-requests/bids/${bidId}/decision`,
      payload,
    );
    return data;
  },

  getBestBids: async (
    requestId: string,
    params: OptimizeBidsParams = {},
  ): Promise<BestBidsResponse> => {
    const { data } = await api.post<BestBidsResponse>(
      `/api/buy-requests/buy_requests/${requestId}/best`,
      null,
      {
        params: {
          alpha: params.alpha ?? 0.6,
          include_new_farmers: params.include_new_farmers ?? false,
          cutoff_rating: params.cutoff_rating ?? 0,
        },
      },
    );
    return data;
  },
};