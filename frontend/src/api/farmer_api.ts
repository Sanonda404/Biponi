import { apiRequest } from "./api";
import type {
  FarmerDashboardQueryParams,
  FarmerDashboardResponse,
} from "../types/farmer";

function buildDashboardPath(params?: FarmerDashboardQueryParams): string {
  if (!params) return "/api/farmers/dashboard";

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
};