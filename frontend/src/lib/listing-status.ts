import type { ListingStatus } from "./marketplace-types";

/** Listing status labels (English translation keys) and their pill colours. */
export const LISTING_STATUS: Record<ListingStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "bg-primary text-primary-foreground" },
  reserved: { label: "Reserved", className: "bg-secondary text-secondary-foreground" },
  sold: { label: "Sold out", className: "bg-muted text-muted-foreground" },
  expired: { label: "Expired", className: "bg-accent text-accent-foreground" },
  cancelled: { label: "Cancelled", className: "bg-destructive/10 text-destructive" },
};

export function listingStatusLabel(status: ListingStatus | null | undefined): string {
  return LISTING_STATUS[status ?? "active"]?.label ?? "Active";
}
