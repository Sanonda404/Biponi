import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FileText, Leaf, MapPin, Phone, Settings, Store, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import type { ApiUser, BuyerProfile } from "../../lib/api";
import { buyerTypeLabel } from "../../lib/buyer";
import { placeName } from "../../lib/marketplace-query";
import type { ListingLocation } from "../../lib/marketplace-types";
import { formatBangladeshPhone } from "../../lib/phone";

function Detail({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-start gap-2 text-sm">
      <span className="mt-0.5 shrink-0 text-primary">{icon}</span>
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Personalised welcome with the signed-in buyer's own account details. */
export function BuyerWelcome({
  user,
  profile,
  home,
}: {
  user: ApiUser;
  profile: BuyerProfile | null;
  home: ListingLocation | null;
}) {
  const { t, language } = useLanguage();
  const type = buyerTypeLabel(profile?.buyer_type);
  const area = [home?.upazila, home?.district].map((p) => placeName(p, language)).filter(Boolean).join(", ");
  const incomplete = !profile?.business_name || !profile?.buyer_type || !profile?.delivery_address;

  return (
    <section className="border-b bg-secondary/40">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-7 sm:px-6 sm:py-9 lg:grid-cols-[1fr_minmax(0,22rem)] lg:items-center">
        <div>
          <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase text-primary">
            <Leaf className="size-4" />
            {t("Buyer dashboard")}
          </p>
          <h1 className="font-display text-3xl font-bold sm:text-4xl">
            {t("Welcome,")} {user.full_name}
          </h1>
          <p className="mt-3 max-w-xl text-sm text-muted-foreground">
            {t("Buy fresh produce straight from farms. Compare prices, check quality and see where each harvest comes from.")}
          </p>
        </div>

        <aside aria-label={t("Your buyer profile")} className="rounded-lg border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-semibold">{profile?.business_name || user.full_name}</p>
              <p className="text-xs text-muted-foreground">
                {t("Buyer")}
                {type && ` · ${t(type)}`}
              </p>
            </div>
            <Store className="size-6 shrink-0 text-primary" />
          </div>
          <div className="mt-3 space-y-1.5 border-t pt-3">
            <Detail icon={<Phone className="size-4" />}>{t(formatBangladeshPhone(user.phone))}</Detail>
            {area && <Detail icon={<MapPin className="size-4" />}>{area}</Detail>}
            {profile?.delivery_address && (
              <Detail icon={<Truck className="size-4" />}>{profile.delivery_address}</Detail>
            )}
            {profile?.trade_license_no && (
              <Detail icon={<FileText className="size-4" />}>
                {t("Trade licence")}: {profile.trade_license_no}
              </Detail>
            )}
          </div>
          <Button variant={incomplete ? "default" : "outline"} size="sm" className="mt-3 w-full" asChild>
            <Link to="/account">
              <Settings />
              {t(incomplete ? "Complete your business details" : "Account settings")}
            </Link>
          </Button>
        </aside>
      </div>
    </section>
  );
}
