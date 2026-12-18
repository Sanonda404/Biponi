
import type { PublicReturnTo } from "../types/publicHub";

const RETURN_TO_KEY = "biponi:public-return-to";

export function savePublicReturnTo(payload: PublicReturnTo): void {
  try {
    sessionStorage.setItem(RETURN_TO_KEY, JSON.stringify(payload));
  } catch {
    /* ignore storage quota or private mode errors */
  }
}

export function readPublicReturnTo(): PublicReturnTo | null {
  try {
    const raw = sessionStorage.getItem(RETURN_TO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicReturnTo;
    if (!parsed || !parsed.returnPath) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPublicReturnTo(): void {
  try {
    sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Call this inside your post-login / post-onboarding handler so guests land
 * right back on the listing, bid flow, or buy-request composer they clicked.
 */
export function resolvePostAuthDestination(
  stateReturnTo?: PublicReturnTo | null,
  fallback = "/",
): string {
  const stored = stateReturnTo ?? readPublicReturnTo();
  clearPublicReturnTo();
  if (!stored) return fallback;

  if (stored.action === "post_buy_request") {
    return "/buy-requests/new";
  }
  if (stored.action === "submit_bid" && stored.itemId) {
    return `/buy-requests/${encodeURIComponent(stored.itemId)}?intent=bid`;
  }
  if (stored.itemId && (stored.action === "negotiate" || stored.action === "sample" || stored.action === "group_buy")) {
    return `/listings/${encodeURIComponent(stored.itemId)}?intent=${stored.action}`;
  }
  return stored.returnPath || fallback;
}