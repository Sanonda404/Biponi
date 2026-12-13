import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Loader2, LogOut, MapPin, Settings, ShoppingBasket, Sprout, UserRound } from "lucide-react";
import { Button } from "../ui/button";
import { people, type Role } from "../../lib/market";
import { roleInfo } from "../marketplace/constants";
import { LanguageSelect, useLanguage } from '../language-context';
import { useMarket } from "../guard/market-context";
import { useAuth } from "../../hooks/use-auth";

export function MarketplaceHeader() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const { account, me, role, demoMode, actAs } = useMarket();
  const [signingOut, setSigningOut] = useState(false);
  const Icon = roleInfo[role].icon;
  // Live buyer pages exist only for a real buyer account (not a demo identity).
  const liveBuyer = account.role === "buyer" && me.id === account.id;
  const { pathname } = useLocation();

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
          {liveBuyer && (
            <nav aria-label={t("Buyer menu")} className="flex items-center gap-1">
              {[
                { to: "/", label: "Marketplace", icon: <ShoppingBasket /> },
                { to: "/account", label: "Account", icon: <Settings /> },
              ].map((item) => (
                <Button key={item.to} variant={pathname === item.to ? "secondary" : "ghost"} asChild>
                  <Link to={item.to} aria-current={pathname === item.to ? "page" : undefined}>
                    {item.icon}
                    {t(item.label)}
                  </Link>
                </Button>
              ))}
            </nav>
          )}
          {role !== "driver" && (
            <Button variant="outline" asChild>
              <Link to="/crop-map">
                <MapPin />
                {t("ফসল মানচিত্র")}
              </Link>
            </Button>
          )}
          <LanguageSelect />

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
