// Small presentational pieces shared by the trade screens (buyer and farmer).
import type { ReactNode } from "react";
import { AlertTriangle, BadgeCheck, CheckCircle2, Clock } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { cropName, formatTaka, gradeLabel } from "../../lib/marketplace-query";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import { statusInfo, timeLeft, type StatusKind, type Tone } from "../../lib/trade-format";
import type { ListingRef, Party } from "../../lib/trade-types";
import { ListingPhoto } from "../buyer/ListingPhoto";
import { ReputationInline } from "../reviews/ReputationInline";
import { SellerName } from "../verification/SellerBadge";

const TONES: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  active: "bg-secondary text-secondary-foreground",
  success: "bg-primary text-primary-foreground",
  warning: "bg-accent text-accent-foreground",
  danger: "bg-destructive/10 text-destructive",
};

/** Coloured status pill for an offer, negotiation, order or sample request. */
export function TradeStatusBadge({ kind, status }: { kind: StatusKind; status: string }) {
  const { t } = useLanguage();
  const info = statusInfo(kind, status);
  return (
    <span className={cn("inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold", TONES[info.tone])}>
      {t(info.label)}
    </span>
  );
}

/**
 * Counterparty name with identity verification, rating, number of reviews and community
 * badges (public profile only). `reviews` is an optional "See reviews" control.
 */
export function PartyLine({ party, role, reviews }: { party: Party; role: string; reviews?: ReactNode }) {
  const { t } = useLanguage();
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span className="text-muted-foreground">{t(role)}:</span>
      {party.seller_type ? (
        // a farmer: their name, or the registered farm's, with "Verified Farmer" / "Verified Farm"
        <SellerName seller={party} />
      ) : (
        <>
          <span className="font-semibold">{party.full_name}</span>
          {party.is_verified && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
              <BadgeCheck className="size-3.5" />
              {t("Verified")}
            </span>
          )}
        </>
      )}
      <ReputationInline average={party.avg_rating} count={party.review_count} badges={party.community_badges} />
      {reviews}
    </p>
  );
}

/** Crop, grade, photo, asking price and stock of the listing a trade is about. */
export function ListingRefSummary({ listing, children }: { listing: ListingRef; children?: ReactNode }) {
  const { t, language } = useLanguage();
  const grade = gradeLabel(listing.grade);
  return (
    <div className="flex min-w-0 gap-3">
      <ListingPhoto
        url={listing.photo_url}
        alt=""
        category={listing.crop.category}
        className="size-16 shrink-0 rounded-md [&_svg]:size-7"
      />
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-semibold">{cropName(listing.crop, language)}</span>
          {grade && <span className="rounded bg-secondary px-1.5 py-0.5 text-xs">{t(grade)}</span>}
          {!listing.is_available && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t("No longer available")}
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("Asking")} {t(formatTaka(listing.asking_price_per_kg))} {t(perUnitLabel(unitOf(listing)))} ·{" "}
          {t(formatQuantity(listing.available_qty_kg, unitOf(listing)))}{" "}
          {t("available")}
        </p>
        {children}
      </div>
    </div>
  );
}

/** "Expires in 5 hours", in amber when little time is left. */
export function ExpiryIndicator({ expiresAt, now }: { expiresAt: string | null; now?: Date }) {
  const { t } = useLanguage();
  const left = timeLeft(expiresAt, now);
  if (!left) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs",
        left.expired ? "text-muted-foreground" : left.urgent ? "font-semibold text-amber-700 dark:text-amber-300" : "text-muted-foreground",
      )}
    >
      <Clock className="size-3.5" />
      {t(left.label)}
    </span>
  );
}

/** Inline error for a failed action (role=alert so screen readers announce it). */
export function ActionError({ message }: { message: string | null }) {
  const { t } = useLanguage();
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md bg-destructive/10 p-2.5 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      {t(message)}
    </p>
  );
}

/** Inline confirmation after a successful action. */
export function SuccessNote({ message }: { message: string | null }) {
  const { t } = useLanguage();
  if (!message) return null;
  return (
    <p role="status" className="flex items-start gap-2 rounded-md bg-primary/10 p-2.5 text-sm text-primary">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
      {t(message)}
    </p>
  );
}

/** Label + value pair used in offer and order details. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t(label)}</dt>
      <dd className="mt-0.5 font-medium">{children}</dd>
    </div>
  );
}
