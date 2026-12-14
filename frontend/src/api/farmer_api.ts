import { api } from "./api";
import type {
  ActiveListingItem,
  CreateCropRequest,
  CreateListingRequest,
  Crop,
  FarmerListing,
  FarmerListingsQuery,
  FarmerPhotoList,
  PageResponse,
  UploadPolicy,
} from "../types/farmer";

export function mapListingResponseToActiveItem(
  listing: FarmerListing,
  cropMeta?: Pick<Crop, "name_en" | "name_bn"> | null,
): ActiveListingItem {
  return {
    ...listing,
    crop_name_en: cropMeta?.name_en ?? listing.crop?.name_en ?? "",
    crop_name_bn: cropMeta?.name_bn ?? listing.crop?.name_bn ?? "",
  };
}

export const farmerApi = {
  // Dashboard summary (/api/farmer/dashboard)
  async getDashboard<T = Record<string, unknown>>(
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await api.get<T>("/api/farmer/dashboard", { params, signal });
    return res.data;
  },

  // Crops
  async listCrops(params?: unknown, signal?: AbortSignal): Promise<Crop[]> {
    const res = await api.get<Crop[]>("/api/crops", { params, signal });
    return res.data;
  },

  async createCrop(payload: CreateCropRequest): Promise<Crop> {
    const res = await api.post<Crop>("/api/crops", payload);
    return res.data;
  },

  // Farmer listings (/api/farmer/listings)
  async listListingsPage(
    params?: FarmerListingsQuery,
    signal?: AbortSignal,
  ): Promise<PageResponse<FarmerListing>> {
    const res = await api.get<PageResponse<FarmerListing>>(
      "/api/farmer/listings",
      {
        params: { page_size: 100, ...params },
        signal,
      },
    );
    return res.data;
  },

  async listListings(
    params?: FarmerListingsQuery,
    signal?: AbortSignal,
  ): Promise<FarmerListing[]> {
    const pageData = await this.listListingsPage(params, signal);
    return pageData.items;
  },

  async createListing(payload: CreateListingRequest): Promise<FarmerListing> {
    const res = await api.post<FarmerListing>("/api/farmer/listings", payload);
    return res.data;
  },

  async getListing(listingId: string): Promise<FarmerListing> {
    const res = await api.get<FarmerListing>(`/api/farmer/listings/${listingId}`);
    return res.data;
  },

  async cancelListing(
    listingId: string,
    reason?: string | null,
  ): Promise<FarmerListing> {
    const res = await api.post<FarmerListing>(
      `/api/farmer/listings/${listingId}/cancel`,
      reason ? { reason } : undefined,
    );
    return res.data;
  },

  async deleteListing(listingId: string): Promise<FarmerListing> {
    const res = await api.delete<FarmerListing>(`/api/farmer/listings/${listingId}`);
    return res.data;
  },

  // Listing photos (/api/farmer/listings/{listing_id}/photos)
  async listListingPhotos(listingId: string): Promise<FarmerPhotoList> {
    const res = await api.get<FarmerPhotoList>(
      `/api/farmer/listings/${listingId}/photos`,
    );
    return res.data;
  },

  async getPhotoUploadPolicy(listingId: string): Promise<UploadPolicy> {
    const res = await api.get<UploadPolicy>(
      `/api/farmer/listings/${listingId}/photos/upload-policy`,
    );
    return res.data;
  },

  async uploadListingPhoto(
    listingId: string,
    file: File,
  ): Promise<FarmerPhotoList> {
    const formData = new FormData();
    formData.append("file", file);
    const res = await api.post<FarmerPhotoList>(
      `/api/farmer/listings/${listingId}/photos`,
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
      },
    );
    return res.data;
  },

  async deleteListingPhoto(
    listingId: string,
    mediaId: string,
  ): Promise<FarmerPhotoList> {
    const res = await api.delete<FarmerPhotoList>(
      `/api/farmer/listings/${listingId}/photos/${mediaId}`,
    );
    return res.data;
  },

  async reorderListingPhotos(
    listingId: string,
    mediaIds: string[],
  ): Promise<FarmerPhotoList> {
    const res = await api.put<FarmerPhotoList>(
      `/api/farmer/listings/${listingId}/photos/order`,
      { media_ids: mediaIds },
    );
    return res.data;
  },
};