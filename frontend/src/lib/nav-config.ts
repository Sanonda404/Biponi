import {
  Activity,
  BadgeCheck,
  ClipboardCheck,
  ClipboardList,
  Gavel,
  HandCoins,
  Handshake,
  History,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  MapPinned,
  MessagesSquare,
  Package,
  Route,
  ScrollText,
  ShieldCheck,
  ShoppingBasket,
  Truck,
  Users,
  Wallet,
  PiggyBank,
  type LucideIcon,
} from "lucide-react";

export type NavRole = "farmer" | "buyer" | "driver" | "admin" | "agent";

export interface SubNavItem {
  to: string;
  label: string;
  /** Extra path prefixes that keep this sub-tab highlighted. */
  matchPrefixes?: string[];
}

export interface NavItem {
  id: string;
  to: string;
  label: string;
  /** Short 1-word label for the text-only mobile bottom bar. */
  short: string;
  icon: LucideIcon;
  /** Shows the count of offers and messages waiting (buyers and farmers). */
  badge?: "trade";
  /** Admins and agents: the sum of these counts of work waiting there (see AttentionKey). */
  attention?: readonly AttentionKey[];
  /** Sub-options rendered in the top bar when this section is active. */
  subItems?: SubNavItem[];
  /** The full sidebar lists subItems under this entry (open/close in place). */
  expandable?: boolean;
}

/**
 * Work counts the menu can show: an admin's (see Attention in admin-api) and a district
 * agent's (from GET /api/district-agents/overview, see agentAttention).
 */
export type AttentionKey =
  | "listings_pending"
  | "drivers_pending"
  | "disputes_open"
  | "reviews_reported"
  | "withdrawals_pending"
  | "refunds_pending"
  | "deliveries_need_help"
  | "agent_listings_pending"
  | "agent_help_open";

/** A district agent's menu counts from their overview (posts to review, open help requests). */
export function agentAttention(overview: {
  listings_pending: number;
  help_open: number;
}): Partial<Record<AttentionKey, number>> {
  return { agent_listings_pending: overview.listings_pending, agent_help_open: overview.help_open };
}

export interface NavGroup {
  label: string;
  /** Optional colour marker for the group label (admin area colours). */
  dot?: string;
  items: NavItem[];
}

export interface RoleNav {
  role: NavRole;
  menuLabel: string;
  groups: NavGroup[];
  /** Exactly 4 ids shown as text-only tabs in the mobile bottom bar (no "More" button). */
  bottom: string[];
  /** The role's main contextual action, shown in the top bar. */
  action?: { id: "new-listing"; label: string };
  /** Smaller menu rows (the admin menu has more entries and is used on desktop). */
  dense?: boolean;
}

const NAV: Record<NavRole, RoleNav> = {
  // One left menu: money, Baki and BRAC partner services are one entry ("Finance & Agricultural
  // Supplies"); Help is in the top bar and reviews in the profile menu, not the sidebar.
  // "Create a Post" is the menu's main button (action).
  farmer: {
    role: "farmer",
    menuLabel: "Farmer menu",
    groups: [
      {
        label: "Main",
        items: [
          {
            id: "home",
            to: "/",
            label: "Overview",
            short: "Home",
            icon: LayoutDashboard,
            // The top bar on every Home page: only these three.
            subItems: [
              { to: "/", label: "Overview" },
              { to: "/offline-demo", label: "Offline Demo" },
              { to: "/help", label: "Help" },
            ],
          },
          {
            id: "sell",
            to: "/listings",
            label: "My Products",
            short: "Products",
            icon: Package,
            subItems: [
              { to: "/listings", label: "My Products" },
              { to: "/crops", label: "What I Produce" },
              { to: "/buy-demands/eligible", label: "Buy Posts", matchPrefixes: ["/buy-demands"] },
              { to: "/group-deals", label: "Group Selling" },
            ],
          },
          {
            id: "orders",
            to: "/negotiations",
            label: "Orders & Offers",
            short: "Orders",
            icon: Handshake,
            badge: "trade",
            subItems: [
              { to: "/negotiations", label: "Offers & Chats" },
              { to: "/orders", label: "Orders" },
              { to: "/samples", label: "Samples" },
            ],
          },
          { id: "deliveries", to: "/deliveries", label: "Deliveries", short: "Deliveries", icon: Truck },
          {
            id: "market",
            to: "/agricultural-intelligence",
            label: "Product Market",
            short: "Market",
            icon: MapPinned,
            subItems: [
              { to: "/agricultural-intelligence", label: "Market Map", matchPrefixes: ["/crop-map"] },
              // Crop-specific advice keeps its crop wording: it does not cover fish, meat or eggs.
              { to: "/crop-reco", label: "Best Crops" },
              { to: "/price-advisor", label: "Future Prices" },
            ],
          },
        ],
      },
      {
        label: "Account",
        items: [
          {
            id: "finance",
            to: "/wallet",
            label: "Finance & Agricultural Supplies",
            short: "Finance",
            icon: Wallet,
            // One sidebar entry. Its pages show as tabs in the top bar: the wallet (balance and
            // transactions), Baki (credit) and the BRAC partner page (loans, savings, supplies).
            subItems: [
              { to: "/wallet", label: "Wallet" },
              { to: "/baki", label: "Baki" },
              { to: "/supplies-finance", label: "BRAC Loans & Supplies" },
            ],
          },
        ],
      },
    ],
    // Help is in the top bar only (Overview's tabs, and a Help button on every other page).
    bottom: ["home", "sell", "orders", "finance"],
    action: { id: "new-listing", label: "Create a Post" },
  },

  buyer: {
    role: "buyer",
    menuLabel: "Buyer menu",
    groups: [
      {
        label: "Buy & Track",
        items: [
          {
            id: "buy",
            to: "/",
            label: "Buy Products",
            short: "Buy",
            icon: ShoppingBasket,
            subItems: [
              { to: "/", label: "Marketplace" },
              { to: "/buy-requests", label: "Buy Posts" },
              { to: "/group-deals", label: "Group Buying" },
            ],
          },
          {
            id: "offers",
            to: "/negotiations",
            label: "Offers & Chats",
            short: "Offers",
            icon: MessagesSquare,
            badge: "trade",
            subItems: [
              { to: "/negotiations", label: "Offers & Chats" },
              { to: "/samples", label: "Samples" },
            ],
          },
          {
            id: "orders",
            to: "/orders",
            label: "Orders & Delivery",
            short: "Orders",
            icon: Truck,
            subItems: [
              { to: "/orders", label: "My Orders" },
              { to: "/deliveries", label: "Deliveries" },
            ],
          },
          {
            id: "insights",
            to: "/agricultural-intelligence",
            label: "Market & Reputation",
            short: "Market",
            icon: MapPinned,
            subItems: [
              { to: "/agricultural-intelligence", label: "Market Intelligence", matchPrefixes: ["/crop-map"] },
               { to: "/buyer/price-advisor", label: "Price Advisor" },
              { to: "/reputation", label: "Review & Reputation" },
            ],
          },
          {
            id: "finance",
            to: "/payments",
            label: "Savings & Financing",
            short: "Finance",
            icon: PiggyBank,
            // Opens in place in the sidebar, with two pages. Wallet: buyers have no Biponi wallet
            // balance (that is for farmers and drivers), so it is their payments, with Baki (credit)
            // one click away. Financial Services: partner providers, BRAC among them.
            expandable: true,
            subItems: [
              { to: "/payments", label: "Wallet", matchPrefixes: ["/baki"] },
              { to: "/supplies-finance", label: "Financial Services" },
            ],
          },
        ],
      },
    ],
    bottom: ["buy", "offers", "orders", "insights"],
  },

  driver: {
    role: "driver",
    menuLabel: "Driver menu",
    groups: [
      {
        label: "Deliveries",
        items: [
          {
            id: "active",
            to: "/",
            label: "Active Trips",
            short: "Active",
            icon: Route,
          },
          {
            id: "jobs",
            to: "/?jobs=requests",
            label: "Find Jobs",
            short: "Jobs",
            icon: ClipboardList,
            subItems: [
              { to: "/?jobs=requests", label: "Available Jobs" },
              { to: "/?jobs=offers", label: "My Offers" },
            ],
          },
          {
            id: "history",
            to: "/?jobs=completed",
            label: "Trip History",
            short: "History",
            icon: History,
          },
          {
            id: "earnings",
            to: "/wallet",
            label: "Earnings & Reputation",
            short: "Earnings",
            icon: Wallet,
            subItems: [
              { to: "/wallet", label: "My Wallet" },
              { to: "/reputation", label: "Review & Reputation" },
            ],
          },
        ],
      },
    ],
    bottom: ["active", "jobs", "history", "earnings"],
  },

  // Grouped by the job an admin is doing (17 Dec): people, the marketplace and its orders,
  // money, trust, and the system record. Every admin page keeps its route; the global audit
  // trail sits apart from Finance, whose own tab holds the financial audit log. Badges count
  // work waiting (GET /api/admin/attention).
  admin: {
    role: "admin",
    menuLabel: "Admin menu",
    dense: true,
    groups: [
      {
        label: "Overview",
        items: [{ id: "dashboard", to: "/admin", label: "Dashboard", short: "Home", icon: LayoutDashboard }],
      },
      {
        label: "People and access",
        dot: "bg-sky-500",
        items: [
          { id: "users", to: "/admin/users", label: "Users", short: "Users", icon: Users },
          { id: "drivers", to: "/admin/drivers", label: "Drivers", short: "Drivers", icon: Truck, attention: ["drivers_pending"] },
          { id: "agents", to: "/admin/agents", label: "District agents", short: "Agents", icon: MapPinned },
        ],
      },
      {
        label: "Marketplace",
        dot: "bg-amber-500",
        items: [
          // Migration 011: new listings from districts without an agent wait for an admin.
          { id: "listings", to: "/admin/listings", label: "Listing review", short: "Listings", icon: ClipboardCheck,
            attention: ["listings_pending"] },
          { id: "orders", to: "/admin/orders", label: "Orders and deliveries", short: "Orders", icon: Package,
            attention: ["deliveries_need_help"] },
        ],
      },
      {
        label: "Finance",
        dot: "bg-teal-500",
        items: [
          { id: "finance", to: "/admin/finance", label: "Payments and payouts", short: "Finance", icon: Landmark,
            attention: ["withdrawals_pending", "refunds_pending"] },
          { id: "baki", to: "/admin/baki", label: "Baki", short: "Baki", icon: HandCoins },
        ],
      },
      {
        label: "Trust and safety",
        dot: "bg-rose-500",
        items: [
          { id: "disputes", to: "/admin/disputes", label: "Disputes", short: "Disputes", icon: Gavel, attention: ["disputes_open"] },
          { id: "reviews", to: "/admin/reviews", label: "Review moderation", short: "Reviews", icon: ShieldCheck,
            attention: ["reviews_reported"] },
        ],
      },
      {
        label: "System",
        dot: "bg-slate-400",
        items: [{ id: "audit", to: "/admin/audit", label: "Audit trail", short: "Audit", icon: ScrollText }],
      },
    ],
    bottom: [],
  },

  // District agents: the farmers of their district, the posts waiting for their review and the
  // farmers' help requests (badges: GET /api/district-agents/overview).
  agent: {
    role: "agent",
    menuLabel: "Agent menu",
    groups: [
      {
        label: "My District",
        items: [
          { id: "dashboard", to: "/agent", label: "Dashboard", short: "Home", icon: LayoutDashboard },
          { id: "farmers", to: "/agent/farmers", label: "Farmers", short: "Farmers", icon: Users },
          { id: "buyers", to: "/agent/buyers", label: "Buyer verification", short: "Buyers", icon: BadgeCheck },
          { id: "samples", to: "/agent/samples", label: "Sample deliveries", short: "Samples", icon: Truck },
          { id: "listings", to: "/agent/listings", label: "Review Listings", short: "Review", icon: ClipboardCheck,
            attention: ["agent_listings_pending"] },
          { id: "help", to: "/agent/messages", label: "Help Farmers", short: "Help", icon: LifeBuoy,
            attention: ["agent_help_open"] },
          { id: "activity", to: "/agent/activity", label: "My Activity", short: "Activity", icon: Activity },
        ],
      },
    ],
    bottom: ["dashboard", "farmers", "listings", "help"],
  },
};

export function navFor(role: string | null | undefined): RoleNav | null {
  return role && role in NAV ? NAV[role as NavRole] : null;
}

export function allItems(nav: RoleNav): NavItem[] {
  return nav.groups.flatMap((group) => group.items);
}

export function bottomItems(nav: RoleNav): NavItem[] {
  const items = allItems(nav);
  return nav.bottom
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is NavItem => !!item);
}

/**
 * True when the phone's bottom bar cannot hold every section (or the role has none), so the top
 * bar shows a menu button that opens the full menu: no section is ever out of reach on a phone.
 */
export function needsMenuSheet(nav: RoleNav): boolean {
  const bottom = new Set(nav.bottom);
  return allItems(nav).some((item) => !bottom.has(item.id));
}

function splitTarget(to: string): { path: string; query: URLSearchParams } {
  const [path, query = ""] = to.split("?");
  return { path, query: new URLSearchParams(query) };
}

export function matchesRoute(
  targetTo: string,
  pathname: string,
  search: string,
  extraPrefixes: string[] = [],
): number {
  const current = new URLSearchParams(search);
  const { path, query } = splitTarget(targetTo);
  const candidates = [path, ...extraPrefixes];

  const matched = candidates.find((candidate) =>
    candidate === "/"
      ? pathname === "/"
      : pathname === candidate || pathname.startsWith(`${candidate}/`),
  );
  if (!matched) return -1;

  let queryMatches = true;
  query.forEach((value, key) => {
    if (current.get(key) !== value) queryMatches = false;
  });
  if (!queryMatches) return -1;

  return matched.length * 10 + [...query.keys()].length;
}

/**
 * Finds the active top-level section (checking both the item's main `to` and all of its
 * `subItems` so clicking any sub-tab keeps the parent section highlighted).
 */
export function activeItem(nav: RoleNav, pathname: string, search: string): NavItem | null {
  let best: { item: NavItem; score: number } | null = null;

  for (const item of allItems(nav)) {
    const targets: { to: string; prefixes?: string[] }[] = [
      { to: item.to },
      ...(item.subItems ?? []).map((sub) => ({
        to: sub.to,
        prefixes: sub.matchPrefixes,
      })),
    ];

    for (const target of targets) {
      const score = matchesRoute(target.to, pathname, search, target.prefixes);
      if (score >= 0 && (!best || score > best.score)) {
        best = { item, score };
      }
    }
  }

  return best?.item ?? null;
}

export function activeItemId(nav: RoleNav, pathname: string, search: string): string | null {
  return activeItem(nav, pathname, search)?.id ?? null;
}
/**
 * The badge of a menu entry: offers and messages waiting (buyers, farmers), or the admin work
 * waiting behind it (the sum of its attention counts). "9+" above nine; null when nothing waits.
 */
export function menuBadge(
  item: NavItem,
  waiting: string | null,
  counts: Partial<Record<AttentionKey, number>> | null,
): string | null {
  if (item.badge === "trade") return waiting;
  if (!item.attention || !counts) return null;
  const total = item.attention.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  if (total < 1) return null;
  return total > 9 ? "9+" : String(total);
}
