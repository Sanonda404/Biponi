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
  ChevronDown,
  Loader2,
  LifeBuoy,
  LogOut,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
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
import { adminApi } from "../../lib/admin-api";
import { districtAgentApi } from "../../api/districtAgentApi";
import { badgeCount } from "../../lib/trade-format";
import { unreadLabel } from "../../lib/chat-format";
import { THEME_CHOICES, type ThemeChoice } from "../../lib/theme";
import {
  activeItem,
  allItems,
  agentAttention,
  bottomItems,
  needsMenuSheet,
  matchesRoute,
  menuBadge,
  navFor,
  type NavItem,
  type RoleNav,
  type SubNavItem,
} from "../../lib/nav-config";
import { ShellContext, type ListingCreatedListener } from "../../lib/shell-context";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../ui/sheet";
import { NotificationBell } from "../transport/NotificationBell";
import { FloatingChat } from "../chat/FloatingChat";
import { CreateListingModal } from "../farmer/listings/CreateListingModal";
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

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const { state } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const nav = navFor(user?.role);
  const location = useLocation();
  const currentSection = nav ? activeItem(nav, location.pathname, location.search) : null;
  const active = currentSection?.id ?? null;

  const trades = nav?.role === "farmer" || nav?.role === "buyer";
  // One small request every 30 s: the menu badge and the floating chat's unread count and
  // new-message toasts all read it (no second poll).
  const summary = useLiveResource(
    trades ? "trade-summary" : null,
    (signal) => tradeApi.summary(signal),
    { pollMs: 30_000 },
  );
  // Re-check on every page change, so the badge drops as soon as a conversation has been read.
  const refreshSummary = summary.refresh;
  useEffect(() => {
    if (trades) refreshSummary();
  }, [location.pathname, trades, refreshSummary]);
  const waiting =
    summary.state.status === "success"
      ? badgeCount(summary.state.data.offers_awaiting_me + summary.state.data.unread_messages)
      : null;
  // Admins: counts of work waiting, for the menu's badges (one cheap request a minute).
  const attention = useLiveResource(
    nav?.role === "admin" ? "admin-attention" : null,
    (signal) => adminApi.attention(signal),
    { pollMs: 60_000 },
  );
  // District agents: posts waiting for their review and open help requests, the same way.
  const agentOverview = useLiveResource(
    nav?.role === "agent" ? "agent-attention" : null,
    (signal) => districtAgentApi.overview(signal),
    { pollMs: 60_000 },
  );
  const counts =
    attention.state.status === "success"
      ? attention.state.data
      : agentOverview.state.status === "success"
        ? agentAttention(agentOverview.state.data)
        : null;
  const badgeFor = useCallback((item: NavItem) => menuBadge(item, waiting, counts), [waiting, counts]);

  const market = useOptionalMarket();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  // Sidebar by width: desktop (1024px+) a full menu that can collapse; tablets (768-1023px) the
  // compact icon rail (labels as tooltips); phones a drawer plus the bottom tab bar.
  const desktop = useMediaQuery(DESKTOP_QUERY);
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

  // Chat (farmers and buyers: negotiation messages; district agents: farmers' help requests),
  // opened from the menu's "Messages" entry. The unread count comes from the polls above.
  const [chatOpen, setChatOpen] = useState(false);
  const chatUnread = trades
    ? summary.state.status === "success" ? summary.state.data.unread_messages : null
    : nav?.role === "agent" && agentOverview.state.status === "success" ? agentOverview.state.data.help_open : null;
  const chat: ChatEntry | null =
    trades || nav?.role === "agent"
      ? { badge: unreadLabel(chatUnread), open: chatOpen, toggle: () => setChatOpen((value) => !value), help: !trades }
      : null;

  return (
    <ShellContext.Provider value={shell}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t("Skip to content")}
      </a>
      <div className="min-h-dvh bg-background md:flex">
        {nav && (
          <Sidebar
            nav={nav}
            active={active}
            collapsed={collapsed || !desktop}
            onToggle={toggleCollapsed}
            badgeFor={badgeFor}
            onAction={runAction}
            chat={chat}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar
            nav={nav}
            currentSection={currentSection}
            onAction={runAction}
            chat={chat}
            menu={nav && needsMenuSheet(nav) ? <MobileMenu nav={nav} active={active} badgeFor={badgeFor} chat={chat} /> : null}
          />
          {market?.demoMode && <DemoBar />}
          <main id="main" tabIndex={-1} className="flex-1 pb-20 focus:outline-none md:pb-0">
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

      {/* Mobile bottom bar: 4 clean text-only tabs, no icons, no "More" button */}
      {nav && nav.bottom.length > 0 && (
        <BottomNav nav={nav} active={active} badgeFor={badgeFor} />
      )}

      {/* Chat panel: negotiation messages (farmers, buyers) or help requests (agents), opened
          from the menu's Messages entry; full screen on phones, a right-hand panel above. */}
      {trades ? (
        <FloatingChat
          mode="trade"
          unread={chatUnread}
          onSeen={summary.refresh}
          open={chatOpen}
          onOpenChange={setChatOpen}
        />
      ) : nav?.role === "agent" ? (
        <FloatingChat
          mode="help"
          unread={chatUnread}
          onSeen={agentOverview.refresh}
          open={chatOpen}
          onOpenChange={setChatOpen}
        />
      ) : null}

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
      <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <Sprout className="size-5" aria-hidden />
      </span>
      {!compact && <span className="font-display text-xl font-bold tracking-tight">{t("Biponi")}</span>}
    </Link>
  );
}

function CountBadge({
  value,
  active = false,
  className,
  srLabel = "waiting",
}: {
  value: string;
  active?: boolean;
  className?: string;
  srLabel?: string;
}) {
  const { t } = useLanguage();
  return (
    <span
      className={cn(
        "inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold tabular",
        active
          ? "bg-primary-foreground text-primary"
          : "bg-clay text-clay-foreground",
        className,
      )}
    >
      {t(value)}
      <span className="sr-only"> {t(srLabel)}</span>
    </span>
  );
}

type BadgeFor = (item: NavItem) => string | null;

/** The menu's chat entry: unread count, and whether the panel is open. */
interface ChatEntry {
  badge: string | null;
  open: boolean;
  toggle: () => void;
  /** District agents: the entry opens farmers' help requests. */
  help: boolean;
}

const chatLabel = "Messages";
const chatUnreadLabel = (chat: ChatEntry) => (chat.help ? "open help requests" : "unread messages");

/** "Messages" in the sidebar and the menu sheet. Collapsed: the icon, a small count and a tooltip. */
function ChatNavButton({
  chat,
  collapsed = false,
  onNavigate,
}: {
  chat: ChatEntry;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useLanguage();
  const name = t(chatLabel);
  const tip = chat.badge ? `${name}: ${t(chat.badge)} ${t(chatUnreadLabel(chat))}` : name;
  return (
    <button
      type="button"
      onClick={() => {
        onNavigate?.();
        chat.toggle();
      }}
      aria-expanded={chat.open}
      aria-haspopup="dialog"
      title={collapsed ? tip : undefined}
      className={cn(
        "relative flex min-h-12 w-full items-center gap-3.5 rounded-xl px-3.5 py-2.5 text-left text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        collapsed && "justify-center px-0",
        chat.open
          ? "bg-primary text-primary-foreground shadow-xs"
          : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
    >
      <MessageCircle className="size-5 shrink-0" aria-hidden />
      <span className={cn("min-w-0 flex-1 truncate", collapsed && "sr-only")}>{name}</span>
      {chat.badge && (
        <CountBadge
          value={chat.badge}
          active={chat.open}
          srLabel={chatUnreadLabel(chat)}
          className={cn(collapsed && "absolute right-1.5 top-1 min-w-5 px-1 text-[11px]")}
        />
      )}
    </button>
  );
}

/** The menu's groups and entries (desktop sidebar and the admin's phone/tablet menu). */
function NavGroups({
  nav,
  active,
  collapsed = false,
  badgeFor,
  onNavigate,
  messages,
}: {
  nav: RoleNav;
  active: string | null;
  collapsed?: boolean;
  badgeFor: BadgeFor;
  onNavigate?: () => void;
  /** The Messages entry: listed after Deliveries when the menu has it, otherwise first. */
  messages?: ReactNode;
}) {
  const { t } = useLanguage();
  const dense = Boolean(nav.dense);
  const messagesAfter = messages && allItems(nav).some((i) => i.id === "deliveries") ? "deliveries" : null;
  return (
    <>
      {messages && !messagesAfter && messages}
      {nav.groups.map((group) => (
        <div key={group.label} className={dense ? "space-y-0.5" : "space-y-1.5"}>
          <p
            className={cn(
              "flex items-center gap-2 px-3 text-xs font-bold uppercase tracking-wider text-muted-foreground",
              dense ? "pt-1" : "pt-2",
              collapsed && "sr-only",
            )}
          >
            {group.dot && <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", group.dot)} />}
            {t(group.label)}
          </p>
          <ul className={dense ? "space-y-0.5" : "space-y-1.5"}>
            {group.items.flatMap((item) => [(() => {
              const current = item.id === active;
              const Icon = item.icon;
              const badge = badgeFor(item);
              if (item.expandable && item.subItems?.length && !collapsed) {
                return (
                  <li key={item.id}>
                    <ExpandableNavItem item={item} current={current} dense={dense} onNavigate={onNavigate} />
                  </li>
                );
              }
              return (
                <li key={item.id}>
                  <Link
                    to={item.to}
                    onClick={onNavigate}
                    aria-current={current ? "page" : undefined}
                    title={collapsed ? t(item.label) : undefined}
                    className={cn(
                      "relative flex items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      dense
                        ? "min-h-10 gap-3 px-3 py-2 text-sm font-semibold"
                        : "min-h-12 gap-3.5 px-3.5 py-2.5 text-base font-semibold",
                      collapsed && "justify-center px-0",
                      current
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon className={cn("shrink-0", dense ? "size-[18px]" : "size-5")} aria-hidden />
                    <span className={cn("min-w-0 flex-1 truncate", collapsed && "sr-only")}>
                      {t(item.label)}
                    </span>
                    {badge && (
                      <CountBadge
                        value={badge}
                        active={current}
                        className={cn(collapsed && "absolute right-1.5 top-1 min-w-5 px-1 text-[11px]")}
                      />
                    )}
                  </Link>
                </li>
              );
            })(), ...(item.id === messagesAfter ? [<li key="nav-messages">{messages}</li>] : [])])}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * A sidebar entry that opens in place to show its pages (e.g. Finance & Supplies: Wallet, Baki
 * and the partner services). Open while one of its pages is showing; the collapsed rail shows
 * only the icon, which links to the first page.
 */
function ExpandableNavItem({
  item,
  current,
  dense,
  onNavigate,
}: {
  item: NavItem;
  current: boolean;
  dense: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useLanguage();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(current);
  useEffect(() => {
    if (current) setOpen(true);
  }, [current]);
  const Icon = item.icon;
  const listId = `nav-${item.id}-pages`;
  const subs = item.subItems ?? [];
  const scores = subs.map((sub) => matchesRoute(sub.to, pathname, search, sub.matchPrefixes));
  const best = Math.max(-1, ...scores);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={listId}
        className={cn(
          "relative flex w-full items-center rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          dense ? "min-h-10 gap-3 px-3 py-2 text-sm font-semibold" : "min-h-12 gap-3.5 px-3.5 py-2.5 text-base font-semibold",
          current
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )}
      >
        <Icon className={cn("shrink-0", dense ? "size-[18px]" : "size-5")} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ul id={listId} className="mt-1 space-y-0.5 border-l-2 border-sidebar-border pl-3 ml-6">
          {subs.map((sub, index) => {
            const here = best >= 0 && scores[index] === best;
            return (
              <li key={sub.to}>
                <Link
                  to={sub.to}
                  onClick={onNavigate}
                  aria-current={here ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                    here
                      ? "bg-primary text-primary-foreground"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  )}
                >
                  <span className="min-w-0 truncate">{t(sub.label)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Phones and tablets, when the bottom bar cannot hold every section: the full menu in a side sheet. */
function MobileMenu({
  nav,
  active,
  badgeFor,
  chat,
}: {
  nav: RoleNav;
  active: string | null;
  badgeFor: BadgeFor;
  chat: ChatEntry | null;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const waitingTotal = nav.groups
    .flatMap((group) => group.items)
    .some((item) => badgeFor(item) !== null) || Boolean(chat?.badge);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="relative shrink-0 md:hidden"
        aria-label={t(nav.menuLabel)}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu className="size-5" />
        {waitingTotal && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-clay" aria-hidden />}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-[18rem] overflow-y-auto p-0">
          <SheetHeader className="border-b px-4 py-3">
            <SheetTitle>{t(nav.menuLabel)}</SheetTitle>
            <SheetDescription className="sr-only">{t(nav.menuLabel)}</SheetDescription>
          </SheetHeader>
          <nav aria-label={t(nav.menuLabel)} className="space-y-3 px-3 py-3">
            <NavGroups nav={nav} active={active} badgeFor={badgeFor} onNavigate={() => setOpen(false)} messages={chat && <ChatNavButton chat={chat} onNavigate={() => setOpen(false)} />} />
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sidebar: large, readable labels and strong active highlight on desktop; the compact icon rail
// on tablets (collapsed is forced there, and the collapse button is hidden)
// ---------------------------------------------------------------------------
function Sidebar({
  nav,
  active,
  collapsed,
  onToggle,
  badgeFor,
  onAction,
  chat,
}: {
  nav: RoleNav;
  active: string | null;
  collapsed: boolean;
  onToggle: () => void;
  badgeFor: BadgeFor;
  onAction?: () => void;
  chat: ChatEntry | null;
}) {
  const { t } = useLanguage();

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground transition-[width] duration-300 ease-[var(--ease-out-soft)] md:flex",
        collapsed ? "w-20" : "w-72",
      )}
    >
      <div className={cn("flex h-16 shrink-0 items-center", collapsed ? "justify-center" : "px-5")}>
        <Brand compact={collapsed} />
      </div>

      {nav.action && onAction && (
        <div className={cn("pb-3", collapsed ? "px-3" : "px-4")}>
          <Button
            type="button"
            size="lg"
            onClick={onAction}
            className={cn("min-h-12 w-full rounded-xl text-base font-bold", collapsed && "px-0")}
            aria-label={collapsed ? t(nav.action.label) : undefined}
            title={collapsed ? t(nav.action.label) : undefined}
          >
            <Plus className="size-5" />
            {!collapsed && t(nav.action.label)}
          </Button>
        </div>
      )}

      <nav
        aria-label={t(nav.menuLabel)}
        className={cn("no-scrollbar flex-1 overflow-y-auto px-3 pb-4", nav.dense ? "space-y-3" : "space-y-4")}
      >
        <NavGroups nav={nav} active={active} collapsed={collapsed} badgeFor={badgeFor} messages={chat && <ChatNavButton chat={chat} collapsed={collapsed} />} />
      </nav>

      <div className="hidden border-t p-3 lg:block">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? "Expand menu" : "Collapse menu")}
          className={cn(
            "flex min-h-11 w-full items-center gap-3 rounded-xl px-3.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            collapsed && "justify-center px-0",
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
          {!collapsed && t("Collapse menu")}
        </button>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Top bar + merged section sub-navbar (like CropToolsNavbar, for all sections)
// ---------------------------------------------------------------------------
function SectionSubNavbar({
  items,
  label,
  className,
}: {
  items: SubNavItem[];
  label: string;
  className?: string;
}) {
  const { t } = useLanguage();
  const { pathname, search } = useLocation();

  // Pick the highest-scoring matching sub-item so only one sub-tab highlights at a time.
  let activeIndex = -1;
  let bestScore = -1;
  items.forEach((sub, idx) => {
    const score = matchesRoute(sub.to, pathname, search, sub.matchPrefixes);
    if (score >= 0 && score > bestScore) {
      bestScore = score;
      activeIndex = idx;
    }
  });

  return (
    <nav
      aria-label={t(label)}
      className={cn("no-scrollbar flex items-center gap-2 overflow-x-auto", className)}
    >
      {items.map((sub, idx) => {
        const active = idx === activeIndex;
        return (
          <Link
            key={sub.to}
            to={sub.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center rounded-xl border px-4 py-1.5 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
              active
                ? "border-primary bg-primary text-primary-foreground shadow-xs"
                : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-muted/60",
            )}
          >
            {t(sub.label)}
          </Link>
        );
      })}
    </nav>
  );
}

function TopBar({
  nav,
  currentSection,
  onAction,
  menu,
  chat,
}: {
  nav: RoleNav | null;
  currentSection: NavItem | null;
  onAction?: () => void;
  /** Phones: the chat button sits in the top bar (the sidebar is hidden there). */
  chat?: ChatEntry | null;
  /** The phone/tablet menu button for roles without a bottom bar. */
  menu?: ReactNode;
}) {
  const { t } = useLanguage();
  const subItems = currentSection?.subItems ?? [];
  const hasSubItems = subItems.length > 0;

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 pt-safe backdrop-blur-[6px]">
      <div className="flex h-14 items-center gap-3 px-4 sm:px-6 lg:h-16 lg:px-8">
        {menu}
        {/* Phones with a menu: the menu button and the page title come first (no room for the logo). */}
        <Brand compact className={nav ? "hidden sm:flex md:hidden" : "lg:hidden"} />
        {currentSection && (
          <p className="min-w-0 truncate font-display text-lg font-bold lg:hidden">
            {t(currentSection.label)}
          </p>
        )}
        {!nav && <Brand className="hidden lg:flex" />}

        {/* Desktop: sub-options for the active section sit right inside the top bar */}
        {hasSubItems && (
          <SectionSubNavbar
            items={subItems}
            label={currentSection?.label ?? "Section navigation"}
            className="hidden lg:flex"
          />
        )}

        {!hasSubItems && nav?.role === "buyer" && <TopSearch />}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {nav?.action && onAction && (
            <Button
              type="button"
              size="sm"
              onClick={onAction}
              aria-label={t("Sell")}
              className="min-h-10 rounded-xl px-2.5 font-bold sm:px-3 md:hidden"
            >
              <Plus className="size-4" />
              <span className="hidden sm:inline">{t("Sell")}</span>
            </Button>
          )}
          {chat && <TopBarChatButton chat={chat} />}
          {nav?.role === "farmer" && !subItems.some((s) => s.to === "/help") && <TopBarHelpButton />}
          {nav && <NotificationBell />}
          <AccountMenu />
        </div>
      </div>

      {/* Mobile & tablet: sub-options appear as a clean scrollable strip directly below */}
      {hasSubItems && (
        <div className="border-t bg-muted/20 px-4 py-2 sm:px-6 lg:hidden">
          <SectionSubNavbar
            items={subItems}
            label={currentSection?.label ?? "Section navigation"}
          />
        </div>
      )}
    </header>
  );
}

/** Help lives in the top bar only (not the sidebar): Overview has it as a tab, other pages here. */
function TopBarHelpButton() {
  const { t } = useLanguage();
  return (
    <Button asChild variant="ghost" size="sm" className="min-h-10 shrink-0 gap-1.5 rounded-xl px-2.5 font-semibold">
      <Link to="/help" aria-label={t("Help")}>
        <LifeBuoy className="size-5" aria-hidden />
        <span className="hidden lg:inline">{t("Help")}</span>
      </Link>
    </Button>
  );
}

function TopBarChatButton({ chat }: { chat: ChatEntry }) {
  const { t } = useLanguage();
  const name = t(chatLabel);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="relative shrink-0 md:hidden"
      onClick={chat.toggle}
      aria-expanded={chat.open}
      aria-haspopup="dialog"
      aria-label={chat.badge ? `${name}: ${t(chat.badge)} ${t(chatUnreadLabel(chat))}` : name}
    >
      <MessageCircle className="size-5" aria-hidden />
      {chat.badge && (
        <span
          aria-hidden
          className="absolute -right-0.5 -top-0.5 inline-flex min-w-5 items-center justify-center rounded-full border-2 border-background bg-clay px-1 text-[11px] font-bold text-clay-foreground tabular"
        >
          {t(chat.badge)}
        </span>
      )}
    </Button>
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
        <span className="sr-only">{t("Search products")}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Search products, e.g. potato or rui")}
          className="h-10 w-full rounded-lg border bg-card pl-9 pr-3 text-sm transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-ring/30"
        />
      </label>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Mobile bottom bar: text-only, no icons, no "More" button, bold highlight
// ---------------------------------------------------------------------------
function BottomNav({
  nav,
  active,
  badgeFor,
}: {
  nav: RoleNav;
  active: string | null;
  badgeFor: BadgeFor;
}) {
  const { t } = useLanguage();
  const items = bottomItems(nav);

  return (
    <nav
      aria-label={t(nav.menuLabel)}
      className="app-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t bg-card/98 pb-safe shadow-sm backdrop-blur-[6px] md:hidden"
    >
      <div
        className="mx-auto grid max-w-xl gap-1.5 px-2 py-2"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const current = item.id === active;
          const badge = badgeFor(item);
          return (
            <Link
              key={item.id}
              to={item.to}
              aria-current={current ? "page" : undefined}
              className={cn(
                "relative flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-2 text-center text-sm font-bold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                current
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "bg-muted/40 text-foreground hover:bg-muted",
              )}
            >
              <span className="truncate">{t(item.short)}</span>
              {badge && (
                <CountBadge
                  value={badge}
                  active={current}
                  className="min-w-5 px-1.5 text-[11px]"
                />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Account menu: a popover on desktop, a bottom sheet on phones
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
// Page transitions
// ---------------------------------------------------------------------------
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