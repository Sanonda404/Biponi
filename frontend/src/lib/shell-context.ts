import { createContext, useContext, useEffect, useRef } from "react";
import type { ActiveListingItem } from "../types/types";

export type ListingCreatedListener = (listing: ActiveListingItem) => void;

export interface ShellValue {
  /** True inside the app shell (pages then render only their content). */
  inShell: boolean;
  /** Opens the shell's "New listing" form (farmers). */
  openNewListing: () => void;
  /** Called with every listing created from the shell's form; returns the unsubscribe. */
  subscribeListingCreated: (listener: ListingCreatedListener) => () => void;
}

export const ShellContext = createContext<ShellValue>({
  inShell: false,
  openNewListing: () => {},
  subscribeListingCreated: () => () => {},
});

export function useShell(): ShellValue {
  return useContext(ShellContext);
}

/** Runs `listener` for each listing the farmer creates from the shell (the latest callback). */
export function useListingCreated(listener: ListingCreatedListener): void {
  const { subscribeListingCreated } = useShell();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => subscribeListingCreated((listing) => latest.current(listing)), [subscribeListingCreated]);
}
