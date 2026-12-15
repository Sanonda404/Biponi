import type { ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

/** Nothing to show yet: what this place is for, and the one thing to do next. */
export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <div className={cn("flex flex-col items-center rounded-xl border border-dashed bg-card/60 px-6 py-10 text-center", className)}>
      {icon && (
        <span className="mb-3 flex size-12 items-center justify-center rounded-full bg-secondary text-secondary-foreground [&_svg]:size-6">
          {icon}
        </span>
      )}
      <p className="font-display text-lg font-semibold">{t(title)}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-muted-foreground text-pretty">{t(body)}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Something failed to load: the server's message and a way to try again. */
export function ErrorState({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <div role="alert" className={cn("flex flex-col items-center rounded-xl border border-destructive/30 bg-destructive/5 px-6 py-8 text-center", className)}>
      <AlertTriangle className="mb-2 size-6 text-destructive" aria-hidden />
      <p className="max-w-md text-sm font-medium text-foreground">{t(message)}</p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw />
          {t("Try again")}
        </Button>
      )}
    </div>
  );
}

/** Placeholder rows shaped like the list that is loading (announced once as "Loading…"). */
export function SkeletonRows({ rows = 4, className, rowClassName }: { rows?: number; className?: string; rowClassName?: string }) {
  const { t } = useLanguage();
  return (
    <div className={cn("space-y-3", className)} aria-busy="true">
      <span className="sr-only" role="status">
        {t("Loading…")}
      </span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className={cn("flex items-center gap-3 rounded-xl border bg-card p-4", rowClassName)}>
          <div className="skeleton size-11 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-3.5 w-1/2" />
            <div className="skeleton h-3 w-1/3" />
          </div>
          <div className="skeleton h-6 w-16" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder cards for grids (marketplace, listings). */
export function SkeletonCards({ count = 6, className }: { count?: number; className?: string }) {
  const { t } = useLanguage();
  return (
    <div className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-3", className)} aria-busy="true">
      <span className="sr-only" role="status">
        {t("Loading…")}
      </span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} aria-hidden className="overflow-hidden rounded-xl border bg-card">
          <div className="skeleton aspect-[16/9] rounded-none" />
          <div className="space-y-2.5 p-4">
            <div className="skeleton h-4 w-2/3" />
            <div className="skeleton h-3 w-1/2" />
            <div className="skeleton h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}
