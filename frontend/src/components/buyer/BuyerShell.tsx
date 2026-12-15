import type { ReactNode } from "react";
import { useShell } from "../../lib/shell-context";
import { AppShell } from "../shell/AppShell";

/**
 * Kept for the pages that wrap themselves in it: inside the app shell (every signed-in route,
 * see App.tsx) it renders only the page; anywhere else it provides the shell itself.
 */
export function BuyerShell({ children }: { children: ReactNode }) {
  const { inShell } = useShell();
  return inShell ? <>{children}</> : <AppShell>{children}</AppShell>;
}
