import { createContext, useContext, useState, type ReactNode } from "react";
import { initialListings } from "./mock-data";
import type { Listing, Role } from "../lib/market";

function useMarketState() {
  const [role, setRole] = useState<Role>("buyer");
  const [identity, setIdentity] = useState("B001");
  const [listings, setListings] = useState<Listing[]>(initialListings);
  return { role, setRole, identity, setIdentity, listings, setListings };
}
const MarketContext = createContext<ReturnType<typeof useMarketState> | null>(null);
export function MarketProvider({ children }: { children: ReactNode }) {
  const value = useMarketState();
  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}
export function useMarket() {
  const value = useContext(MarketContext);
  if (!value) throw new Error("MarketProvider required");
  return value;
}