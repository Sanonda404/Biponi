// Role-aware navigation: one definition drives the desktop sidebar, the mobile bottom bar and
// the "More" sheet, so the three never disagree. Pure data and pure functions (tested).
//
// Organisation (decided from the routes and how each role works day to day):
// - Farmers sell: their dashboard, listings, offers and orders are one tap away; group selling,
//   buy posts, crops, samples and crop intelligence are secondary. "New listing" is the contextual action.
// - Buyers shop: the marketplace first, then offers, orders and delivery tracking.
// - Drivers work: the jobs board, open requests, their offers and history, all on one page
//   (/?jobs=...), so a delivery is never more than one tap away.
// - Farmers and drivers: the wallet (earnings, withdrawals, cash on delivery); buyers: payments.
// - Admins: the review queue and the finance console.
import {
  ClipboardList,
  FlaskConical,
  Handshake,
  History,
  Inbox,
  Landmark,
  LayoutDashboard,
  MapPinned,
  MessagesSquare,
  Package,
  Receipt,
  Route,
  Settings,
  ShieldCheck,
  ShoppingBasket,
  Sprout,
  Star,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type NavRole = "farmer" | "buyer" | "driver" | "admin";

export interface NavItem {
  id: string;
  to: string;
  label: string;
  /** Shorter label for the bottom bar. */
  short?: string;
  icon: LucideIcon;
  /** Shows the count of offers and messages waiting (buyers and farmers). */
  badge?: "trade";
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface RoleNav {
  role: NavRole;
  menuLabel: string;
  groups: NavGroup[];
  /** Ids shown in the mobile bottom bar (at most four; everything else is under "More"). */
  bottom: string[];
  /** The role's main contextual action, shown in the top bar. */
  action?: { id: "new-listing"; label: string };
}

const intelligence: NavItem = { id: "intelligence", to: "/agricultural-intelligence", label: "Crop intelligence", short: "Insights", icon: MapPinned };
const reputation: NavItem = { id: "reputation", to: "/reputation", label: "Reviews & reputation", short: "Reviews", icon: Star };
const account: NavItem = { id: "account", to: "/account", label: "Account settings", short: "Account", icon: Settings };

const NAV: Record<NavRole, RoleNav> = {
  farmer: {
    role: "farmer",
    menuLabel: "Farmer menu",
    groups: [
      {
        label: "Farm",
        items: [
          { id: "home", to: "/", label: "Dashboard", short: "Home", icon: LayoutDashboard },
          { id: "listings", to: "/listings", label: "My listings", short: "Listings", icon: Package },
          { id: "negotiations", to: "/negotiations", label: "Offers & messages", short: "Offers", icon: MessagesSquare, badge: "trade" },
          { id: "orders", to: "/orders", label: "Orders", icon: Handshake },
          { id: "deliveries", to: "/deliveries", label: "Deliveries", icon: Truck },
          { id: "wallet", to: "/wallet", label: "Wallet", icon: Wallet },
        ],
      },
      {
        label: "Grow & sell",
        items: [
          { id: "buy-posts", to: "/buy-demands/eligible", label: "Buyer Demands", short: "Demands", icon: ClipboardList },
          { id: "my-crops", to: "/crops", label: "My crops", short: "Crops", icon: Sprout },
          { id: "groups", to: "/group-deals", label: "Group selling", short: "Groups", icon: Users },
          { id: "samples", to: "/samples", label: "Samples", icon: FlaskConical },
          intelligence,
        ],
      },
      { label: "You", items: [reputation, account] },
    ],
    bottom: ["home", "listings", "negotiations", "orders"],
    action: { id: "new-listing", label: "New listing" },
  },
  buyer: {
    role: "buyer",
    menuLabel: "Buyer menu",
    groups: [
      {
        label: "Shop",
        items: [
          { id: "home", to: "/", label: "Marketplace", short: "Market", icon: ShoppingBasket },
          { id: "buy-posts", to: "/buy-requests", label: "Bulk Demands", short: "Demands", icon: ClipboardList },
          { id: "groups", to: "/group-deals", label: "Group buying", short: "Groups", icon: Users },
          intelligence,
        ],
      },
      {
        label: "My trades",
        items: [
          { id: "negotiations", to: "/negotiations", label: "Offers & messages", short: "Offers", icon: MessagesSquare, badge: "trade" },
          { id: "orders", to: "/orders", label: "Orders", icon: Handshake },
          { id: "payments", to: "/payments", label: "Payments", icon: Receipt },
          { id: "deliveries", to: "/deliveries", label: "Delivery tracking", short: "Deliveries", icon: Truck },
          { id: "samples", to: "/samples", label: "Samples", icon: FlaskConical },
        ],
      },
      { label: "You", items: [reputation, account] },
    ],
    bottom: ["home", "negotiations", "orders", "deliveries"],
  },
  driver: {
    role: "driver",
    menuLabel: "Driver menu",
    groups: [
      {
        label: "Work",
        items: [
          { id: "home", to: "/", label: "My deliveries", short: "Jobs", icon: Route },
          { id: "requests", to: "/?jobs=requests", label: "Available requests", short: "Requests", icon: Inbox },
          { id: "offers", to: "/?jobs=offers", label: "My offers", short: "Offers", icon: ClipboardList },
          { id: "history", to: "/?jobs=completed", label: "Delivery history", short: "History", icon: History },
          { id: "wallet", to: "/wallet", label: "Earnings & wallet", short: "Wallet", icon: Wallet },
        ],
      },
      { label: "Explore", items: [intelligence] },
      { label: "You", items: [reputation, account] },
    ],
    bottom: ["home", "requests", "offers", "history"],
  },
  admin: {
    role: "admin",
    menuLabel: "Admin menu",
    groups: [
      {
        label: "Moderation",
        items: [{ id: "reviews", to: "/admin/reviews", label: "Review moderation", short: "Reviews", icon: ShieldCheck }],
      },
      {
        label: "Money",
        items: [{ id: "finance", to: "/admin/finance", label: "Finance", icon: Landmark }],
      },
    ],
    bottom: [],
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
  return nav.bottom.map((id) => items.find((item) => item.id === id)).filter((item): item is NavItem => !!item);
}

/** Everything that is not in the bottom bar, still grouped. */
export function moreGroups(nav: RoleNav): NavGroup[] {
  return nav.groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !nav.bottom.includes(item.id)) }))
    .filter((group) => group.items.length > 0);
}

function splitTarget(to: string): { path: string; query: URLSearchParams } {
  const [path, query = ""] = to.split("?");
  return { path, query: new URLSearchParams(query) };
}

/**
 * The single nav item for this address: the deepest path match whose query parameters all
 * match (so /?jobs=requests wins over /), or null when the page is not in the menu.
 */
export function activeItemId(nav: RoleNav, pathname: string, search: string): string | null {
  const current = new URLSearchParams(search);
  let best: { id: string; score: number } | null = null;
  for (const item of allItems(nav)) {
    const { path, query } = splitTarget(item.to);
    const pathMatches = path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);
    if (!pathMatches) continue;
    let queryMatches = true;
    query.forEach((value, key) => {
      if (current.get(key) !== value) queryMatches = false;
    });
    if (!queryMatches) continue;
    const score = path.length * 10 + [...query.keys()].length;
    if (!best || score > best.score) best = { id: item.id, score };
  }
  return best?.id ?? null;
}