import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";

type Tone = "default" | "primary" | "clay" | "warning";

const toneClass: Record<Tone, string> = {
  default: "bg-muted text-muted-foreground",
  primary: "bg-secondary text-secondary-foreground",
  clay: "bg-clay/12 text-clay",
  warning: "bg-warning/25 text-warning-foreground",
};

/**
 * One figure with its label (stock, orders, earnings...). With `to`, the whole tile opens the
 * page behind the number. Numbers use tabular figures so rows of tiles line up.
 */
export function StatTile({
  label,
  value,
  hint,
  icon,
  to,
  tone = "default",
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  to?: string;
  tone?: Tone;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {icon && (
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4", toneClass[tone])}>
            {icon}
          </span>
        )}
      </div>
      <p className="mt-1 font-display text-2xl font-semibold leading-none tabular">{value}</p>
      {hint && (
        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          {hint}
          {to && <ChevronRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />}
        </p>
      )}
    </>
  );
  const base = "group block min-w-0 rounded-xl border bg-card p-4 transition-[border-color,box-shadow] duration-150";
  return to ? (
    <Link
      to={to}
      className={cn(base, "hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      {body}
    </Link>
  ) : (
    <div className={cn(base, className)}>{body}</div>
  );
}
