import { Link } from "react-router-dom";
import { ArrowRight, Leaf, MapPin, Tractor } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import type { Person, Role } from "../../lib/market";

interface MarketplaceHeroProps {
  role: Role;
  me: Person;
}

export function MarketplaceHero({ role, me }: MarketplaceHeroProps) {
  const { t } = useLanguage();

  const subtitle =
    role === "buyer"
      ? "Fresh from Bangladesh’s farms"
      : role === "farmer"
        ? "Your farm, your price"
        : "Harvests on the move";

  return (
    <section className="border-b bg-secondary/40">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-7 sm:px-6 sm:py-9">
        <div>
          <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase text-primary">
            <Leaf className="size-4" />
            {t(subtitle)}
          </p>
          <h1 className="font-display text-3xl font-bold sm:text-4xl">
            {t("Fair farm prices, zero middlemen")}
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {t(me.name)} <span className="mx-1">{t("/")}</span> {me.id}{" "}
            <span className="mx-1">{t("/")}</span> {t(me.location)}
          </p>
        </div>

        {role !== "driver" ? (
          <Button variant="secondary" className="hidden sm:inline-flex" asChild>
            <Link to="/crop-map">
              <MapPin />
              {t("ফসল মানচিত্র")}
              <ArrowRight />
            </Link>
          </Button>
        ) : (
          <Tractor
            aria-hidden="true"
            className="hidden size-24 shrink-0 text-primary/30 md:block"
            strokeWidth={1}
          />
        )}
      </div>
    </section>
  );
}