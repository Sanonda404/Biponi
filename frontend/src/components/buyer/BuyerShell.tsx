import { useState, type ReactNode } from "react";
import { Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
import { useAuth } from "../../hooks/use-auth";
import { MarketplaceHeader } from "../marketplace/MarketPlaceHeader";
import { DashboardNavbar } from "../farmer/dashboard/DashboardNavbar";
import { CreateListingModal } from "../farmer/dashboard/CreateListingModal";

/**
 * Page frame shared by every signed-in screen outside the farmer dashboard.
 * Navigation follows the signed-in role: farmers keep their own dashboard navbar (with
 * "New listing"), buyers and drivers get the app header (top bar on desktop, bottom tabs on phones).
 */
export function BuyerShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const { state: authState } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);
  const farmer = authState.status === "authenticated" && authState.user.role === "farmer" ? authState.user : null;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {farmer ? <DashboardNavbar onOpenNewListing={() => setCreateOpen(true)} /> : <MarketplaceHeader />}
      <div className="flex-1">{children}</div>
      <footer className="mt-8 border-t">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-4 text-xs text-muted-foreground sm:px-6">
          <Sprout className="size-4 text-primary" aria-hidden />
          {t("Biponi · Fair farm prices, zero middlemen")}
        </div>
      </footer>
      {farmer && (
        <CreateListingModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          defaultUnionId={farmer.union_id}
          onCreated={() => {}}
        />
      )}
    </div>
  );
}
