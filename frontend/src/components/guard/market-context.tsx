import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { initialListings } from "../mock-data";
import { people, rememberPerson, type Listing, type Person } from "../../lib/market";
import { DEMO_MODE } from "../../lib/account";

/**
 * Marketplace state for the signed-in account.
 *
 * `account` is the authenticated backend user. `me` is the participant the UI acts as:
 * always the account itself, except in VITE_DEMO_MODE where the header can switch to
 * the mock demo identities. Listings remain in-memory demo data.
 */
function useMarketState(account: Person) {
  // Make the real account known to the demo helpers (names, group members, offers).
  useMemo(() => rememberPerson(account), [account]);

  const [actingAs, setActingAs] = useState<string | null>(null);
  const [listings, setListings] = useState<Listing[]>(initialListings);

  const me =
    (DEMO_MODE && actingAs ? people.find((p) => p.id === actingAs) : undefined) ?? account;

  return {
    account,
    me,
    role: me.role,
    demoMode: DEMO_MODE,
    /** Demo mode only: act as a mock identity (null returns to your own account). */
    actAs: (id: string | null) => setActingAs(DEMO_MODE && id !== account.id ? id : null),
    listings,
    setListings,
  };
}
const MarketContext = createContext<ReturnType<typeof useMarketState> | null>(null);
export function MarketProvider({ account, children }: { account: Person; children: ReactNode }) {
  const value = useMarketState(account);
  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}
export function useMarket() {
  const value = useContext(MarketContext);
  if (!value) throw new Error("MarketProvider required");
  return value;
}
/** The market state when a MarketProvider is mounted (the moderator pages have none). */
// eslint-disable-next-line react-refresh/only-export-components -- sits beside useMarket, which has the same shape
export function useOptionalMarket() {
  return useContext(MarketContext);
}
