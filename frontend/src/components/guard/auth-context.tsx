import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { auth } from "../../lib/firebase";
import { authApi, type ApiUser, type AuthUserResponse, type SessionResponse } from "../../lib/api";
import type { DistrictAgentProfile } from "../../types/districtAgent";
import { AuthContext, type AuthContextValue, type AuthState } from "../../hooks/use-auth";

const SESSION_ERROR = "Something went wrong. Please try again.";

type SessionOrAgentPayload = SessionResponse | DistrictAgentProfile;

function isDistrictAgentPayload(payload: unknown): payload is DistrictAgentProfile {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "agent_id" in payload &&
    typeof (payload as { agent_id?: unknown }).agent_id === "string"
  );
}

function agentToApiUser(agent: DistrictAgentProfile): ApiUser {
  return {
    user_id: agent.user_id ?? agent.agent_id,
    full_name: agent.name,
    phone: agent.phone_number,
    role: "agent" as ApiUser["role"],
    preferred_language: "bn",
    is_verified: agent.is_active,
    created_at: agent.created_at,
  } as ApiUser;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const resolvedUid = useRef<string | null>(null);
  const pendingUid = useRef<string | null>(null);
  const generation = useRef(0);
  // Set while "Logout" runs, so the signed-out state says it was on purpose (see AreaGuard).
  const signingOut = useRef(false);

  const loadSession = useCallback((uid: string, force = false) => {
    if (!force && (resolvedUid.current === uid || pendingUid.current === uid)) return;

    const requestGeneration = ++generation.current;
    pendingUid.current = uid;
    resolvedUid.current = null;
    setState({ status: "loading" });

    Promise.resolve(authApi.session() as unknown as Promise<SessionOrAgentPayload | undefined>)
      .then((session) => {
        if (requestGeneration !== generation.current) return;
        if (!session) {
          throw new Error(SESSION_ERROR);
        }

        if (isDistrictAgentPayload(session)) {
          resolvedUid.current = uid;
          setState({
            status: "authenticated",
            user: agentToApiUser(session),
            profile: null,
            address: null,
            agent: session,
          });
          return;
        }

        if (!session.status) {
          throw new Error(SESSION_ERROR);
        }

        resolvedUid.current = uid;
        setState(
          session.status === "registered"
            ? {
                status: "authenticated",
                user: session.user,
                profile: session.profile,
                address: session.address ?? null,
                agent: null,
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
        setState({ status: "unauthenticated", signedOut: signingOut.current });
        signingOut.current = false;
      },
      () => setState({ status: "error", message: SESSION_ERROR }),
    );
    return unsubscribe;
  }, [loadSession]);

  const applyAccount = useCallback((account: AuthUserResponse): void => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    generation.current += 1;
    pendingUid.current = null;
    resolvedUid.current = uid;
    setState({
      status: "authenticated",
      user: account.user,
      profile: account.profile,
      address: account.address ?? null,
      agent: null,
    });
  }, []);

  const retry = useCallback(() => {
    const uid = auth.currentUser?.uid;
    if (uid) loadSession(uid, true);
    else setState({ status: "unauthenticated" });
  }, [loadSession]);

  const logout = useCallback(async () => {
    signingOut.current = true;
    try {
      await signOut(auth);
    } catch (error) {
      signingOut.current = false;
      throw error;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, applyAccount, retry, logout }),
    [state, applyAccount, retry, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}