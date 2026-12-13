import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { BuyerShell } from "../buyer/BuyerShell";

/** Title, back link and page width shared by the trade pages; navigation comes from BuyerShell (role-aware). */
export function TradePageFrame({
  title,
  back,
  actions,
  children,
}: {
  title: string;
  back?: { to: string; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const mainContent = (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      {back && (
        <Link
          to={back.to}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t(back.label)}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">{t(title)}</h1>
        {actions}
      </div>
      {children}
    </main>
  );

  return <BuyerShell>{mainContent}</BuyerShell>;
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
    <div role="group" aria-label={t(label)} className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card hover:border-primary/60",
            )}
          >
            {t(option.label)}
          </button>
        );
      })}
    </div>
  );
}