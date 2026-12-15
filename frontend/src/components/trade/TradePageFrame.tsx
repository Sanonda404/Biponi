import type { ReactNode } from "react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { BuyerShell } from "../buyer/BuyerShell";
import { PageHeader } from "../kit/PageHeader";

/** Title, back link and page width shared by the trade pages; navigation comes from the app shell. */
export function TradePageFrame({
  title,
  back,
  actions,
  description,
  children,
}: {
  title: string;
  back?: { to: string; label: string };
  actions?: ReactNode;
  description?: string;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <BuyerShell>
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <PageHeader title={t(title)} back={back} actions={actions} description={description ? t(description) : undefined} />
        {children}
      </div>
    </BuyerShell>
  );
}

/** Filter chips that write ?status= in the URL. */
export function StatusChips<S extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: S | null; label: string }[];
  value: S | null;
  onChange: (value: S | null) => void;
  label: string;
}) {
  const { t } = useLanguage();
  return (
    <div role="group" aria-label={t(label)} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground",
            )}
          >
            {t(option.label)}
          </button>
        );
      })}
    </div>
  );
}