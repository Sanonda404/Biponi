import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "../../hooks/use-auth";
import { useLanguage } from "../language-context";

export function AgentOnly({ children }: { children?: ReactNode }) {
  const { state } = useAuth();
  const { t } = useLanguage();

  if (state.status === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("Loading…")}
      </div>
    );
  }

  if (state.status === "unauthenticated" || state.status === "needs_registration") {
    return <Navigate to="/login" replace />;
  }

  if (state.status === "error") {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <p role="alert" className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">
          {t(state.message)}
        </p>
      </div>
    );
  }

  if (!state.agent || !state.agent.is_active) {
    return <Navigate to="/" replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}