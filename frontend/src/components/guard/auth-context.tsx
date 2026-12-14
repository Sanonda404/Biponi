import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { auth } from "../../lib/firebase";
import { authApi, type AuthUserResponse, type SessionResponse } from "../../lib/api";
import { AuthContext, type AuthContextValue, type AuthState } from "../../hooks/use-auth";

const SESSION_ERROR = "Something went wrong. Please try again.";

/**
 * Tracks the Firebase sign-in and the matching Biponi account.
 *
 * onIdTokenChanged also fires on the hourly token refresh; the backend session is only
 * requested again when the signed-in Firebase user changes (or on retry), and calls
 * that overlap (e.g. React StrictMode re-subscribing) share one request.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  // UID whose session is already resolved, and UID whose request is in flight.
  const resolvedUid = useRef<string | null>(null);
  const pendingUid = useRef<string | null>(null);
  // Bumped on every new request and on sign-out so late responses are ignored.
  const generation = useRef(0);

  const loadSession = useCallback((uid: string, force = false) => {
    if (!force && (resolvedUid.current === uid || pendingUid.current === uid)) return;

    const requestGeneration = ++generation.current;
    pendingUid.current = uid;
    resolvedUid.current = null;
    setState({ status: "loading" });

    Promise.resolve(authApi.session() as unknown as Promise<SessionResponse | undefined>)
      .then((session) => {
        if (requestGeneration !== generation.current) return;
        if (!session || !session.status) {
          throw new Error(SESSION_ERROR);
        }
        resolvedUid.current = uid;
        setState(
          session.status === "registered"
            ? {
                status: "authenticated",
                user: session.user,
                profile: session.profile,
                address: session.address,
              }
            : { status: "needs_registration", phone: session.phone },
        );
      })
      .catch((error: unknown) => {
        if (requestGeneration !== generation.current) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : SESSION_ERROR,
        });
      })
      .finally(() => {
        if (requestGeneration === generation.current) pendingUid.current = null;
      });
  }, []);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(
      auth,
      (user) => {
        if (user) {
          loadSession(user.uid);
          return;
        }
        generation.current += 1;
        resolvedUid.current = null;
        pendingUid.current = null;
        setState({ status: "unauthenticated" });
      },
      () => setState({ status: "error", message: SESSION_ERROR }),
    );
    return unsubscribe;
  }, [loadSession]);

  const applyAccount = useCallback((account: AuthUserResponse) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    generation.current += 1;
    pendingUid.current = null;
    resolvedUid.current = uid;
    setState({ status: "authenticated", user: account.user, profile: account.profile, address: account.address });
  }, []);

  const retry = useCallback(() => {
    const uid = auth.currentUser?.uid;
    if (uid) loadSession(uid, true);
    else setState({ status: "unauthenticated" });
  }, [loadSession]);

  const logout = useCallback(async () => {
    // onIdTokenChanged(null) then resets the state to "unauthenticated".
    await signOut(auth);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, applyAccount, retry, logout }),
    [state, applyAccount, retry, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
