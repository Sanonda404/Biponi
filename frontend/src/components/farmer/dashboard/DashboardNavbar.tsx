import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  FlaskConical,
  Loader2,
  LogOut,
  MapPin,
  Handshake,
  Package,
  Plus,
  Settings,
  ShoppingBag,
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
  listingsPath?: string;
  negotiationsPath?: string;
  ordersPath?: string;
  samplesPath?: string;
}

export function DashboardNavbar({
  onOpenNewListing,
  listingsPath = "/listings",
  negotiationsPath = "/negotiations",
  ordersPath = "/orders",
  samplesPath = "/samples",
}: DashboardNavbarProps) {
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

  const navItems = [
    {
      to: "/",
      label: "Bazar",
      icon: <ShoppingBasket className="size-4" />,
    },
    {
      to: listingsPath,
      label: "All Listings",
      icon: <Package className="size-4" />,
    },
    {
      to: negotiationsPath,
      label: "Negotiations",
      icon: <Handshake className="size-4" />,
    },
    {
      to: ordersPath,
      label: "All Orders",
      icon: <ShoppingBag className="size-4" />,
    },
    {
      to: samplesPath,
      label: "Samples",
      icon: <FlaskConical className="size-4" />,
    },
    {
      to: "/account",
      label: "Account",
      icon: <Settings className="size-4" />,
    },
  ];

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
            className="flex flex-wrap items-center gap-1"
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
            {navItems.map((item) => {
              const isActive =
                item.to === "/"
                  ? pathname === "/"
                  : pathname === item.to || pathname.startsWith(`${item.to}/`);

              return (
                <Button
                  key={item.to}
                  variant={isActive ? "secondary" : "ghost"}
                  size="sm"
                  asChild
                >
                  <Link
                    to={item.to}
                    aria-current={isActive ? "page" : undefined}
                  >
                    {item.icon}
                    {t(item.label)}
                  </Link>
                </Button>
              );
            })}
          </nav>

          <Button variant="outline" size="sm" asChild>
            <Link to="/crop-map">
              <MapPin className="size-4" />
              {t("ফসল মানচিত্র")}
            </Link>
          </Button>

          <Button type="button" size="sm" onClick={onOpenNewListing}>
            <Plus className="size-4" />
            {t("New Listing")}
          </Button>

          <NotificationBell />
          <LanguageSelect />
          <ThemeToggle />

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleLogout}
            disabled={signingOut}
          >
            {signingOut ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <LogOut className="size-4" />
            )}
            {t("Logout")}
          </Button>
        </div>
      </div>
    </header>
  );
}