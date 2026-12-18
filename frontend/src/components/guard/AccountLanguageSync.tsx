import { useEffect, useRef } from "react";
import { useAuth } from "../../hooks/use-auth";
import { authApi } from "../../lib/api";
import { initialSyncMemory, syncLanguage, type Lang } from "../../lib/language-sync";
import { useLanguage } from "../language-context";

function asLanguage(value: unknown): Lang | null {
  return value === "bn" || value === "en" ? value : null;
}

/**
 * Keeps the app's language and the signed-in account's preferred_language in step, for every
 * role (the rules are in lib/language-sync.ts):
 *  - at every sign-in (and reload) the language saved on the account wins, so a farmer who
 *    registered in Bangla starts in Bangla on any device without choosing it again;
 *  - a switch in the header while signed in is saved to the account (PATCH /api/auth/me);
 *  - signed out, the device keeps its own choice.
 *
 * Renders nothing. Mounted once in App.tsx, inside AuthProvider and LanguageProvider.
 */
export function AccountLanguageSync() {
  const { state, applyAccount } = useAuth();
  const { language, setLanguage } = useLanguage();
  const user = state.status === "authenticated" ? state.user : null;
  const userId = user?.user_id ?? null;
  const preferred = asLanguage(user?.preferred_language);
  const memory = useRef(initialSyncMemory(language));

  useEffect(() => {
    const [next, action] = syncLanguage(memory.current, { userId, preferred, language });
    memory.current = next;
    if (action.apply) setLanguage(action.apply);
    if (action.save) {
      authApi
        .updateMe({ preferred_language: action.save })
        .then((account) => applyAccount(account))
        .catch(() => {
          // Not saved (offline, or no account to save to): this device still remembers the
          // choice, and the next sign-in applies the account's language.
        });
    }
  }, [userId, preferred, language, setLanguage, applyAccount]);

  return null;
}
