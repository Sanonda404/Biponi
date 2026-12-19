import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ChevronDown,
  ClipboardList,
  FlaskConical,
  Handshake,
  Loader2,
  LogOut,
  MapPin,
  Menu,
  MessagesSquare,
  Package,
  Plus,
  Settings,
  ShoppingBasket,
  Sprout,
  Truck,
  Users,
} from "lucide-react";
import { useLanguage } from "../../language-context";
import { ThemeToggle } from "../../theme-provider";
import { useAuth } from "../../../hooks/use-auth";
import { Button } from "../../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover";
import { NotificationBell } from "../../transport/NotificationBell";
import { cn } from "../../../lib/utils";

type NavItem = {
  to: string;
  label: string;
  icon: ReactNode;
};

interface DashboardNavbarProps {
  onOpenNewListing: () => void;
  listingsPath?: string;
  negotiationsPath?: string;
  ordersPath?: string;
  samplesPath?: string;
  cropsPath?: string;
  buyRequestsPath?: string;
}

export function DashboardNavbar({
  onOpenNewListing,
  listingsPath = "/listings",
  negotiationsPath = "/negotiations",
  ordersPath = "/orders",
  samplesPath = "/samples",
  cropsPath = "/farmer-crops",
  buyRequestsPath = "/buy-requests/eligible",
}: DashboardNavbarProps) {
  const { t } = useLanguage();
  const { pathname } = useLocation();
  const isActive = (to: string) =>
    to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

  const navItems: NavItem[] = [
    { to: "/", label: "Marketplace", icon: <ShoppingBasket /> },
    { to: listingsPath, label: "Listings", icon: <Package /> },
    { to: buyRequestsPath, label: "Wholesale Calls", icon: <ClipboardList /> },
    { to: cropsPath, label: "What I Produce", icon: <Sprout /> },
    { to: negotiationsPath, label: "Negotiations", icon: <MessagesSquare /> },
    { to: ordersPath, label: "Orders", icon: <Handshake /> },
    { to: "/deliveries", label: "Deliveries", icon: <Truck /> },
    { to: "/group-deals", label: "Group Sell", icon: <Users /> },
    { to: samplesPath, label: "Samples", icon: <FlaskConical /> },
    { to: "/agricultural-intelligence", label: "Crop intelligence", icon: <MapPin /> },
  ];

  const primaryItems = navItems.slice(0, 4);
  const moreItems = navItems.slice(4);

  return (
    <>
      <header className="sticky top-0 z-30 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:gap-4">
          <Link to="/" className="flex shrink-0 items-center gap-2 text-primary" aria-label={t("Biponi home")}>
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sprout className="size-5" aria-hidden />
            </span>
            <span className="font-display text-2xl font-bold leading-none">{t("Biponi")}</span>
          </Link>

          <nav aria-label={t("Farmer menu")} className="hidden min-w-0 items-center gap-0.5 lg:flex">
            {navItems.map((item) => (
              <DesktopLink key={item.to} item={item} active={isActive(item.to)} />
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button type="button" size="sm" onClick={onOpenNewListing} className="hidden sm:inline-flex">
              <Plus className="size-4" />
              {t("New Listing")}
            </Button>
            <NotificationBell />
            <AccountMenu />
          </div>
        </div>
      </header>

      <BottomNav
        items={primaryItems}
        more={moreItems}
        isActive={isActive}
        onOpenNewListing={onOpenNewListing}
      />
    </>
  );
}

function DesktopLink({ item, active }: { item: NavItem; active: boolean }) {
  const { t } = useLanguage();
  return (
    <Link
      to={item.to}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {t(item.label)}
    </Link>
  );
}

function BottomNav({
  items,
  more,
  isActive,
  onOpenNewListing,
}: {
  items: NavItem[];
  more: NavItem[];
  isActive: (to: string) => boolean;
  onOpenNewListing: () => void;
}) {
  const { t } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = more.some((item) => isActive(item.to));
  const cell =
    "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-5";

  return (
    <nav aria-label={t("Farmer menu")} className="app-bottom-nav fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto flex max-w-xl">
        {items.map((item) => {
          const active = isActive(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? "page" : undefined}
              className={cn(cell, active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
            >
              {active && <span aria-hidden className="absolute inset-x-4 top-0 h-0.5 rounded-b bg-primary" />}
              {item.icon}
              <span className="max-w-full truncate">{t(item.label)}</span>
            </Link>
          );
        })}
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <button type="button" className={cn(cell, moreActive || moreOpen ? "text-primary" : "text-muted-foreground hover:text-foreground")}>
              {moreActive && <span aria-hidden className="absolute inset-x-4 top-0 h-0.5 rounded-b bg-primary" />}
              <Menu aria-hidden />
              <span>{t("More")}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" sideOffset={8} className="w-64 p-1">
            <ul>
              {more.map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    aria-current={isActive(item.to) ? "page" : undefined}
                    className={cn(
                      "flex min-h-11 items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground",
                      isActive(item.to) && "bg-secondary text-secondary-foreground",
                    )}
                  >
                    {item.icon}
                    {t(item.label)}
                  </Link>
                </li>
              ))}
              <li className="border-t p-1 sm:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenNewListing();
                  }}
                  className="flex min-h-10 w-full items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted"
                >
                  <Plus className="size-4" />
                  {t("New Listing")}
                </button>
              </li>
              <li className="border-t p-1">
                <Link
                  to="/account"
                  onClick={() => setMoreOpen(false)}
                  aria-current={isActive("/account") ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground",
                    isActive("/account") && "bg-secondary text-secondary-foreground",
                  )}
                >
                  <Settings />
                  {t("Account settings")}
                </Link>
              </li>
            </ul>
          </PopoverContent>
        </Popover>
      </div>
    </nav>
  );
}

function AccountMenu() {
  const { t, language, setLanguage } = useLanguage();
  const { state, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const user = state.status === "authenticated" ? state.user : null;
  const displayName = user?.full_name?.trim() || t("Account");
  const roleLabel = user?.role ? t(user.role) : t("Signed in");
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("Account menu")}
          className="flex h-10 items-center gap-2 rounded-md px-1.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2"
        >
          <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
            {initials}
          </span>
          <span className="hidden max-w-36 truncate font-medium xl:inline">{displayName}</span>
          <ChevronDown className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-72 p-0">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
            <Sprout className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{displayName}</p>
            <p className="truncate text-xs text-muted-foreground">{roleLabel}{user?.phone ? ` · ${user.phone}` : ""}</p>
          </div>
        </div>
        <div className="space-y-3 px-4 py-3">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground" id="farmer-menu-language">{t("Language")}</p>
            <div role="radiogroup" aria-labelledby="farmer-menu-language" className="grid grid-cols-2 rounded-md border p-0.5">
              {([ ["en", "English"], ["bn", "বাংলা"] ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={language === value}
                  lang={value}
                  onClick={() => setLanguage(value)}
                  className={cn(
                    "h-8 rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    language === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{t("Colour theme")}</p>
            <ThemeToggle labelled className="w-full" />
          </div>
        </div>
        <div className="border-t p-1">
          <Link
            to="/account"
            onClick={() => setOpen(false)}
            className="flex min-h-10 items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground"
          >
            <Settings />
            {t("Account settings")}
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            disabled={signingOut}
            className="flex min-h-10 w-full items-center gap-3 rounded px-3 text-left text-sm font-medium hover:bg-muted disabled:opacity-60 [&_svg]:size-4 [&_svg]:text-muted-foreground"
          >
            {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
            {t("Logout")}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}