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

export const ADMIN_HOME = "/admin";
export const AGENT_HOME = "/agent";

/** Who is signed in, as far as routing cares: the role from the backend account. */
export interface RouteAccount {
  role: string | null | undefined;
  /** An active district agent (a paused agent has no agent workspace). */
  agentActive?: boolean;
}

/** The signed-in account's routing facts (role from the backend account, never the browser). */
export function routeAccount(state: {
  status: string;
  user?: { role: string };
  agent?: { is_active: boolean } | null;
}): RouteAccount {
  return state.status === "authenticated" && state.user
    ? { role: state.user.role, agentActive: Boolean(state.agent?.is_active) }
    : { role: null };
}

/** Each kind of account has one home: administrators /admin, active agents /agent, the rest /. */
export function homeFor(account: RouteAccount): string {
  if (account.role === "admin") return ADMIN_HOME;
  if (account.role === "agent" && account.agentActive) return AGENT_HOME;
  return HOME_PATH;
}

function workspaceOf(pathname: string): "admin" | "agent" | "app" {
  if (pathname === ADMIN_HOME || pathname.startsWith(`${ADMIN_HOME}/`)) return "admin";
  if (pathname === AGENT_HOME || pathname.startsWith(`${AGENT_HOME}/`)) return "agent";
  return "app";
}

/**
 * Where to send someone who has just signed in. The page remembered at sign-in (`from`) is used
 * only when it belongs to this account's own workspace: the page another person (an
 * administrator, say) was on before signing out on this browser must never greet a farmer with
 * "Moderators only". Anything else goes to the account's home.
 */
export function returnPathFor(from: unknown, account: RouteAccount): string {
  const home = homeFor(account);
  const path = safeReturnPath(from);
  if (path === HOME_PATH) return home;
  const mine = workspaceOf(home);
  return workspaceOf(path.split(/[?#]/)[0]!) === mine ? path : home;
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
