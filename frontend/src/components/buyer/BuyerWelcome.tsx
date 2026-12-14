import { Link } from "react-router-dom";
import { MapPin, Settings, Store } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import type { ApiUser, BuyerProfile } from "../../lib/api";
import { buyerTypeLabel } from "../../lib/buyer";
import { placeName } from "../../lib/marketplace-query";
import type { ListingLocation } from "../../lib/marketplace-types";

/**
 * Compact greeting for the signed-in buyer: who and where, plus one prompt when the business
 * details are incomplete. Full profile details live in Account settings.
 */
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
    <section aria-label={t("Your buyer profile")} className="border-b bg-card">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-5 sm:px-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold sm:text-3xl">
            {t("Welcome,")} {user.full_name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              <Store className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="truncate">
                {profile?.business_name || t("Buyer")}
                {type && ` · ${t(type)}`}
              </span>
            </span>
            {area && (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
                {area}
              </span>
            )}
          </p>
        </div>
        {incomplete && (
          <Button size="sm" asChild>
            <Link to="/account">
              <Settings />
              {t("Complete your business details")}
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}
