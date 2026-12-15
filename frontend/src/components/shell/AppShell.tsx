import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import {
  ChevronRight,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sprout,
  Star,
  Sun,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { useAuth } from "../../hooks/use-auth";
import { useTheme } from "../../hooks/use-theme";
import { useLiveResource } from "../../hooks/use-live-resource";
import { DESKTOP_QUERY, useMediaQuery } from "../../hooks/use-media-query";
import { useOptionalMarket } from "../guard/market-context";
import { tradeApi } from "../../lib/trade-api";
import { badgeCount } from "../../lib/trade-format";
import { THEME_CHOICES, type ThemeChoice } from "../../lib/theme";
import {
  activeItemId,
  allItems,
  bottomItems,
  moreGroups,
  navFor,
  type NavItem,
  type RoleNav,
} from "../../lib/nav-config";
import { ShellContext, type ListingCreatedListener } from "../../lib/shell-context";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { NotificationBell } from "../transport/NotificationBell";
import { CreateListingModal } from "../farmer/dashboard/CreateListingModal";
import { BottomSheet } from "../kit/BottomSheet";
import { SegmentedControl } from "../kit/SegmentedControl";
import { ViewModeSwitch } from "./ViewModeSwitch";
import { DemoBar } from "./DemoBar";

const COLLAPSED_KEY = "biponi-sidebar-collapsed";
const MARKET_ROLES = new Set(["farmer", "buyer", "driver"]);

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** The signed-in app's persistent frame: a route element that wraps every signed-in page. */
export function AppLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

/**
 * Role-aware navigation for farmers, buyers, drivers and moderators, from one definition
 * (lib/nav-config.ts):
 * - Desktop (lg, 1024px+): a grouped sidebar that collapses to icons, a slim top bar with
 *   search (buyers), notifications and the account menu.
 * - Phones and tablets: a compact top bar, a bottom tab bar with the role's four most used
 *   places and "More" (a bottom sheet with everything else, grouped).
 * Pages render only their content; the shell stays mounted, so moving between pages animates.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const { state } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const nav = navFor(user?.role);
  const location = useLocation();
  const active = nav ? activeItemId(nav, location.pathname, location.search) : null;
  const trades = nav?.role === "farmer" || nav?.role === "buyer";
  const summary = useLiveResource(trades ? "trade-summary" : null, (signal) => tradeApi.summary(signal), { pollMs: 60_000 });
  const waiting =
    summary.state.status === "success"
      ? badgeCount(summary.state.data.offers_awaiting_me + summary.state.data.unread_messages)
      : null;
  const market = useOptionalMarket();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [createOpen, setCreateOpen] = useState(false);
  const listeners = useRef(new Set<ListingCreatedListener>());

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, value ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !value;
    });
  }, []);

  const shell = useMemo(
    () => ({
      inShell: true,
      openNewListing: () => setCreateOpen(true),
      subscribeListingCreated: (listener: ListingCreatedListener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );

  const runAction = nav?.action ? () => setCreateOpen(true) : undefined;
  const activeLabel = nav ? allItems(nav).find((item) => item.id === active) : undefined;

  return (
    <ShellContext.Provider value={shell}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t("Skip to content")}
      </a>
      <div className="min-h-dvh bg-background lg:flex">
        {nav && (
          <Sidebar nav={nav} active={active} collapsed={collapsed} onToggle={toggleCollapsed} waiting={waiting} onAction={runAction} />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar nav={nav} title={activeLabel ? t(activeLabel.label) : null} onAction={runAction} />
          {market?.demoMode && <DemoBar />}
          <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
            <PageTransition>{children}</PageTransition>
          </main>
          <footer className="hidden border-t lg:block">
            <div className="flex items-center gap-2 px-8 py-4 text-xs text-muted-foreground">
              <Sprout className="size-4 text-primary" aria-hidden />
              {t("Biponi · Fair farm prices, zero middlemen")}
            </div>
          </footer>
        </div>
      </div>
      {nav && nav.bottom.length > 0 && <BottomNav nav={nav} active={active} waiting={waiting} />}
      {nav?.role === "farmer" && user && (
        <CreateListingModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          defaultUnionId={user.union_id}
          onCreated={(listing) => listeners.current.forEach((listener) => listener(listing))}
        />
      )}
    </ShellContext.Provider>
  );
}

function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useLanguage();
  return (
    <Link
      to="/"
      aria-label={t("Biponi home")}
      className={cn(
        "flex shrink-0 items-center gap-2.5 rounded-md text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Sprout className="size-[18px]" aria-hidden />
      </span>
      {!compact && <span className="font-display text-xl font-semibold tracking-tight">{t("Biponi")}</span>}
    </Link>
  );
}

function CountBadge({ value, className }: { value: string; className?: string }) {
  const { t } = useLanguage();
  return (
    <span
      className={cn(
        "inline-flex min-w-5 items-center justify-center rounded-full bg-clay px-1.5 text-[11px] font-semibold leading-5 text-clay-foreground tabular",
        className,
      )}
    >
      {t(value)}
      <span className="sr-only"> {t("waiting")}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// desktop sidebar
// ---------------------------------------------------------------------------
function Sidebar({
  nav,
  active,
  collapsed,
  onToggle,
  waiting,
  onAction,
}: {
  nav: RoleNav;
  active: string | null;
  collapsed: boolean;
  onToggle: () => void;
  waiting: string | null;
  onAction?: () => void;
}) {
  const { t } = useLanguage();
  const list = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{ y: number; h: number } | null>(null);

  // One highlight slides to the current page (it never jumps between groups).
  useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const measure = () => {
      const current = container.querySelector<HTMLElement>('[aria-current="page"]');
      setBox(current ? { y: current.offsetTop, h: current.offsetHeight } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [active, collapsed]);

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground transition-[width] duration-300 ease-[var(--ease-out-soft)] lg:flex",
        collapsed ? "w-[4.75rem]" : "w-64",
      )}
    >
      <div className={cn("flex h-16 shrink-0 items-center", collapsed ? "justify-center" : "px-5")}>
        <Brand compact={collapsed} />
      </div>
      {nav.action && onAction && (
        <div className={cn("pb-2", collapsed ? "px-3" : "px-4")}>
          <Button
            type="button"
            onClick={onAction}
            className={cn("w-full", collapsed && "px-0")}
            aria-label={collapsed ? t(nav.action.label) : undefined}
            title={collapsed ? t(nav.action.label) : undefined}
          >
            <Plus />
            {!collapsed && t(nav.action.label)}
          </Button>
        </div>
      )}
      <nav ref={list} aria-label={t(nav.menuLabel)} className="no-scrollbar relative flex-1 overflow-y-auto px-3 pb-4">
        {box && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-3 top-0 rounded-lg bg-sidebar-accent transition-[transform,height] duration-200 ease-[var(--ease-out-soft)]"
            style={{ height: box.h, transform: `translateY(${box.y}px)` }}
          />
        )}
        {nav.groups.map((group) => (
          <div key={group.label} className="pt-4 first:pt-2">
            <p
              className={cn(
                "px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground",
                collapsed && "sr-only",
              )}
            >
              {t(group.label)}
            </p>
            {collapsed && <div aria-hidden className="mx-3 mb-2 border-t first:hidden" />}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const current = item.id === active;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <Link
                      to={item.to}
                      aria-current={current ? "page" : undefined}
                      title={collapsed ? t(item.label) : undefined}
                      className={cn(
                        "relative z-10 flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                        collapsed && "justify-center px-0",
                        current
                          ? "text-sidebar-accent-foreground"
                          : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                        current && !box && "bg-sidebar-accent",
                      )}
                    >
                      <Icon className={cn("size-[18px] shrink-0", current && "text-primary")} aria-hidden />
                      <span className={cn("min-w-0 flex-1 truncate", collapsed && "sr-only")}>{t(item.label)}</span>
                      {item.badge === "trade" && waiting && (
                        <CountBadge value={waiting} className={cn(collapsed && "absolute right-1.5 top-1 min-w-4 px-1 text-[10px] leading-4")} />
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t p-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? "Expand menu" : "Collapse menu")}
          className={cn(
            "flex h-9 w-full items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            collapsed && "justify-center px-0",
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          {!collapsed && t("Collapse menu")}
        </button>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// top bar
// ---------------------------------------------------------------------------
function TopBar({ nav, title, onAction }: { nav: RoleNav | null; title: string | null; onAction?: () => void }) {
  const { t } = useLanguage();
  return (
    <header className="sticky top-0 z-30 border-b bg-background/92 pt-safe backdrop-blur-[6px]">
      <div className="flex h-14 items-center gap-2 px-4 sm:px-6 lg:h-16 lg:px-8">
        <Brand compact className="lg:hidden" />
        {title && <p className="min-w-0 truncate pl-1 font-display text-lg font-semibold lg:hidden">{title}</p>}
        {!nav && <Brand className="hidden lg:flex" />}
        {nav?.role === "buyer" && <TopSearch />}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {nav?.action && onAction && (
            <Button type="button" size="sm" onClick={onAction} className="lg:hidden">
              <Plus />
              <span className="max-[359px]:sr-only">{t("Sell")}</span>
            </Button>
          )}
          {nav && <NotificationBell />}
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}

/** Buyers: search the marketplace from any page (desktop). */
function TopSearch() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const current = location.pathname === "/" ? new URLSearchParams(location.search).get("q") ?? "" : "";
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = text.trim();
    navigate(q ? `/?q=${encodeURIComponent(q)}` : "/");
  }

  return (
    <form role="search" onSubmit={submit} className="hidden w-full max-w-md lg:block">
      <label className="relative block">
        <span className="sr-only">{t("Search crops")}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Search crops, e.g. potato")}
          className="h-10 w-full rounded-lg border bg-card pl-9 pr-3 text-sm transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-ring/30"
        />
      </label>
    </form>
  );
}

// ---------------------------------------------------------------------------
// phone and tablet bottom bar
// ---------------------------------------------------------------------------
function BottomNav({ nav, active, waiting }: { nav: RoleNav; active: string | null; waiting: string | null }) {
  const { t } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const items = bottomItems(nav);
  const groups = moreGroups(nav);
  const location = useLocation();
  const moreActive = active !== null && !nav.bottom.includes(active);
  const index = moreActive || moreOpen ? items.length : items.findIndex((item) => item.id === active);
  const columns = items.length + 1;
  const moreBadge = waiting && groups.some((g) => g.items.some((i) => i.badge === "trade"));

  // Close the sheet when its link has been followed.
  useEffect(() => setMoreOpen(false), [location.pathname, location.search]);

  const cell =
    "relative z-10 flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium leading-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

  return (
    <>
      <nav
        aria-label={t(nav.menuLabel)}
        className="app-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t bg-card/96 pb-safe backdrop-blur-[6px] lg:hidden"
      >
        <div className="relative mx-auto grid max-w-xl" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {/* The pill behind the current tab slides between tabs. */}
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute left-0 top-2 flex h-8 justify-center transition-[transform,opacity] duration-250 ease-[var(--ease-out-soft)]",
              index < 0 && "opacity-0",
            )}
            style={{ width: `${100 / columns}%`, transform: `translateX(${Math.max(index, 0) * 100}%)` }}
          >
            <span className="h-8 w-14 rounded-full bg-secondary" />
          </span>
          {items.map((item) => {
            const current = item.id === active;
            const Icon = item.icon;
            return (
              <Link
                key={item.id}
                to={item.to}
                aria-current={current ? "page" : undefined}
                className={cn(cell, current ? "text-secondary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                <span className="relative flex h-8 items-center">
                  <Icon className={cn("size-[22px] transition-transform duration-200", current && "scale-105")} aria-hidden />
                  {item.badge === "trade" && waiting && (
                    <CountBadge value={waiting} className="absolute -right-3.5 -top-1 min-w-4 px-1 text-[10px] leading-4" />
                  )}
                </span>
                <span className={cn("max-w-full truncate px-1", current && "font-semibold")}>{t(item.short ?? item.label)}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cn(cell, moreActive || moreOpen ? "text-secondary-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <span className="relative flex h-8 items-center">
              <MoreHorizontal className="size-[22px]" aria-hidden />
              {moreBadge && <span aria-hidden className="absolute -right-1 top-1 size-2 rounded-full bg-clay" />}
            </span>
            <span className={cn(moreActive && "font-semibold")}>{t("More")}</span>
          </button>
        </div>
      </nav>
      <BottomSheet open={moreOpen} onOpenChange={setMoreOpen} title={t("More")}>
        <div className="space-y-5 pt-1">
          {groups.map((group) => (
            <section key={group.label} aria-label={t(group.label)}>
              <p className="pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{t(group.label)}</p>
              <ul className="overflow-hidden rounded-xl border bg-card">
                {group.items.map((item) => (
                  <li key={item.id} className="border-b last:border-b-0">
                    <MoreLink item={item} current={item.id === active} badge={item.badge === "trade" ? waiting : null} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}

function MoreLink({ item, current, badge }: { item: NavItem; current: boolean; badge: string | null }) {
  const { t } = useLanguage();
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-14 items-center gap-3 px-4 text-[0.95rem] font-medium transition-colors active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        current && "bg-secondary/60",
      )}
    >
      <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-foreground">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
      {badge && <CountBadge value={badge} />}
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

// ---------------------------------------------------------------------------
// account menu: a popover on desktop, a bottom sheet on phones
// ---------------------------------------------------------------------------
function AccountMenu() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  const user = state.status === "authenticated" ? state.user : null;
  const name = user?.full_name?.trim() || t("Account");
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";

  const trigger = (
    <button
      type="button"
      aria-label={t("Account menu")}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={desktop ? undefined : () => setOpen(true)}
      className="flex h-10 items-center gap-2 rounded-full p-0.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:rounded-lg lg:px-2 pointer-coarse:h-11"
    >
      <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
        {initials}
      </span>
      <span className="hidden max-w-40 truncate font-medium xl:inline">{name}</span>
    </button>
  );

  if (!desktop) {
    return (
      <>
        {trigger}
        <BottomSheet open={open} onOpenChange={setOpen} title={name} description={user ? t(user.role) : undefined}>
          <AccountPanel onDone={() => setOpen(false)} />
        </BottomSheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-80 p-0">
        <div className="flex items-center gap-3 border-b px-4 py-3.5">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary font-semibold text-secondary-foreground">
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{name}</p>
            {user && (
              <p className="truncate text-xs text-muted-foreground">
                {t(user.role)}
                {user.phone ? ` · ${user.phone}` : ""}
              </p>
            )}
          </div>
        </div>
        <div className="p-4">
          <AccountPanel onDone={() => setOpen(false)} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

const THEME_ICONS: Record<ThemeChoice, ReactNode> = {
  light: <Sun aria-hidden />,
  dark: <Moon aria-hidden />,
  system: <Monitor aria-hidden />,
};

/** Language, colour theme, layout, the account's own pages and sign-out. */
function AccountPanel({ onDone }: { onDone: () => void }) {
  const { t, language, setLanguage } = useLanguage();
  const { choice, setChoice } = useTheme();
  const { state, logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const role = state.status === "authenticated" ? state.user.role : null;
  const marketRole = role !== null && MARKET_ROLES.has(role);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  }

  const row =
    "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 [&_svg]:size-[18px] [&_svg]:text-muted-foreground";

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{t("Language")}</p>
        <SegmentedControl
          label={t("Language")}
          value={language}
          onChange={setLanguage}
          stretch
          options={[
            { value: "en", label: "English" },
            { value: "bn", label: "বাংলা" },
          ]}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{t("Colour theme")}</p>
        <SegmentedControl
          label={t("Colour theme")}
          value={choice}
          onChange={setChoice}
          stretch
          options={THEME_CHOICES.map((option) => ({ value: option.value, label: t(option.label), icon: THEME_ICONS[option.value] }))}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{t("Layout")}</p>
        <ViewModeSwitch className="flex w-full [&>button]:flex-1" />
      </div>
      <div className="-mx-1 space-y-0.5 border-t pt-3">
        {marketRole && (
          <Link to="/reputation" onClick={onDone} className={row}>
            <Star />
            {t("Reviews & reputation")}
          </Link>
        )}
        {marketRole && (
          <Link to="/account" onClick={onDone} className={row}>
            <Settings />
            {t("Account settings")}
          </Link>
        )}
        <button type="button" onClick={signOut} disabled={signingOut} className={row}>
          {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
          {t("Logout")}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// page transitions
// ---------------------------------------------------------------------------
/**
 * Each new page fades and rises 8px into place (240ms, transform and opacity only); going
 * back keeps the scroll position, going forward starts at the top. Nothing remounts.
 */
function PageTransition({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(pathname);

  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (navigationType !== "POP") window.scrollTo(0, 0);
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    ref.current?.animate?.(
      [
        { opacity: 0, transform: "translate3d(0, 8px, 0)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, [pathname, navigationType]);

  return <div ref={ref}>{children}</div>;
}
