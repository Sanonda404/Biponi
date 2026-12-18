// Types mirroring backend/src/schemas/marketplace.py (buyer marketplace, read-only).
// Decimals arrive as strings to keep their precision ("25.00").

// migration 016: fish, meat and egg join the crop categories (see lib/product-groups.ts)
export type CropCategory = "vegetable" | "fruit" | "grain" | "pulse" | "spice" | "other" | "fish" | "meat" | "egg";
export type CropUnit = "kg" | "maund" | "piece";
/** How a listing is sold (Milestone 4). Quantities and prices of the listing use this unit. */
export type SellingUnit = "kg" | "piece" | "maund";
export type ListingGrade = "A" | "B" | "C" | "ungraded";
export type ListingStatus = "active" | "reserved" | "sold" | "expired" | "cancelled";
export type ListingSort = "all" | "newest" | "price_asc" | "price_desc" | "expires_soon";
export type NearScope = "district" | "division" | "union";
export type MediaType = "photo" | "video";

export interface Place {
  id: number;
  name_en: string;
  name_bn: string;
}

export interface ListingLocation {
  union: Place | null;
  upazila: Place | null;
  district: Place | null;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface CropSummary {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category: CropCategory | null;
  default_unit: CropUnit | null;
  /** crops, fish, meat or eggs (derived from the category by the server). */
  product_group?: "crops" | "fish" | "meat" | "eggs";
}

/** The farmer's public profile only: the API never returns phone numbers or IDs. */
export interface FarmerPublic {
  full_name: string;
  is_verified: boolean;
  avg_rating: string | null;
  /** Counted (public) reviews; optional only for older servers. */
  review_count?: number;
  /** Community reputation badges (never identity verification). */
  community_badges?: string[];
  /** Migration 017: an individual farmer or a registered farm (with its name and type). */
  seller_type?: "individual" | "farm" | null;
  farm_name?: string | null;
  farm_type?: string | null;
}

export interface FarmerPublicDetail extends FarmerPublic {
  member_since: string | null;
  active_listings: number;
}

export interface ListingCard {
  listing_id: string;
  crop: CropSummary;
  asking_price_per_kg: string;
  available_qty_kg: string;
  quantity_kg: string;
  /** Unit of quantity_kg / available_qty_kg / asking_price_per_kg (field names are historical). */
  selling_unit: SellingUnit;
  description: string | null;
  grade: ListingGrade | null;
  harvest_date: string | null;
  available_from: string | null;
  expires_at: string | null;
  created_at: string | null;
  status: ListingStatus | null;
  farmer: FarmerPublic;
  location: ListingLocation | null;
  photo_url: string | null;
  photos?: ListingPhoto[];
  /** migration 016: how a fish, meat or egg product is kept, sourced or packed. */
  product_details?: Record<string, string> | null;
}

export interface ListingPage {
  items: ListingCard[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface ListingPhoto {
  media_id: string;
  url: string;
  media_type: MediaType | null;
}

export interface CollectionPoint {
  point_id: string;
  name: string;
  is_active: boolean | null;
  union: Place | null;
  coordinates: Coordinates | null;
}

export interface ListingDetail extends Omit<ListingCard, "farmer"> {
  farmer: FarmerPublicDetail;
  photos: ListingPhoto[];
  collection_point: CollectionPoint | null;
  coordinates: Coordinates | null;
}

export interface LocationOptions {
  districts: Place[];
  upazilas: Place[];
  unions: Place[];
  home: ListingLocation | null;
}
