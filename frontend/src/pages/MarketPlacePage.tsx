import { Sprout } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/market-context";
import type { UpdateFn } from "../components/market-ui";
import { VoiceAssistant } from "../components/voice-assistant";
import { BuyerView } from "../components/marketplace/BuyerView";
import { DriverView } from "../components/marketplace/DriverView";
import { FarmerView } from "../components/marketplace/FarmerView";
import { MarketplaceHeader } from "../components/marketplace/MarketPlaceHeader";
import { MarketplaceHero } from "../components/marketplace/MarketPlaceHero";
import { people } from "../lib/market";

export function MarketplacePage() {
  const { t } = useLanguage();
  const { role, setRole, identity, setIdentity, listings, setListings } =
    useMarket();
  const me = people.find((p) => p.id === identity);

  const update: UpdateFn = (id, fn) =>
    setListings((ls) => ls.map((l) => (l.id === id ? fn(l) : l)));

  if (!me) return null;

  return (
    <div className="min-h-screen bg-background">
      <MarketplaceHeader
        role={role}
        setRole={setRole}
        identity={identity}
        setIdentity={setIdentity}
      />

      <MarketplaceHero role={role} me={me} />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {role === "buyer" && (
          <BuyerView key={me.id} listings={listings} me={me} update={update} />
        )}
        {role === "farmer" && (
          <FarmerView
            key={me.id}
            listings={listings}
            me={me}
            update={update}
            add={(l) => setListings((ls) => [l, ...ls])}
          />
        )}
        {role === "driver" && (
          <DriverView key={me.id} listings={listings} me={me} update={update} />
        )}
      </main>

      <footer className="mt-8 border-t">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-muted-foreground sm:px-6">
          <span className="flex items-center gap-2">
            <Sprout className="size-4 text-primary" />
            {t("Biponi · Fair farm prices, zero middlemen")}
          </span>
          <span>
            {t(
              "Demo data · Changes reset on refresh · Delivery location is simulated",
            )}
          </span>
        </div>
      </footer>

      <VoiceAssistant key={role} role={role} />
    </div>
  );
}