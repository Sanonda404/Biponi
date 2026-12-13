import { apiRequest } from "./api";
import type {
  ActiveListingItem,
  CreateListingRequest,
  Crop,
  CropLookupOrCreateInput,
  CropQueryParams,
  FarmerDashboardQueryParams,
  FarmerDashboardResponse,
  ListingResponse,
  ListingsFilterParams,
} from "../types/farmer";

function buildDashboardPath(params?: FarmerDashboardQueryParams): string {
  if (!params) return "/api/farmer/dashboard";

  const searchParams = new URLSearchParams();
  if (params.district_id !== undefined) {
    searchParams.set("district_id", String(params.district_id));
  }
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }

  const query = searchParams.toString();
  return query ? `/api/farmer/dashboard?${query}` : "/api/farmer/dashboard";
}

function buildCropsPath(params?: CropQueryParams): string {
  if (!params) return "/api/crops";

  const searchParams = new URLSearchParams();
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.category && params.category.trim()) {
    searchParams.set("category", params.category.trim());
  }

  const query = searchParams.toString();
  return query ? `/api/crops?${query}` : "/api/crops";
}

function buildListingsPath(params?: ListingsFilterParams): string {
  if (!params) return "/api/farmer/listings";

  const searchParams = new URLSearchParams();
  if (params.status && params.status !== "all") {
    searchParams.set("status", params.status);
  }
  if (params.crop_id !== undefined) {
    searchParams.set("crop_id", String(params.crop_id));
  }
  if (params.union_id !== undefined) {
    searchParams.set("union_id", String(params.union_id));
  }
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }

  const query = searchParams.toString();
  return query ? `/api/farmer/listings?${query}` : "/api/farmer/listings";
}

export function mapListingResponseToActiveItem(
  listing: ListingResponse,
  fallbackCrop?: Pick<Crop, "name_en" | "name_bn"> | null,
): ActiveListingItem {
  return {
    listing_id: listing.listing_id,
    crop_id: listing.crop_id,
    crop_name_en:
      listing.crop?.name_en ?? fallbackCrop?.name_en ?? `Crop #${listing.crop_id}`,
    crop_name_bn:
      listing.crop?.name_bn ?? fallbackCrop?.name_bn ?? `ফসল #${listing.crop_id}`,
    selling_unit: listing.selling_unit ?? "kg",
    quantity_kg: listing.quantity_kg,
    available_qty_kg: listing.available_qty_kg,
    asking_price_per_kg: listing.asking_price_per_kg,
    status: listing.status,
    harvest_date: listing.harvest_date,
    expires_at: listing.expires_at,
  };
}

export const farmerApi = {
  /** Fetch the authenticated farmer's dashboard summary, listings, orders, and market prices. */
  getDashboard(
    params?: FarmerDashboardQueryParams,
    signal?: AbortSignal,
  ): Promise<FarmerDashboardResponse> {
    return apiRequest<FarmerDashboardResponse>(buildDashboardPath(params), {
      method: "GET",
      signal,
    });
  },

  /** Fetch the crop catalogue from `/api/crops` (read only: it is maintained centrally). */
  listCrops(
    params?: CropQueryParams,
    signal?: AbortSignal,
  ): Promise<Crop[]> {
    return apiRequest<Crop[]>(buildCropsPath(params), {
      method: "GET",
      signal,
    });
  },

  createCrop(input: CropLookupOrCreateInput): Promise<Crop> {
    return apiRequest<Crop>("/api/crops", {
      method: "POST",
      body: input,
    });
  },

  /** Fetch all listings (supports `{ items: [...] }` or `[...]` response shapes). */
  async listListings(
    params?: ListingsFilterParams,
    signal?: AbortSignal,
  ): Promise<ListingResponse[]> {
    const data = await apiRequest<
      ListingResponse[] | { items?: ListingResponse[]; listings?: ListingResponse[] }
    >(buildListingsPath(params), {
      method: "GET",
      signal,
    });

    if (Array.isArray(data)) {
      return data;
    }
    if (Array.isArray(data?.items)) {
      return data.items;
    }
    if (Array.isArray(data?.listings)) {
      return data.listings;
    }
    return [];
  },

  /** Create a new listing in `/api/farmer/listings`. */
  async createListing(payload: CreateListingRequest): Promise<ListingResponse> {
    const data = await apiRequest<ListingResponse | { listing: ListingResponse }>(
      "/api/farmer/listings",
      {
        method: "POST",
        body: payload,
      },
    );

    if (typeof data === "object" && data !== null && "listing" in data) {
      return data.listing;
    }

    return data;
  },

  /**
   * Cancel a listing (DELETE /api/farmer/listings/{id}). Nothing is deleted: the server marks
   * it cancelled, keeps its photos, orders and history, and answers with the updated listing.
   */
  cancelListing(listingId: string): Promise<ListingResponse> {
    return apiRequest<ListingResponse>(`/api/farmer/listings/${encodeURIComponent(listingId)}`, {
      method: "DELETE",
    });
  },
};