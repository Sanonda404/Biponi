import { Users } from "lucide-react";
import { useLanguage } from "../language-context";
import { Status, money } from "../market-ui";
import { personName, type Listing, type Offer } from "../../lib/market";

interface OrderHeaderProps {
  listing: Listing;
  offer: Offer;
}

export function OrderHeader({ listing: l, offer: o }: OrderHeaderProps) {
  const { t } = useLanguage();

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <img
            src={l.image}
            alt={t(l.crop)}
            className="size-14 shrink-0 rounded object-cover"
          />
          <div className="min-w-0">
            <h3 className="font-display text-lg font-semibold">{t(l.crop)}</h3>
            <p className="text-sm text-muted-foreground">
              {t(o.qty.toLocaleString())} {t(l.unit)}
              {t("× ")}
              {t(money(o.price))}
              {t("· ")}
              {t(money(o.qty * o.price))}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(personName(o.buyerId))}
              {t("· ")}
              {o.buyerId}
            </p>
          </div>
        </div>
        <Status good={o.status === "accepted"}>
          {t(
            o.status === "pending"
              ? "Awaiting farmer approval"
              : o.status === "accepted"
                ? "Deal confirmed"
                : "Offer declined",
          )}
        </Status>
      </div>

      {o.members.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <Users className="size-4 text-primary" />
          {o.members.map((m) => (
            <span key={m.id}>
              {m.id}
              {t("· ")}
              {t(personName(m.id))}
              {t(": ")}
              <b>
                {t(m.qty)} {t(l.unit)}
              </b>
            </span>
          ))}
        </div>
      )}
    </>
  );
}