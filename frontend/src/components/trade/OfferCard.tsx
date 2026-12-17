import type { ReactNode } from "react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatDate, formatTaka } from "../../lib/marketplace-query";
import type { SellingUnit } from "../../lib/marketplace-types";
import { formatQuantity, pricePerUnitLabel } from "../../lib/units";
import { formatDateTime } from "../../lib/trade-format";
import type { Offer, TradeRole } from "../../lib/trade-types";
import { Detail, ExpiryIndicator, TradeStatusBadge } from "./TradeBits";
import { PaymentTermsLine } from "./PaymentTermsLine";

/** One offer: who made it, the terms, the total and its status. */
export function OfferCard({
  offer,
  myRole,
  unit = "kg",
  isLatest = false,
  actions,
}: {
  offer: Offer;
  myRole: TradeRole;
  /** The listing's selling unit: price and quantity are in it. */
  unit?: SellingUnit;
  isLatest?: boolean;
  actions?: ReactNode;
}) {
  const { t } = useLanguage();
  const mine = offer.proposed_by === myRole;
  const who = mine ? "Your offer" : offer.proposed_by === "buyer" ? "Buyer's offer" : "Farmer's offer";
  return (
    <article
      aria-label={t(who)}
      className={cn(
        "rounded-lg border bg-card p-4",
        isLatest && offer.status === "pending" && "border-primary ring-1 ring-primary/30",
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {t(who)}
          {offer.parent_offer_id && <span className="font-normal text-muted-foreground"> · {t("counteroffer")}</span>}
        </p>
        <div className="flex items-center gap-2">
          {offer.status === "pending" && <ExpiryIndicator expiresAt={offer.expires_at} />}
          <TradeStatusBadge kind="offer" status={offer.status} />
        </div>
      </header>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Detail label={pricePerUnitLabel(unit)}>{t(formatTaka(offer.price_per_kg))}</Detail>
        <Detail label="Quantity">{t(formatQuantity(offer.quantity_kg, unit))}</Detail>
        <Detail label="Total">
          <span className="text-primary">{t(formatTaka(offer.total_amount))}</span>
        </Detail>
        <Detail label="Delivery date">{offer.delivery_date ? t(formatDate(offer.delivery_date)) : t("Not specified")}</Detail>
      </dl>
      {offer.delivery_terms && (
        <p className="mt-3 text-sm">
          <span className="text-muted-foreground">{t("Delivery terms")}:</span> {offer.delivery_terms}
        </p>
      )}
      {offer.payment_terms && (
        <p className="mt-2 text-sm">
          <span className="text-muted-foreground">{t("Payment terms")}:</span>{" "}
          <PaymentTermsLine terms={offer.payment_terms} advance={offer.advance_amount} dueDate={offer.balance_due_date} />
        </p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{t(formatDateTime(offer.created_at))}</p>
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}

/** Every offer in a negotiation, newest first. */
export function OfferHistory({ offers, myRole, unit = "kg" }: { offers: Offer[]; myRole: TradeRole; unit?: SellingUnit }) {
  const { t } = useLanguage();
  if (offers.length === 0) return <p className="text-sm text-muted-foreground">{t("No offers yet.")}</p>;
  return (
    <ol className="space-y-3" aria-label={t("Offer history")}>
      {[...offers].reverse().map((offer, index) => (
        <li key={offer.offer_id}>
          <OfferCard offer={offer} myRole={myRole} unit={unit} isLatest={index === 0} />
        </li>
      ))}
    </ol>
  );
}
