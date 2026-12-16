import { api } from "./api";
import type { FarmerListing } from "../types/farmer";

export interface FarmerPhoto {
  media_id: string;
  url: string;
  position: number;
  content_type?: string | null;
  byte_size?: number | null;
  created_at?: string | null;
}

export interface FarmerPhotoList {
  items: FarmerPhoto[];
  max_photos: number;
  remaining: number;
}

export interface UploadPolicy {
  enabled: boolean;
  can_upload: boolean;
  max_photos: number;
  remaining: number;
  max_bytes: number;
  accepted_types: string[];
  upload_url: string;
  reason?: string | null;
}

export interface FarmerListingEditPayload {
  asking_price_per_kg?: string | number;
  description?: string | null;
}

export const farmerListingDetailApi = {
  /** GET /api/farmer/listings/{listing_id} */
  async getListing(listingId: string, signal?: AbortSignal): Promise<FarmerListing> {
    const res = await api.get<FarmerListing>(`/api/farmer/listings/${listingId}`, {
      signal,
    });
    return res.data;
  },

  /** PATCH /api/farmer/listings/{listing_id} — updates price and/or description */
  async updateListing(
    listingId: string,
    payload: FarmerListingEditPayload,
  ): Promise<FarmerListing> {
    const res = await api.patch<FarmerListing>(
      `/api/farmer/listings/${listingId}`,
      payload,
    );
    return res.data;
  },

  /** GET /api/farmer/listings/{listing_id}/photos/upload-policy */
  async getUploadPolicy(
    listingId: string,
    signal?: AbortSignal,
  ): Promise<UploadPolicy> {
    const res = await api.get<UploadPolicy>(
      `/api/farmer/listings/${listingId}/photos/upload-policy`,
      { signal },
    );
    return res.data;
  },

  /** POST /api/farmer/listings/{listing_id}/photos (multipart "file") */
  async uploadPhoto(listingId: string, file: File): Promise<FarmerPhotoList> {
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

  /** DELETE /api/farmer/listings/{listing_id}/photos/{media_id} */
  async deletePhoto(listingId: string, mediaId: string): Promise<FarmerPhotoList> {
    const res = await api.delete<FarmerPhotoList>(
      `/api/farmer/listings/${listingId}/photos/${mediaId}`,
    );
    return res.data;
  },

  /** PUT /api/farmer/listings/{listing_id}/photos/order */
  async reorderPhotos(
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