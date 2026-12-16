// /admin/audit — every sensitive admin decision (accounts, drivers, agents, listings, disputes,
// money): who, what, when, why, and the state before and after. The database refuses any
// change or deletion of these rows.
import { useState } from "react";
import { ScrollText } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { AdminFrame, Pill } from "../components/admin/AdminKit";
import { Filters, PagedList } from "../components/finance/FinanceKit";
import { useLiveResource } from "../hooks/use-live-resource";
import { adminApi, humanize, type AuditEntry, formatWhen } from "../lib/admin-api";

const KINDS = [
  { value: null, label: "Everything" },
  { value: "user", label: "Accounts" },
  { value: "driver", label: "Drivers" },
  { value: "district_agent", label: "Agents" },
  { value: "listing", label: "Listings" },
  { value: "dispute", label: "Disputes" },
  { value: "refund", label: "Refunds" },
  { value: "payout", label: "Withdrawals" },
] as const;

function describe(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${humanize(k)}: ${v === null ? "—" : String(v)}`)
      .join(", ");
  }
  return String(value);
}

export function AuditRow({ entry }: { entry: AuditEntry }) {
  const { t, language } = useLanguage();
  const { reason, note, previous, new: next, ...rest } = entry.detail as Record<string, unknown>;
  const extra = Object.entries(rest).filter(([, v]) => v !== null && typeof v !== "object");
  return (
    <li className="rounded-xl border bg-card p-3 text-sm sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="flex items-center gap-2 font-semibold">
          <ScrollText className="size-4 text-muted-foreground" aria-hidden />
          {t(humanize(entry.action.replace(/[._]/g, " ")))}
        </span>
        <Pill>{t(humanize(entry.target_type))}</Pill>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {entry.actor_name} · {formatWhen(entry.created_at, language)}
        {entry.target_id && <span className="tabular"> · #{entry.target_id.slice(0, 8)}</span>}
      </p>
      {(reason || note) ? <p className="mt-2">{t("Reason")}: {String(reason ?? note)}</p> : null}
      {(previous !== undefined || next !== undefined) && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("Before")}: {describe(previous)} → {t("After")}: {describe(next)}
        </p>
      )}
      {extra.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{extra.map(([k, v]) => `${humanize(k)}: ${String(v)}`).join(" · ")}</p>
      )}
    </li>
  );
}

export function AdminAuditPage() {
  const [kind, setKind] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const list = useLiveResource(`admin-audit-${kind}-${page}`, (signal) =>
    adminApi.audit({ target_type: kind ?? undefined, page }, signal),
  );
  return (
    <AdminFrame title="Audit trail" description="Every admin decision, with its reason. These records cannot be changed or deleted.">
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No decision recorded yet."
        filters={<Filters options={KINDS} value={kind} onChange={(v) => { setKind(v); setPage(1); }} />}
      >
        {(items) => (
          <ul className="space-y-2">
            {items.map((e) => (
              <AuditRow key={e.audit_id} entry={e} />
            ))}
          </ul>
        )}
      </PagedList>
    </AdminFrame>
  );
}
