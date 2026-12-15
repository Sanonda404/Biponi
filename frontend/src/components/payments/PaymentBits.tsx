// Small presentational pieces shared by the payment, wallet and finance screens.
import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatTaka } from "../../lib/marketplace-query";
import { breakdownRows, type Labelled } from "../../lib/payment-format";
import type { Breakdown } from "../../lib/payment-types";
import type { Tone } from "../../lib/trade-format";

const TONES: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  active: "bg-secondary text-secondary-foreground",
  success: "bg-primary/12 text-primary",
  warning: "bg-warning/25 text-warning-foreground",
  danger: "bg-destructive/10 text-destructive",
};

/** A coloured status pill. */
export function StatusPill({ info, className }: { info: Labelled; className?: string }) {
  const { t } = useLanguage();
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", TONES[info.tone], className)}>
      {t(info.label)}
    </span>
  );
}

/** "৳1,250" in tabular figures (translated to Bangla digits). */
export function Taka({ value, className, signed }: { value: string | number | null | undefined; className?: string; signed?: boolean }) {
  const { t } = useLanguage();
  const n = Number(value ?? 0);
  const text = formatTaka(Math.abs(Number.isFinite(n) ? n : 0));
  const sign = signed ? (n > 0.004 ? "+" : n < -0.004 ? "−" : "") : n < -0.004 ? "−" : "";
  return <span className={cn("tabular", className)}>{sign}{t(text)}</span>;
}

/** The charges of an order, line by line, and the total. */
export function BreakdownList({ breakdown, totalLabel = "Total", className }: { breakdown: Breakdown; totalLabel?: string; className?: string }) {
  const { t } = useLanguage();
  return (
    <dl className={cn("space-y-2 text-sm", className)}>
      {breakdownRows(breakdown).map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">{t(row.label)}</dt>
          <dd className={cn("font-medium", row.negative && "text-primary")}>
            {row.negative && "−"}
            <Taka value={row.amount} />
          </dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-4 border-t pt-2.5">
        <dt className="font-semibold">{t(totalLabel)}</dt>
        <dd className="font-display text-xl font-semibold">
          <Taka value={breakdown.total} />
        </dd>
      </div>
    </dl>
  );
}

/** A card section with a title and optional action on the right. */
export function Panel({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-4 sm:p-5", className)}>
      {(title || action) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="font-display text-lg font-semibold leading-tight">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** The reassurance line under payment buttons. */
export function SecureNote({ children }: { children?: ReactNode }) {
  const { t } = useLanguage();
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>{children ?? t("Biponi never asks for your bKash PIN or OTP. You enter them only on bKash's own page.")}</span>
    </p>
  );
}

/** A two-column fact (label and value) used in detail lists. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t(label)}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

/** Previous / next page buttons for paged lists. */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const { t, language } = useLanguage();
  if (pages <= 1) return null;
  const btn =
    "h-9 rounded-md border bg-card px-3 text-sm font-medium transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11";
  return (
    <nav aria-label={t("Pages")} className="flex items-center justify-between gap-3 pt-2">
      <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t("Previous")}
      </button>
      <span className="text-sm text-muted-foreground">
        {t(language === "bn" ? `পৃষ্ঠা ${page} / ${pages}` : `Page ${page} of ${pages}`)}
      </span>
      <button type="button" className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t("Next")}
      </button>
    </nav>
  );
}
