import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Loader2,
  LogOut,
  MapPin,
  Plus,
  Settings,
  ShoppingBasket,
  Sprout,
  Truck,
} from "lucide-react";
import { useLanguage, LanguageSelect } from "../../language-context";
import { ThemeToggle } from "../../theme-provider";
import { useAuth } from "../../../hooks/use-auth";
import { Button } from "../../ui/button";
import { NotificationBell } from "../../transport/NotificationBell";

interface DashboardNavbarProps {
  onOpenNewListing: () => void;
}

export function DashboardNavbar({ onOpenNewListing }: DashboardNavbarProps) {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const { pathname } = useLocation();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-primary"
          aria-label={t("Biponi home")}
        >
          <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-6" />
          </span>
          <span className="font-display text-3xl font-bold">
            {t("Biponi")}
          </span>
        </Link>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <nav
            aria-label={t("Farmer menu")}
            className="flex items-center gap-1"
          >
            <Button
              variant={pathname === "/" ? "secondary" : "ghost"}
              asChild
            >
              <Link to="/" aria-current={pathname === "/" ? "page" : undefined}>
                <ShoppingBasket />
                {t("Bazar")}
              </Link>
            </Button>

            <Button
              variant={pathname.startsWith("/deliveries") ? "secondary" : "ghost"}
              asChild
            >
              <Link
                to="/deliveries"
                aria-current={pathname.startsWith("/deliveries") ? "page" : undefined}
              >
                <Truck />
                {t("Deliveries")}
              </Link>
            </Button>

            <Button
              variant={pathname === "/account" ? "secondary" : "ghost"}
              asChild
            >
              <Link
                to="/account"
                aria-current={pathname === "/account" ? "page" : undefined}
              >
                <Settings />
                {t("Account")}
              </Link>
            </Button>
          </nav>

          <Button variant="outline" asChild>
            <Link to="/crop-map">
              <MapPin />
              {t("ফসল মানচিত্র")}
            </Link>
          </Button>

          <Button type="button" onClick={onOpenNewListing}>
            <Plus />
            {t("New Listing")}
          </Button>

          <NotificationBell />
          <LanguageSelect />
          <ThemeToggle />

          <Button
            type="button"
            variant="outline"
            onClick={handleLogout}
            disabled={signingOut}
          >
            {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
            {t("Logout")}
          </Button>
        </div>
      </div>
    </header>
  );
}