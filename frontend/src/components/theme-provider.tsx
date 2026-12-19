import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useLanguage } from "./language-context";
import { Toaster } from "./ui/sonner";
import { useTheme } from "../hooks/use-theme";
import {
  applyTheme,
  parseThemeChoice,
  readThemeChoice,
  resolveTheme,
  THEME_CHOICES,
  THEME_STORAGE_KEY,
  ThemeContext,
  writeThemeChoice,
  type ThemeChoice,
} from "../lib/theme";

const browser = typeof window !== "undefined";
const darkQuery = () => (browser && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);
const storage = () => {
  try {
    return browser ? window.localStorage : null;
  } catch {
    return null;
  }
};

/** Light, dark or the device setting; remembered on this device. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(() => readThemeChoice(storage()));
  const [systemDark, setSystemDark] = useState(() => darkQuery()?.matches ?? false);
  const resolved = resolveTheme(choice, systemDark);

  useEffect(() => {
    const query = darkQuery();
    if (!query) return;
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    applyTheme(browser ? document.documentElement : null, resolved);
  }, [resolved]);

  // Another tab changed the choice: follow it here too.
  useEffect(() => {
    if (!browser) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) setChoiceState(parseThemeChoice(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo(
    () => ({
      choice,
      resolved,
      setChoice: (next: ThemeChoice) => {
        writeThemeChoice(storage(), next);
        setChoiceState(next);
      },
    }),
    [choice, resolved],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Toast messages (sonner) in the current theme. */
export function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="top-center" richColors closeButton />;
}

const ICONS: Record<ThemeChoice, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

/** Three-way switch: light, dark, follow the device. `labelled` shows the words next to the icons. */
export function ThemeToggle({ className = "", labelled = false }: { className?: string; labelled?: boolean }) {
  const { t } = useLanguage();
  const { choice, setChoice } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label={t("Colour theme")}
      className={`${labelled ? "grid grid-cols-3" : "inline-flex"} shrink-0 items-center rounded-md border bg-background p-0.5 ${className}`}
    >
      {THEME_CHOICES.map((option) => {
        const Icon = ICONS[option.value];
        const checked = choice === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            title={t(option.label)}
            onClick={() => setChoice(option.value)}
            className={`flex ${labelled ? "h-8 gap-1.5 px-2 text-sm font-medium" : "size-8"} items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              checked ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="size-4" aria-hidden />
            <span className={labelled ? "" : "sr-only"}>{t(option.label)}</span>
          </button>
        );
      })}
    </div>
  );
}
