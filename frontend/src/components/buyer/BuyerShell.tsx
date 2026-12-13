import type { ReactNode } from "react";
import { Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
import { MarketplaceHeader } from "../marketplace/MarketPlaceHeader";

/** Page frame for the buyer's own screens (no demo-data notice: everything here is live). */
export function BuyerShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <MarketplaceHeader />
      <div className="flex-1">{children}</div>
      <footer className="mt-8 border-t">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-5 text-xs text-muted-foreground sm:px-6">
          <Sprout className="size-4 text-primary" />
          {t("Biponi · Fair farm prices, zero middlemen")}
        </div>
      </footer>
    </div>
  );
}
