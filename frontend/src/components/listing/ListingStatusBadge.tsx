import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { LISTING_STATUS } from "../../lib/listing-status";
import type { ListingStatus } from "../../lib/marketplace-types";

/** Status pill for a listing: Active, Reserved, Sold out, Expired or Cancelled. */
export function ListingStatusBadge({ status, className }: { status: ListingStatus | null | undefined; className?: string }) {
  const { t } = useLanguage();
  const info = LISTING_STATUS[status ?? "active"] ?? LISTING_STATUS.active;
  return (
    <span
      data-status={status ?? "active"}
      className={cn("inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold", info.className, className)}
    >
      {t(info.label)}
    </span>
  );
}
