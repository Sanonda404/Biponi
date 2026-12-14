import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ChevronDown,
  FlaskConical,
  Handshake,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  Menu,
  MessagesSquare,
  Settings,
  ShoppingBasket,
  Sprout,
  Star,
  Truck,
  UserRound,
  UserGroup
} from "lucide-react";
import { ThemeToggle } from "../theme-provider";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { people, type Role } from "../../lib/market";
import { cn } from "../../lib/utils";
import { roleInfo } from "../marketplace/constants";
import { useLanguage } from "../language-context";
import { useMarket } from "../guard/market-context";
import { useAuth } from "../../hooks/use-auth";
import { useLiveResource } from "../../hooks/use-live-resource";
import { tradeApi } from "../../lib/trade-api";
import { badgeCount } from "../../lib/trade-format";
import { NotificationBell } from "../transport/NotificationBell";

type NavItem = { to: string; label: string; icon: ReactNode; badge?: string | null };

/**
 * The app header for buyers and drivers (farmers keep their own dashboard navbar).
 * Desktop (lg and up): one row with brand, the role's pages, notifications and an account menu.
 * Phones and tablets: a compact top bar plus a bottom tab bar; rarely used pages sit under "More".
 * Language, colour theme, account settings and sign-out live in the account menu on every size.
 */
export function MarketplaceHeader() {
  const { t } = useLanguage();
  const { account, me, demoMode } = useMarket();
  // Live pages exist only for the real signed-in account (not a demo identity).
  const liveBuyer = account.role === "buyer" && me.id === account.id;
  const liveDriver = account.role === "driver" && me.id === account.id;
  const live = me.id === account.id;
  const { pathname } = useLocation();
  // Waiting offers and unread messages, refreshed every minute (buyers; farmers get theirs from their nav).
  const summary = useLiveResource(liveBuyer ? "trade-summary" : null, (signal) => tradeApi.summary(signal), {
    pollMs: 60_000,
  });
  const waiting =
    summary.state.status === "success"
      ? badgeCount(summary.state.data.offers_awaiting_me + summary.state.data.unread_messages)
      : null;
  const isActive = (to: string) => (to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`));

  const primary: NavItem[] = liveBuyer
    ? [
        { to: "/", label: "Marketplace", icon: <ShoppingBasket /> },
        { to: "/negotiations", label: "Negotiations", icon: <MessagesSquare />, badge: waiting },
        { to: "/orders", label: "Orders", icon: <Handshake /> },
        { to: "/deliveries", label: "Deliveries", icon: <Truck /> },
        { to: "/group-deals", label: "Group Buy", icon: <UserGroup /> },
      ]
    : liveDriver
      ? [{ to: "/", label: "Dashboard", icon: <LayoutDashboard /> }]
      : [];
  const secondary: NavItem[] = liveBuyer ? [{ to: "/samples", label: "Samples", icon: <FlaskConical /> }] : [];

  return (
    <>
      <header className="sticky top-0 z-30 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:gap-6">
          <Link to="/" className="flex shrink-0 items-center gap-2 text-primary" aria-label={t("Biponi home")}>
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sprout className="size-5" aria-hidden />
            </span>
            <span className="font-display text-2xl font-bold leading-none">{t("Biponi")}</span>
          </Link>

          <nav
            aria-label={t(liveDriver ? "Driver menu" : liveBuyer ? "Buyer menu" : "Main menu")}
            className="hidden min-w-0 items-center gap-0.5 lg:flex"
          >
            {[...primary, ...secondary].map((item) => (
              <DesktopLink key={item.to} item={item} active={isActive(item.to)} />
            ))}
            {/* Milestone 6: agricultural intelligence (maps, analysis, local listings) for every role */}
            <DesktopLink
              item={{ to: "/agricultural-intelligence", label: "Crop intelligence", icon: <MapPin /> }}
              active={isActive("/agricultural-intelligence")}
            />
          </nav>

          <div className="ml-auto flex items-center gap-1">
            {live && <NotificationBell />}
            <AccountMenu />
          </div>
        </div>
        {demoMode && <DemoBar />}
      </header>

      {(liveBuyer || liveDriver) && (
        <BottomNav
          label={t(liveDriver ? "Driver menu" : "Buyer menu")}
          items={
            liveDriver
              ? [
                  ...primary,
                  { to: "/agricultural-intelligence", label: "Crop intelligence", icon: <MapPin /> },
                  { to: "/account", label: "Account", icon: <UserRound /> },
                ]
              : primary
          }
          more={
            liveBuyer
              ? [
                  ...secondary,
                  { to: "/agricultural-intelligence", label: "Crop intelligence", icon: <MapPin /> },
                  { to: "/account", label: "Account settings", icon: <Settings /> },
                ]
              : []
          }
          isActive={isActive}
        />
      )}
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
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {t(item.label)}
      {item.badge && <CountBadge value={item.badge} />}
    </Link>
  );
}

function CountBadge({ value, className }: { value: string; className?: string }) {
  const { t } = useLanguage();
  return (
    <span
      className={cn(
        "inline-flex min-w-5 justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-5 text-primary-foreground",
        className,
      )}
    >
      {t(value)}
      <span className="sr-only"> {t("waiting")}</span>
    </span>
  );
}

/** Phone and tablet navigation: fixed to the bottom edge, thumb-reachable, hidden from lg up. */
function BottomNav({
  label,
  items,
  more,
  isActive,
}: {
  label: string;
  items: NavItem[];
  more: NavItem[];
  isActive: (to: string) => boolean;
}) {
  const { t } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = more.some((item) => isActive(item.to));
  const cell =
    "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-5";
  return (
    <nav
      aria-label={label}
      className="app-bottom-nav fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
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
              <span className="relative">
                {item.icon}
                {item.badge && <CountBadge value={item.badge} className="absolute -right-3 -top-1.5 min-w-4 px-1 text-[10px] leading-4" />}
              </span>
              <span className="max-w-full truncate">{t(item.label)}</span>
            </Link>
          );
        })}
        {more.length > 0 && (
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(cell, moreActive || moreOpen ? "text-primary" : "text-muted-foreground hover:text-foreground")}
              >
                {moreActive && <span aria-hidden className="absolute inset-x-4 top-0 h-0.5 rounded-b bg-primary" />}
                <Menu aria-hidden />
                <span>{t("More")}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" sideOffset={8} className="w-60 p-1">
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
              </ul>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </nav>
  );
}

/** Who is signed in, plus language, colour theme, account settings and sign-out. */
function AccountMenu() {
  const { t, language, setLanguage } = useLanguage();
  const { logout } = useAuth();
  const { account, me, role, demoMode } = useMarket();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const Icon = roleInfo[role].icon;
  const live = me.id === account.id;
  const initials =
    me.name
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
          <span
            aria-hidden
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
          >
            {initials}
          </span>
          <span className="hidden max-w-36 truncate font-medium xl:inline">{me.name}</span>
          <ChevronDown className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-72 p-0">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
            <Icon className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{me.name}</p>
            <p className="text-xs text-muted-foreground">
              {t(roleInfo[role].label)}
              {demoMode && ` · ${t("Demo workspace")}`}
            </p>
          </div>
        </div>
        <div className="space-y-3 px-4 py-3">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground" id="menu-language">
              {t("Language")}
            </p>
            <div role="radiogroup" aria-labelledby="menu-language" className="grid grid-cols-2 rounded-md border p-0.5">
              {(
                [
                  ["en", "English"],
                  ["bn", "বাংলা"],
                ] as const
              ).map(([value, label]) => (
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
          {live && (
            <Link
              to="/reputation"
              onClick={() => setOpen(false)}
              className="flex min-h-10 items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground"
            >
              <Star />
              {t("My reputation")}
            </Link>
          )}
          {live && (
            <Link
              to="/account"
              onClick={() => setOpen(false)}
              className="flex min-h-10 items-center gap-3 rounded px-3 text-sm font-medium hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground"
            >
              <Settings />
              {t("Account settings")}
            </Link>
          )}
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

/** Demo builds only (VITE_DEMO_MODE): switch between sample identities. */
function DemoBar() {
  const { t } = useLanguage();
  const { account, me, role, actAs } = useMarket();
  const Icon = roleInfo[role].icon;
  return (
    <div className="border-t bg-muted/60">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2 text-sm sm:px-6">
        <span className="text-xs text-muted-foreground">{t("Demo workspace")}</span>
        <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5">
          <Icon className="size-4 text-primary" />
          <select
            aria-label={t("Choose your role")}
            value={role}
            onChange={(e) => {
              const value = e.target.value as Role;
              actAs(value === account.role ? account.id : roleInfo[value].id);
            }}
            className="min-w-0 bg-transparent font-medium outline-none"
          >
            {Object.entries(roleInfo).map(([value, info]) => (
              <option key={value} value={value}>
                {t(info.label)}
              </option>
            ))}
          </select>
        </label>
        <select
          aria-label={t("Choose demo account")}
          value={me.id}
          onChange={(e) => actAs(e.target.value)}
          className="max-w-52 rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none"
        >
          {people
            .filter((p) => p.role === role)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === account.id ? t("My account") : p.id}
                {t("· ")}
                {t(p.name)}
              </option>
            ))}
        </select>
        {me.id !== account.id && (
          <Button variant="ghost" size="sm" onClick={() => actAs(null)}>
            <UserRound />
            {t("My account")}
          </Button>
        )}
      </div>
    </div>
  );
}
