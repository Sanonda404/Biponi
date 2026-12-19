// Light / dark / system theme (Milestone 6). The choice is stored in localStorage; "system"
// follows the device setting. index.html applies the stored choice before the first paint
// (same key and rules) so the page never flashes the wrong theme.

import { createContext } from "react";

export type ThemeChoice = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "biponi-theme";
/** The public market page once kept its own choice under this key: read it if nothing newer is saved. */
export const LEGACY_THEME_STORAGE_KEY = "biponi:theme";
export const THEME_CHOICES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): ResolvedTheme {
  if (choice === "system") return systemPrefersDark ? "dark" : "light";
  return choice;
}

/** Storage can be missing (tests) or blocked (private mode): never throw. */
export function readThemeChoice(storage: Pick<Storage, "getItem"> | null | undefined): ThemeChoice {
  try {
    return parseThemeChoice(storage?.getItem(THEME_STORAGE_KEY) ?? storage?.getItem(LEGACY_THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeThemeChoice(storage: Pick<Storage, "setItem"> | null | undefined, choice: ThemeChoice): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // ignore: the choice still applies for this visit
  }
}

export function applyTheme(root: { classList: DOMTokenList; style: CSSStyleDeclaration } | null, theme: ResolvedTheme) {
  if (!root) return;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

export interface ThemeState {
  choice: ThemeChoice;
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
}

export const ThemeContext = createContext<ThemeState>({ choice: "system", resolved: "light", setChoice: () => {} });
