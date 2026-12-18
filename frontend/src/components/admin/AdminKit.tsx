// Shared pieces of the admin workspace: page frame, search, status pill, facts, detail panel.
// Data always comes from the server; these components only lay it out.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ChevronRight, Search, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { PageHeader } from "../kit/PageHeader";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../ui/sheet";
import { cn } from "../../lib/utils";

export function AdminFrame({
  title,
  description,
  actions,
  children,
  wide = true,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className={cn("mx-auto space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8", wide ? "max-w-6xl" : "max-w-4xl")}>
      <PageHeader eyebrow={t("Admin")} title={t(title)} description={description ? t(description) : undefined} actions={actions} />
      {children}
    </div>
  );
}

/** Search box that reports its value after a short pause (one request per pause, not per key). */
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (draft.trim() !== value) onChange(draft.trim());
    }, 350);
    return () => window.clearTimeout(id);
  }, [draft, value, onChange]);
  return (
    <label className="relative block w-full sm:max-w-xs">
      <span className="sr-only">{t(placeholder)}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        type="search"
        value={draft}
        maxLength={100}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={t(placeholder)}
        className="h-9 w-full rounded-md border bg-background pl-9 pr-3 text-sm pointer-coarse:h-11"
      />
    </label>
  );
}

import type { Tone } from "../../lib/admin-api";

const toneClass: Record<Tone, string> = {
  good: "bg-secondary text-secondary-foreground",
  warn: "bg-warning/25 text-warning-foreground",
  bad: "bg-clay/15 text-clay",
  info: "bg-primary/10 text-primary",
  muted: "bg-muted text-muted-foreground",
};

export function Pill({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", toneClass[tone], className)}>
      {children}
    </span>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t(label)}</dt>
      <dd className="truncate text-sm font-medium tabular">{children}</dd>
    </div>
  );
}

/** A side panel (right on desktop, full width on phones) for one record's details. */
export function DetailPanel({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className={description ? undefined : "sr-only"}>{description ?? t(title)}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-5 pb-8">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const { t } = useLanguage();
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t(title)}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ClearButton({ onClick, label }: { onClick: () => void; label: string }) {
  const { t } = useLanguage();
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <X className="size-3.5" aria-hidden />
      {t(label)}
    </button>
  );
}


export interface Metric {
  label: string;
  value: ReactNode;
  /** A short second line (already translated). */
  hint?: ReactNode;
  /** Opens the page behind the figure. */
  to?: string;
  /** Draws the eye only when something waits. */
  tone?: "default" | "attention";
}

/**
 * Several related figures in ONE card, divided by hairlines (not a card per figure): the
 * secondary statistics of a page. Each figure links to its page when there is one.
 */
export function MetricStrip({ title, metrics, action }: { title?: string; metrics: Metric[]; action?: ReactNode }) {
  const { t } = useLanguage();
  return (
    <section className="rounded-xl border bg-card" aria-label={title ? t(title) : undefined}>
      {title && (
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">{t(title)}</h2>
          {action}
        </div>
      )}
      {/* One row from xl (1280px): at lg the full sidebar leaves ~700px, too narrow for 5-6 figures. */}
      <dl className="grid grid-cols-2 divide-border sm:grid-cols-3 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none xl:divide-x">
        {metrics.map((m) => {
          const body = (
            <>
              <dt className="text-xs text-muted-foreground">{t(m.label)}</dt>
              <dd className={cn("mt-1 font-display text-xl font-semibold leading-none tabular",
                m.tone === "attention" && "text-clay")}>{m.value}</dd>
              {m.hint && <dd className="mt-1.5 truncate text-xs text-muted-foreground">{m.hint}</dd>}
            </>
          );
          const cell = "block min-w-0 px-4 py-3";
          return m.to ? (
            <Link key={m.label} to={m.to}
              className={cn(cell, "transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}>
              {body}
            </Link>
          ) : (
            <div key={m.label} className={cell}>{body}</div>
          );
        })}
      </dl>
    </section>
  );
}

export interface AttentionItem {
  id: string;
  count: number;
  /** "Listings waiting for review" (translation key). */
  label: string;
  /** What the admin should do (translation key), e.g. "Review them". */
  action: string;
  to: string;
  /** Higher first; ties keep their order. */
  priority: number;
  icon?: ReactNode;
}

/** Only what waits, most urgent first: the answer to "what should I do next?". */
export function AttentionList({ items, emptyTitle, emptyText }: { items: AttentionItem[]; emptyTitle: string; emptyText: string }) {
  const { t } = useLanguage();
  const waiting = [...items].filter((i) => i.count > 0).sort((a, b) => b.priority - a.priority);
  if (waiting.length === 0) {
    return (
      <div role="status" className="flex items-center gap-3 rounded-xl border bg-card px-4 py-5">
        <CheckCircle2 className="size-6 shrink-0 text-primary" aria-hidden />
        <div>
          <p className="font-semibold">{t(emptyTitle)}</p>
          <p className="text-sm text-muted-foreground">{t(emptyText)}</p>
        </div>
      </div>
    );
  }
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {waiting.map((item) => (
        <li key={item.id}>
          <Link to={item.to}
            className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {item.icon && (
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/25 text-warning-foreground [&_svg]:size-4" aria-hidden>
                {item.icon}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t(item.label)}</span>
              <span className="block text-xs text-muted-foreground">{t(item.action)}</span>
            </span>
            <span className="font-display text-xl font-semibold tabular">{t(String(item.count))}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
