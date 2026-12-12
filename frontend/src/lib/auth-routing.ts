// Pure routing rules for the authentication flow. Each settled auth status has exactly
// one "home" area, so a redirect always lands on a route that renders: no loops.

export type AuthStatus =
  | "loading"
  | "unauthenticated"
  | "needs_registration"
  | "authenticated"
  | "error";

/** guest: /login · registration: /register · app: the marketplace routes */
export type RouteArea = "guest" | "registration" | "app";

export type RouteDecision =
  | { kind: "render" }
  | { kind: "wait" }
  | { kind: "error" }
  | { kind: "redirect"; to: string };

export const LOGIN_PATH = "/login";
export const REGISTER_PATH = "/register";
export const HOME_PATH = "/";

const HOME_AREA = {
  unauthenticated: { area: "guest", path: LOGIN_PATH },
  needs_registration: { area: "registration", path: REGISTER_PATH },
  authenticated: { area: "app", path: HOME_PATH },
} as const satisfies Record<string, { area: RouteArea; path: string }>;

export function decideRoute(status: AuthStatus, area: RouteArea): RouteDecision {
  if (status === "loading") return { kind: "wait" };
  if (status === "error") return { kind: "error" };
  const home = HOME_AREA[status];
  return home.area === area ? { kind: "render" } : { kind: "redirect", to: home.path };
}

/**
 * Where to go after signing in. Only same-site marketplace paths are allowed, so a
 * crafted `from` value cannot send people to another website or back to /login.
 */
export function safeReturnPath(from: unknown): string {
  if (typeof from !== "string" || !from.startsWith("/") || from.startsWith("//")) return HOME_PATH;
  if (from.includes("\\")) return HOME_PATH;
  const pathname = from.split(/[?#]/)[0];
  if (pathname === LOGIN_PATH || pathname === REGISTER_PATH) return HOME_PATH;
  return from;
}
