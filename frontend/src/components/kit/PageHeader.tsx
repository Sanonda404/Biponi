import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

/**
 * The one page header: optional back link, small eyebrow, title, a line of context and the
 * page's own actions. On phones the actions drop below the title.
 */
export function PageHeader({
  title,
  eyebrow,
  description,
  back,
  actions,
  className,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <header className={cn("space-y-3", className)}>
      {back && (
        <Link
          to={back.to}
          className="-ml-2 inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t(back.label)}
        </Link>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          {eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.08em] text-primary">{eyebrow}</p>}
          <h1 className="font-display text-[1.65rem] font-semibold leading-tight tracking-tight text-balance sm:text-3xl">
            {title}
          </h1>
          {description && <p className="max-w-2xl text-sm text-muted-foreground text-pretty">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
