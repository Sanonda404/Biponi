import {
  ClipboardCheck,
  ClipboardList,
  Gavel,
  HandCoins,
  Handshake,
  History,
  Landmark,
  LayoutDashboard,
  MapPinned,
  MessagesSquare,
  Package,
  Route,
  ScrollText,
  ShieldCheck,
  ShoppingBasket,
  Sprout,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type NavRole = "farmer" | "buyer" | "driver" | "admin";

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
  /** Sub-options rendered in the top bar when this section is active. */
  subItems?: SubNavItem[];
}

export interface NavGroup {
  label: string;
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
}

const NAV: Record<NavRole, RoleNav> = {
  farmer: {
    role: "farmer",
    menuLabel: "Farmer menu",
    groups: [
      {
        label: "My Farm",
        items: [
          {
            id: "home",
            to: "/",
            label: "Home",
            short: "Home",
            icon: LayoutDashboard,
            subItems: [
              { to: "/", label: "Overview" },
              { to: "/wallet", label: "Wallet" },
              { to: "/baki", label: "Baki" },
              { to: "/reputation", label: "My Badge" },
              { to: "/help", label: "Help"}
            ],
          },
          {
            id: "sell",
            to: "/listings",
            label: "Sell Crops",
            short: "Sell",
            icon: Package,
            subItems: [
              { to: "/listings", label: "My Posts" },
              { to: "/buy-demands/eligible", label: "Buyer Demands", matchPrefixes: ["/buy-demands"] },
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
              { to: "/deliveries", label: "Deliveries" },
              { to: "/samples", label: "Samples" },
            ],
          },
          {
            id: "crops",
            to: "/crops",
            label: "My Crops & Market",
            short: "Crops",
            icon: Sprout,
            subItems: [
              { to: "/crops", label: "My Crops" },
              // A "Marketplace" sub-tab linked to /marketplace, which has no route (farmers got "Page not
              // found"); "/" is the farmer's dashboard. Add it back once there is a farmer market page.
              { to: "/crop-reco", label: "Best Crops" },
              { to: "/price-advisor", label: "Future Prices" },
              { to: "/crop-map", label: "Crop Map", matchPrefixes: ["/agricultural-intelligence"] },
            ],
          },
        ],
      },
    ],
    bottom: ["home", "sell", "orders", "crops"],
    action: { id: "new-listing", label: "Post a crop" },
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
            label: "Buy Crops",
            short: "Buy",
            icon: ShoppingBasket,
            subItems: [
              { to: "/", label: "Marketplace" },
              { to: "/buy-requests", label: "Bulk Demands" },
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
              { to: "/payments", label: "Payments" },
              { to: "/baki", label: "Baki" },
            ],
          },
          {
            id: "insights",
            to: "/agricultural-intelligence",
            label: "Prices & Badge",
            short: "Prices",
            icon: MapPinned,
            subItems: [
              { to: "/agricultural-intelligence", label: "Crop Prices & Map", matchPrefixes: ["/price-advisor", "/crop-map"] },
              { to: "/reputation", label: "My Badge" },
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
            label: "Earnings & Badge",
            short: "Earnings",
            icon: Wallet,
            subItems: [
              { to: "/wallet", label: "Wallet" },
              { to: "/reputation", label: "My Badge" },
            ],
          },
        ],
      },
    ],
    bottom: ["active", "jobs", "history", "earnings"],
  },

  admin: {
    role: "admin",
    menuLabel: "Admin menu",
    groups: [
      {
        label: "Overview",
        items: [{ id: "dashboard", to: "/admin", label: "Dashboard", short: "Home", icon: LayoutDashboard }],
      },
      {
        label: "People",
        items: [
          { id: "users", to: "/admin/users", label: "Users", short: "Users", icon: Users },
          { id: "drivers", to: "/admin/drivers", label: "Drivers", short: "Drivers", icon: Truck },
          { id: "agents", to: "/admin/agents", label: "Agents and districts", short: "Agents", icon: MapPinned },
        ],
      },
      {
        label: "Moderation",
        items: [
          // Migration 011: new listings from districts without an agent wait for an admin.
          { id: "listings", to: "/admin/listings", label: "Listing review", short: "Listings", icon: ClipboardCheck },
          { id: "reviews", to: "/admin/reviews", label: "Review moderation", short: "Reviews", icon: ShieldCheck },
          { id: "disputes", to: "/admin/disputes", label: "Disputes", short: "Disputes", icon: Gavel },
        ],
      },
      {
        label: "Money",
        items: [
          { id: "orders", to: "/admin/orders", label: "Orders", short: "Orders", icon: Package },
          { id: "finance", to: "/admin/finance", label: "Finance", short: "Finance", icon: Landmark },
          { id: "baki", to: "/admin/baki", label: "Baki", short: "Baki", icon: HandCoins },
          { id: "audit", to: "/admin/audit", label: "Audit trail", short: "Audit", icon: ScrollText },
        ],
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
  return nav.bottom
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is NavItem => !!item);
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