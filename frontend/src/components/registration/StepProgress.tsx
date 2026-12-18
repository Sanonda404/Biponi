import { Check } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

/**
 * "Step 2 of 5" for the registered farm sign-up: a numbered list that screen readers read
 * as steps (aria-current on the one on screen). Narrow screens show only the current name.
 */
export function StepProgress({ steps, current }: { steps: readonly string[]; current: number }) {
  const { t } = useLanguage();
  return (
    <nav aria-label={t("Registration progress")} className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">
        {t("Registration step")} {t(`${current + 1} / ${steps.length}`)}:{" "}
        <span className="font-semibold text-foreground">{t(steps[current])}</span>
      </p>
      <ol className="flex items-center gap-1.5">
        {steps.map((step, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li
              key={step}
              aria-current={active ? "step" : undefined}
              className="flex min-w-0 flex-1 flex-col gap-1.5"
            >
              <span
                className={cn(
                  "h-1.5 rounded-full transition-colors",
                  done || active ? "bg-primary" : "bg-muted",
                )}
              />
              <span
                className={cn(
                  "hidden items-center gap-1 truncate text-[11px] sm:flex",
                  active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {done && <Check className="size-3 shrink-0 text-primary" aria-hidden />}
                <span className="sr-only">{t(done ? "Done" : active ? "Current step" : "Not started")}: </span>
                {t(step)}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A small tag saying what a section is for: needed to join, helps verification, or optional. */
export function NeedTag({ need }: { need: "required" | "verification" | "optional" }) {
  const { t } = useLanguage();
  const info = {
    required: { label: "Required for your account", cls: "bg-primary/10 text-primary" },
    verification: { label: "Helps verification", cls: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
    optional: { label: "Optional", cls: "bg-muted text-muted-foreground" },
  }[need];
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold", info.cls)}>
      {t(info.label)}
    </span>
  );
}
