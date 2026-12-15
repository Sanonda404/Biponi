// Shared bits of the admin finance console: a paged, filtered list loader and row layout.
import type { ReactNode } from "react";
import { useLanguage } from "../language-context";
import { EmptyState, ErrorState, SkeletonRows } from "../kit/States";
import { StatusChips } from "../trade/TradePageFrame";
import { Pager } from "../payments/PaymentBits";
import type { LiveResource } from "../../hooks/use-live-resource";
import type { Page } from "../../lib/payment-types";

export function PagedList<T>({
  resource,
  onPage,
  empty,
  filters,
  children,
}: {
  resource: LiveResource<Page<T>>;
  onPage: (page: number) => void;
  empty: string;
  filters?: ReactNode;
  children: (items: T[]) => ReactNode;
}) {
  let body;
  if (resource.state.status === "loading") body = <SkeletonRows rows={4} />;
  else if (resource.state.status === "error")
    body = <ErrorState message={resource.state.error.message || "Could not load this list."} onRetry={resource.reload} />;
  else if (resource.state.data.items.length === 0) body = <EmptyState title={empty} />;
  else
    body = (
      <>
        {children(resource.state.data.items)}
        <Pager page={resource.state.data.page} pages={resource.state.data.pages} onPage={onPage} />
      </>
    );
  return (
    <div className="space-y-4">
      {filters}
      {body}
    </div>
  );
}

export function Filters({
  options,
  value,
  onChange,
}: {
  options: readonly { value: string | null; label: string }[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return <StatusChips options={options} value={value} onChange={onChange} label="Filter by status" />;
}

/** One record: heading line, facts grid and actions, stacked on phones. */
export function Row({ title, status, facts, actions, children }: { title: ReactNode; status?: ReactNode; facts?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <li className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 font-semibold">{title}</div>
        {status}
      </div>
      {facts && <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{facts}</dl>}
      {children}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  return <span className="text-sm font-normal text-muted-foreground">{typeof children === "string" ? t(children) : children}</span>;
}
