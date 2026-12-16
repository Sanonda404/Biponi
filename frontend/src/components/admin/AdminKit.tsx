// Shared pieces of the admin workspace: page frame, search, status pill, facts, detail panel.
// Data always comes from the server; these components only lay it out.
import { useEffect, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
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

