import { useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { AlertTriangle, Loader2, LogOut, RefreshCw, Sprout } from "lucide-react";
import { Button } from "../ui/button";
import { useLanguage } from "../language-context";
import { MarketProvider } from "./market-context";
import { useAuth } from "../../hooks/use-auth";
import { isMarketRole, personFromAccount } from "../../lib/account";
import { decideRoute, homeFor, returnPathFor, routeAccount, LOGIN_PATH, type RouteArea } from "../../lib/auth-routing";
import { useMarket } from "./market-context";
import { PendingVerificationScreen } from "../verification/PendingVerificationScreen";

function StatusShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary/40 px-4">
      <div className="w-full max-w-sm text-center">
        <span className="mx-auto mb-4 flex size-12 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Sprout className="size-7" />
        </span>
        {children}
      </div>
    </div>
  );
}

export function AuthLoadingScreen() {
  const { t } = useLanguage();
  return (
    <StatusShell>
      <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin text-primary" />
        {t("Checking your account…")}
      </p>
    </StatusShell>
  );
}

export function SignOutButton() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await logout();
        } finally {
          setBusy(false);
        }
      }}
    >
      <LogOut />
      {t("Logout")}
    </Button>
  );
}

export function AuthErrorScreen({ message }: { message: string }) {
  const { t } = useLanguage();
  const { retry } = useAuth();
  return (
    <StatusShell>
      <h1 className="font-display text-2xl font-semibold">{t("Something went wrong")}</h1>
      <p role="alert" className="mt-2 flex items-start justify-center gap-2 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        {t(message)}
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <Button onClick={retry}>
          <RefreshCw />
          {t("Try again")}
        </Button>
        <SignOutButton />
      </div>
    </StatusShell>
  );
}

/**
 * Renders the route only when the auth status belongs to `area`; otherwise redirects.
 * Nothing protected renders while the session is still being resolved ("wait"), so a signed-in
 * account is never shown a "not allowed" page just because its role has not loaded yet.
 */
function AreaGuard({ area, children }: { area: RouteArea; children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();
  const decision = decideRoute(state.status, area);

  if (decision.kind === "wait") return <AuthLoadingScreen />;
  if (decision.kind === "error" && state.status === "error") return <AuthErrorScreen message={state.message} />;
  if (decision.kind === "redirect") {
    if (decision.to === LOGIN_PATH) {
      // A session that ended (expired, signed out elsewhere) returns here after sign-in. After
      // pressing "Logout" nothing is remembered: the next person starts at their own home.
      const signedOut = state.status === "unauthenticated" && state.signedOut;
      return signedOut ? (
        <Navigate to={LOGIN_PATH} replace />
      ) : (
        <Navigate to={LOGIN_PATH} replace state={{ from: `${location.pathname}${location.search}` }} />
      );
    }
    if (state.status === "authenticated") {
      const from = (location.state as { from?: unknown } | null)?.from;
      return <Navigate to={returnPathFor(from, routeAccount(state))} replace />;
    }
    return <Navigate to={decision.to} replace />;
  }
  if (area === "app" && state.status === "authenticated" && state.user?.account_status === "suspended") {
    return <SuspendedScreen reason={state.user.suspension_reason ?? null} />;
  }
  // A new farmer (or farm) waits for their district agent; the server decides who is pending.
  // Every app page (typed URL, refresh, browser history) sends them to the waiting page.
  if (area === "app" && state.status === "authenticated" && state.user?.verification_pending) {
    return <Navigate to={VERIFICATION_PENDING_PATH} replace />;
  }
  return <>{children}</>;
}

export const VERIFICATION_PENDING_PATH = "/verification-pending";

/** /verification-pending: only for a farmer waiting for their agent; everyone else goes home. */
export function VerificationPendingRoute() {
  const { state } = useAuth();
  if (state.status === "loading") return <AuthLoadingScreen />;
  if (state.status === "error") return <AuthErrorScreen message={state.message} />;
  if (state.status !== "authenticated") return <Navigate to={LOGIN_PATH} replace />;
  if (!state.user.verification_pending) return <Navigate to={homeFor(routeAccount(state))} replace />;
  return <PendingVerificationScreen />;
}

/** Migration 012: a suspended account keeps its records but cannot act; it is told why. */
export function SuspendedScreen({ reason }: { reason: string | null }) {
  const { t } = useLanguage();
  return (
    <StatusShell>
      <h1 className="font-display text-2xl font-semibold">{t("Your account is suspended")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {t("Your orders, payments and reviews are kept. Please contact Biponi support to appeal.")}
      </p>
      {reason && (
        <p role="alert" className="mt-3 rounded-md border bg-card p-3 text-sm">
          {t("Reason")}: {reason}
        </p>
      )}
      <div className="mt-6 flex justify-center">
        <SignOutButton />
      </div>
    </StatusShell>
  );
}

/** /login: only for signed-out visitors. */
export function GuestOnly() {
  return (
    <AreaGuard area="guest">
      <Outlet />
    </AreaGuard>
  );
}

/** /register: only for verified phones without a Biponi account yet. */
export function RegistrationOnly() {
  return (
    <AreaGuard area="registration">
      <Outlet />
    </AreaGuard>
  );
}


function MarketplaceShell() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const account = useMemo(
    () => (user && isMarketRole(user.role) ? personFromAccount({ ...user, role: user.role }) : null),
    [user],
  );

  // The account's language is applied for every role by AccountLanguageSync (App.tsx).

  if (state.status === "authenticated" && state.agent?.is_active) {
    return <Navigate to="/agent" replace />;
  }

  if (!user) return null;
  // A paused district agent keeps their sign-in but has no workspace until an admin resumes them.
  if (user.role === "agent") return <AgentPausedScreen />;
  // Migration 012: administrators work in the admin workspace.
  if (!account && user.role === "admin") return <Navigate to="/admin" replace />;
  if (!account) {
    return (
      <StatusShell>
        <h1 className="font-display text-2xl font-semibold">{user.full_name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("This account type is not available in the marketplace app.")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {/* Milestone 7: moderators work in the review moderation dashboard */}
          {user.role === "admin" && (
            <Button asChild>
              <Link to="/admin/reviews">{t("Open review moderation")}</Link>
            </Button>
          )}
          <SignOutButton />
        </div>
      </StatusShell>
    );
  }
  return (
    <MarketProvider account={account}>
      <Outlet />
    </MarketProvider>
  );
}

/** Marketplace routes: signed in AND registered as farmer, buyer or driver. */
export function MarketplaceAccess() {
  return (
    <AreaGuard area="app">
      <MarketplaceShell />
    </AreaGuard>
  );
}

/**
 * Moderator pages (Milestone 7): signed in AND an admin account. The role comes from the
 * backend account (never from the browser), and every moderation API checks it again.
 */
export function AdminAccess() {
  return (
    <AreaGuard area="app">
      <AdminOnly />
    </AreaGuard>
  );
}

function AdminOnly() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  if (!user) return null;
  // Reached only by a settled, signed-in account that is genuinely not an administrator (the
  // guard above waits for the role). The backend refuses every admin API to them as well.
  if (user.role !== "admin") {
    return (
      <StatusShell>
        <h1 className="font-display text-2xl font-semibold">{t("Moderators only")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("This page is only available to Biponi moderators.")}</p>
        <div className="mt-6 flex justify-center">
          <Button asChild>
            <Link to={homeFor(routeAccount(state))}>{t("Go to your dashboard")}</Link>
          </Button>
        </div>
      </StatusShell>
    );
  }
  return <Outlet />;
}

/** A district agent whose access an administrator has paused. */
export function AgentPausedScreen() {
  const { t } = useLanguage();
  return (
    <StatusShell>
      <h1 className="font-display text-2xl font-semibold">{t("Your agent account is paused")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {t("An administrator has paused your district agent access. Please contact Biponi support.")}
      </p>
      <div className="mt-6 flex justify-center">
        <SignOutButton />
      </div>
    </StatusShell>
  );
}

/**
 * District agent workspace (/agent/...): signed in AND an active district agent. Waits for the
 * session like every other area; other accounts go to their own home. The backend checks the
 * agent again on every request (get_current_agent).
 */
export function AgentAccess() {
  return (
    <AreaGuard area="app">
      <AgentOnlyInner />
    </AreaGuard>
  );
}

function AgentOnlyInner() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  if (state.agent?.is_active) return <Outlet />;
  if (state.user.role === "agent") return <AgentPausedScreen />;
  return <Navigate to={homeFor(routeAccount(state))} replace />;
}

/**
 * Buyer-only pages. Uses the signed-in account's role from the backend (never the demo
 * identity); the backend enforces the same rule on every buyer API.
 */
export function BuyerOnly() {
  const { t } = useLanguage();
  const { account } = useMarket();
  if (account.role !== "buyer") {
    return (
      <StatusShell>
        <h1 className="font-display text-2xl font-semibold">{t("Buyer accounts only")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("This page is only available to buyer accounts.")}
        </p>
        <div className="mt-6 flex justify-center">
          <Button asChild>
            <Link to="/">{t("Go to your dashboard")}</Link>
          </Button>
        </div>
      </StatusShell>
    );
  }
  return <Outlet />;
}

function RoleOnly({ roles, title, body }: { roles: readonly string[]; title: string; body: string }) {
  const { t } = useLanguage();
  const { account } = useMarket();
  if (!roles.includes(account.role)) {
    return (
      <StatusShell>
        <h1 className="font-display text-2xl font-semibold">{t(title)}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t(body)}</p>
        <div className="mt-6 flex justify-center">
          <Button asChild>
            <Link to="/">{t("Go to your dashboard")}</Link>
          </Button>
        </div>
      </StatusShell>
    );
  }
  return <Outlet />;
}

/**
 * Pages shared by both sides of a trade (negotiation and order details). Uses the signed-in
 * account's role from the backend; the backend also checks every record belongs to the caller.
 */
export function TradeAccess() {
  return (
    <RoleOnly
      roles={["buyer", "farmer"]}
      title="Buyers and farmers only"
      body="This page is only available to buyer and farmer accounts."
    />
  );
}

/**
 * Delivery pages (Milestone 5): buyers, farmers and drivers. The backend decides which jobs
 * each account may open (parties of the order, the assigned driver, drivers offering on it).
 */
export function TransportAccess() {
  return (
    <RoleOnly
      roles={["buyer", "farmer", "driver"]}
      title="Delivery pages"
      body="This page is only available to buyers, farmers and drivers."
    />
  );
}

/** Wallet pages: farmers and drivers, who earn from orders and deliveries. The backend checks the role again. */
export function EarnerAccess() {
  return (
    <RoleOnly
      roles={["farmer", "driver"]}
      title="Farmers and drivers only"
      body="The wallet is only available to farmer and driver accounts."
    />
  );
}

/** Farmer-only pages (mounted by the farmer side under /farmer/...). */
export function FarmerOnly() {
  return <RoleOnly roles={["farmer"]} title="Farmer accounts only" body="This page is only available to farmer accounts." />;
}
