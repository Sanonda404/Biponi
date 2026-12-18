// Display helpers for the district agent workspace (no data of their own: all from the server).
import type { AgentActivityItem, DistrictFarmerSummary } from "../types/districtAgent";

/** What the agent did, as a translation key. */
export function activityLabel(kind: AgentActivityItem["kind"]): string {
  switch (kind) {
    case "listing_approved":
      return "Approved a product post";
    case "listing_rejected":
      return "Rejected a product post";
    case "help_replied":
      return "Replied to a help request";
    default:
      return "Activity";
  }
}

export function activityTone(kind: AgentActivityItem["kind"]): "good" | "bad" | "info" {
  if (kind === "listing_approved") return "good";
  if (kind === "listing_rejected") return "bad";
  return "info";
}

/** Where the activity entry leads in the agent workspace. */
export function activityTarget(item: AgentActivityItem): string {
  return item.kind === "help_replied" ? "/agent/messages" : "/agent/listings";
}

export type FarmerFilter = "all" | "unverified" | "verified" | "live" | "pending" | "help";

export const FARMER_FILTERS: readonly { value: FarmerFilter; label: string }[] = [
  { value: "all", label: "All farmers" },
  { value: "unverified", label: "Not verified" },
  { value: "verified", label: "Verified" },
  { value: "live", label: "With live posts" },
  { value: "pending", label: "Posts waiting" },
  { value: "help", label: "Needs help" },
];

export function matchesFarmerFilter(farmer: DistrictFarmerSummary, filter: FarmerFilter): boolean {
  switch (filter) {
    case "unverified":
      return !farmer.is_verified;
    case "verified":
      return farmer.is_verified;
    case "live":
      return (farmer.listings_live ?? 0) > 0;
    case "pending":
      return (farmer.listings_pending ?? 0) > 0;
    case "help":
      return (farmer.help_open ?? 0) > 0;
    default:
      return true;
  }
}

/** Name, phone, upazila or union contains the text (case-insensitive; Bangla names too). */
export function matchesFarmerSearch(farmer: DistrictFarmerSummary, text: string): boolean {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  return [
    farmer.full_name,
    farmer.phone,
    farmer.upazila_name_en,
    farmer.upazila_name_bn,
    farmer.union_name_en,
    farmer.union_name_bn,
  ].some((value) => value?.toLowerCase().includes(q));
}
