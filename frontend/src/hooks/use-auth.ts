import { createContext, useContext } from "react";
import type { ApiProfile, ApiUser, Address, AuthUserResponse } from "../lib/api";
import type { DistrictAgentProfile } from "../types/districtAgent";

export type AuthState =
  | { status: "loading" }
  /** signedOut: the person pressed "Logout" (not an expired session), so no page is remembered. */
  | { status: "unauthenticated"; signedOut?: boolean }
  | { status: "needs_registration"; phone: string }
  | {
      status: "authenticated";
      user: ApiUser;
      profile: ApiProfile | null;
      address: Address | null;
      agent?: DistrictAgentProfile | null;
    }
  /** Signed in with Firebase, but the Biponi session could not be resolved. */
  | { status: "error"; message: string };

export interface AuthContextValue {
  state: AuthState;
  /** Store the account returned by register / PATCH me / PUT profile without refetching. */
  applyAccount: (account: AuthUserResponse) => void;
  /** Ask the backend for the session again (after an error or a conflict). */
  retry: () => void;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("AuthProvider required");
  return value;
}