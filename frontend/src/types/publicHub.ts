import type { BuyRequestItem } from "./buyRequests";
import type { ListingCard } from "../lib/marketplace-types";

export type PublicHubTab = "marketplace" | "buy-requests";

export interface GeoOption {
  id: number | string;
  en: string;
  bn: string;
}

export interface GeoDistrict {
  id: number | string;
  en: string;
  bn: string;
  division_id : number | string;
}

export type PublicActionIntent =
  | "view_listing"
  | "negotiate"
  | "sample"
  | "group_buy"
  | "submit_bid"
  | "post_buy_request";

export interface PublicReturnTo {
  tab: PublicHubTab;
  itemId?: string;
  action: PublicActionIntent;
  returnPath: string;
  divisionId?: string | null;
  districtId?: string | null;
}


export interface PublicListingsResponse {
  items: ListingCard[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface PublicBuyRequestsResponse {
  items: BuyRequestItem[];
  total: number;
}

export interface PublicHubQuery {
  tab: PublicHubTab;
  divisionId: string | null;
  districtId: string | null;
  q: string;
  page: number;
}