import { Sprout } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import type { UpdateFn } from "../components/market-ui";
import { VoiceAssistant } from "../components/voice-assistant";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { BuyerDashboard } from "../components/buyer/BuyerDashboard";
import { BuyerView } from "../components/marketplace/BuyerView";
import { DemoDriverNotice, DriverView } from "../components/marketplace/DriverView";
import { FarmerView } from "../components/marketplace/FarmerView";
import { MarketplaceHeader } from "../components/marketplace/MarketPlaceHeader";
import { MarketplaceHero } from "../components/marketplace/MarketPlaceHero";
import { FarmerDashboardPage } from './FarmerDashboardPage';
import { FarmersOnly } from "../components/guard/FarmersOnly";

export function MarketplacePage() {
  const { t } = useLanguage();
  // `me` is the signed-in account (or, in demo mode, the chosen demo identity).
  const { account, me, role, listings, setListings } = useMarket();

  const update: UpdateFn = (id, fn) =>
    setListings((ls) => ls.map((l) => (l.id === id ? fn(l) : l)));

  // A signed-in buyer gets the live marketplace. Demo identities (VITE_DEMO_MODE) keep the mock views.
  if (role === "buyer" && me.id === account.id) {
    return (
      <BuyerShell>
        <BuyerDashboard />
        <VoiceAssistant key={role} role={role} />
      </BuyerShell>
    );
  }

  if (role === "farmer" && me.id === account.id) {
    return (
      <FarmersOnly>
        <FarmerDashboardPage />
        <VoiceAssistant key={role} role={role} />
      </FarmersOnly>
    );
  }

  // A signed-in driver gets the live driver dashboard (Milestone 5); nothing here is mock data.
  if (role === "driver" && me.id === account.id) {
    return (
      <BuyerShell>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <DriverView />
        </main>
        <VoiceAssistant key={role} role={role} />
      </BuyerShell>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <MarketplaceHeader />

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
          <DemoDriverNotice />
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