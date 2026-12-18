/**
 * The rules that keep the app's language and the signed-in account's preferred_language in
 * step (used by components/guard/AccountLanguageSync.tsx; pure, so they are tested directly).
 *
 *  1. Sign-in, a reload while signed in, or a change in Account settings: the account's saved
 *     language is applied, whatever this device used before.
 *  2. A switch in the header while signed in is saved to the account.
 *  3. Signed out, nothing is applied or saved (the device keeps its own choice).
 */
export type Lang = "bn" | "en";

export interface SyncMemory {
  /** "userId:preferred" last applied; null while signed out. */
  applied: string | null;
  /** The language we expect next (our own apply, or a switch being saved). */
  expected: Lang | null;
  /** The language seen on the previous pass. */
  previous: Lang;
}

export interface SyncInput {
  userId: string | null;
  preferred: Lang | null;
  language: Lang;
}

export interface SyncAction {
  /** Switch the app to this language. */
  apply?: Lang;
  /** Save this language on the account. */
  save?: Lang;
}

export function initialSyncMemory(language: Lang): SyncMemory {
  return { applied: null, expected: null, previous: language };
}

export function syncLanguage(memory: SyncMemory, input: SyncInput): [SyncMemory, SyncAction] {
  const { userId, preferred, language } = input;
  if (!userId) return [{ applied: null, expected: null, previous: language }, {}];

  const key = `${userId}:${preferred ?? ""}`;
  if (memory.applied !== key) {
    // Rule 1: a new sign-in or a new saved preference.
    if (preferred && preferred !== language) {
      return [{ applied: key, expected: preferred, previous: language }, { apply: preferred }];
    }
    return [{ applied: key, expected: preferred, previous: language }, {}];
  }

  if (language === memory.previous) return [memory, {}];
  // The language changed since the last pass.
  if (language === memory.expected) return [{ ...memory, previous: language }, {}];
  // Rule 2: the person switched language; remember it on the account.
  const next = { ...memory, expected: language, previous: language };
  return [next, language !== preferred ? { save: language } : {}];
}
