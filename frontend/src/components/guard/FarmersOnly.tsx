import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../hooks/use-auth";

interface FarmersOnlyProps {
  children: ReactNode;
  fallbackTo?: string;
}

/**
 * Allows access only when the user is signed in, registered in Biponi,
 * and has the "farmer" role.
 */
export function FarmersOnly({
  children,
  fallbackTo = "/",
}: FarmersOnlyProps) {
  const { state } = useAuth();

  // Wait until auth/session state finishes loading so we don't flash-redirect
  if (state.status === "loading") {
    return null; // or your existing AuthLoadingScreen / spinner component
  }

  if (state.status === "unauthenticated") {
    return <Navigate to="/login" replace />;
  }

  if (state.status === "needs_registration") {
    return <Navigate to="/register" replace />;
  }

  if (state.status === "error") {
    return <Navigate to="/login" replace />;
  }

  // Adjust the role property/casing to match your session user shape (e.g. state.user?.role)
  const role = state.user?.role?.toLowerCase();
  if (role !== "farmer") {
    return <Navigate to={fallbackTo} replace />;
  }

  return <>{children}</>;
}