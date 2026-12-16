import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ClipboardCheck,
  Languages,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  Sun,
  Users,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { useTheme } from "../../hooks/use-theme";
import { THEME_CHOICES, type ThemeChoice } from "../../lib/theme";
import { cn } from "../../lib/utils";
import { useAuth } from "../../hooks/use-auth";
import { Button } from "../ui/button";

const AGENT_NAV_ITEMS = [
  { to: "/agent", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { to: "/agent/farmers", label: "Farmers", icon: Users, exact: false },
  { to: "/agent/listings", label: "Review Listings", icon: ClipboardCheck, exact: false },
  { to: "/agent/messages", label: "Help Farmers", icon: LifeBuoy, exact: false },
];

const THEME_ICONS: Record<ThemeChoice, ReactNode> = {
  light: <Sun className="size-3.5" aria-hidden />,
  dark: <Moon className="size-3.5" aria-hidden />,
  system: <Monitor className="size-3.5" aria-hidden />,
};

export function AgentNavbar() {
  const { logout } = useAuth();
  const { t, language, setLanguage } = useLanguage();
  const { choice, setChoice } = useTheme();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
      navigate("/login", { replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  function cycleTheme() {
    const idx = THEME_CHOICES.findIndex((item) => item.value === choice);
    const next = THEME_CHOICES[(idx + 1) % THEME_CHOICES.length];
    if (next) setChoice(next.value);
  }

  function toggleLanguage() {
    setLanguage(language === "en" ? "bn" : "en");
  }

  return (
    <header className="sticky top-0 z-30 border-b bg-card">
      <div className="mx-auto flex min-h-14 max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-1.5">
        <Link to="/agent" className="font-display text-lg font-bold text-primary">
          {t("District Agent")}
        </Link>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <nav aria-label={t("District Agent")} className="flex items-center gap-1 overflow-x-auto">
            {AGENT_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.exact
                ? pathname === item.to
                : pathname === item.to || pathname.startsWith(`${item.to}/`);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
                    active
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  <span>{t(item.label)}</span>
                </Link>
              );
            })}
          </nav>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleLanguage}
            aria-label={t("Language")}
            title={t("Language")}
            className="h-9 shrink-0 gap-1.5"
          >
            <Languages className="size-3.5" aria-hidden />
            <span>{language === "en" ? "বাংলা" : "EN"}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={cycleTheme}
            aria-label={t("Colour theme")}
            title={`${t("Colour theme")}: ${t(choice)}`}
            className="h-9 shrink-0 gap-1.5 capitalize"
          >
            {THEME_ICONS[choice]}
            <span className="hidden sm:inline">{t(choice)}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleLogout()}
            disabled={signingOut}
            className="h-9 shrink-0 gap-1.5 text-muted-foreground hover:text-foreground"
          >
            {signingOut ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <LogOut className="size-4" aria-hidden />
            )}
            <span>{t("Logout")}</span>
          </Button>
        </div>
      </div>
    </header>
  );
}