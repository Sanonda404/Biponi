import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { FlaskConical, Handshake, LayoutDashboard, Loader2, LogOut, MapPin, MessagesSquare, Settings, ShoppingBasket, Sprout, Truck, UserRound } from "lucide-react";
import { ThemeToggle } from "../theme-provider";
import { Button } from "../ui/button";
import { people, type Role } from "../../lib/market";
import { roleInfo } from "../marketplace/constants";
import { LanguageSelect, useLanguage } from '../language-context';
import { useMarket } from "../guard/market-context";
import { useAuth } from "../../hooks/use-auth";
import { useLiveResource } from "../../hooks/use-live-resource";
import { tradeApi } from "../../lib/trade-api";
import { badgeCount } from "../../lib/trade-format";
import { NotificationBell } from "../transport/NotificationBell";

export function MarketplaceHeader() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const { account, me, role, demoMode, actAs } = useMarket();
  const [signingOut, setSigningOut] = useState(false);
  const Icon = roleInfo[role].icon;
  // Live buyer pages exist only for a real buyer account (not a demo identity).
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
  const menu = liveBuyer
    ? [
        { to: "/", label: "Marketplace", icon: <ShoppingBasket />, badge: null },
        { to: "/negotiations", label: "Negotiations", icon: <MessagesSquare />, badge: waiting },
        { to: "/orders", label: "Orders", icon: <Handshake />, badge: null },
        { to: "/deliveries", label: "Deliveries", icon: <Truck />, badge: null },
        { to: "/samples", label: "Samples", icon: <FlaskConical />, badge: null },
        { to: "/account", label: "Account", icon: <Settings />, badge: null },
      ]
    : liveDriver
      ? [
          { to: "/", label: "Dashboard", icon: <LayoutDashboard />, badge: null },
          { to: "/account", label: "Account", icon: <Settings />, badge: null },
        ]
      : [];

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
          <span className="font-display text-3xl font-bold">{t("Biponi")}</span>
        </Link>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {menu.length > 0 && (
            <nav aria-label={t(liveDriver ? "Driver menu" : "Buyer menu")} className="flex flex-wrap items-center gap-1">
              {menu.map((item) => (
                <Button key={item.to} variant={isActive(item.to) ? "secondary" : "ghost"} asChild>
                  <Link to={item.to} aria-current={isActive(item.to) ? "page" : undefined}>
                    {item.icon}
                    <span className="hidden md:inline">{t(item.label)}</span>
                    <span className="sr-only md:hidden">{t(item.label)}</span>
                    {item.badge && (
                      <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-5 text-primary-foreground">
                        {t(item.badge)}
                        <span className="sr-only"> {t("waiting")}</span>
                      </span>
                    )}
                  </Link>
                </Button>
              ))}
            </nav>
          )}
          {/* Milestone 6: agricultural intelligence (maps, analysis, local listings) for every role */}
          <Button variant={isActive("/agricultural-intelligence") ? "secondary" : "outline"} asChild>
            <Link
              to="/agricultural-intelligence"
              aria-current={isActive("/agricultural-intelligence") ? "page" : undefined}
            >
              <MapPin />
              <span className="hidden sm:inline">{t("Crop intelligence")}</span>
              <span className="sr-only sm:hidden">{t("Crop intelligence")}</span>
            </Link>
          </Button>
          {live && <NotificationBell />}
          <LanguageSelect />
          <ThemeToggle />

          {demoMode && (
            <>
              <span className="hidden rounded bg-muted px-2 py-1 text-xs text-muted-foreground sm:inline">
                {t("Demo workspace")}
              </span>
              <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-sm">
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
                className="max-w-52 rounded-md border bg-background px-2.5 py-2 text-xs outline-none"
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
            </>
          )}

          {!demoMode && (
            <span
              className="flex min-w-0 items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-sm"
              title={t("Signed in as")}
            >
              <Icon className="size-4 shrink-0 text-primary" />
              <span className="max-w-40 truncate font-medium">{me.name}</span>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {t(roleInfo[role].label)}
              </span>
            </span>
          )}

          <Button variant="outline" onClick={handleLogout} disabled={signingOut}>
            {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
            {t("Logout")}
          </Button>
        </div>
      </div>
    </header>
  );
}
