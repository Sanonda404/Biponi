// /admin/disputes — disputes raised by an order's buyer, farmer or driver. An admin looks into
// them and closes them with a note both sides see. Deciding a dispute never moves money: while
// one is open the order's payment waits in escrow and its reviews do not count; a refund, if
// one is due, is a separate step in Finance.
import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Search, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { AdminFrame, Fact, Pill } from "../components/admin/AdminKit";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Filters, PagedList } from "../components/finance/FinanceKit";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { adminApi, humanize, pickName, taka, type Dispute, formatWhen, toneOf } from "../lib/admin-api";

const STATUSES = [
  { value: "active", label: "Open or being looked into" },
  { value: "resolved", label: "Resolved" },
  { value: "rejected", label: "Closed without action" },
  { value: null, label: "All" },
] as const;

type Decision = "investigating" | "resolved" | "rejected";

const DECISION_UI: Record<Decision, { label: string; title: string; destructive?: boolean }> = {
  investigating: { label: "Look into it", title: "Start looking into this dispute?" },
  resolved: { label: "Resolve", title: "Resolve this dispute?" },
  rejected: { label: "Close without action", title: "Close this dispute without action?", destructive: true },
};

export function DisputeCard({ dispute, onDecide }: { dispute: Dispute; onDecide?: (d: Dispute, s: Decision) => void }) {
  const { t, language } = useLanguage();
  const open = dispute.status === "open" || dispute.status === "investigating";
  return (
    <li className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">
            {t(humanize(dispute.reason))} · {pickName(language, dispute.crop_en, dispute.crop_bn) || t("Order")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Raised by")} {dispute.raised_by_name} ({t(humanize(dispute.raised_by_role))}) · {formatWhen(dispute.created_at, language)}
          </p>
        </div>
        <Pill tone={toneOf(dispute.status)}>{t(humanize(dispute.status))}</Pill>
      </div>
      {dispute.description && <p className="text-sm">{dispute.description}</p>}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label="Farmer">{dispute.farmer_name}</Fact>
        <Fact label="Buyer">{dispute.buyer_name}</Fact>
        <Fact label="Goods total">{taka(dispute.order_total)}</Fact>
        <Fact label="Order">
          <Link className="text-primary underline-offset-2 hover:underline" to={`/admin/orders?q=${dispute.order_id.slice(0, 8)}`}>
            #{dispute.order_id.slice(0, 8)}
          </Link>
        </Fact>
      </dl>
      {dispute.admin_note && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs">
          {t("Admin note")}: {dispute.admin_note}
          {dispute.resolved_by_name && ` · ${dispute.resolved_by_name}`}
        </p>
      )}
      {open && onDecide && (
        <div className="flex flex-wrap gap-2">
          {dispute.status === "open" && (
            <Button type="button" size="sm" variant="outline" onClick={() => onDecide(dispute, "investigating")}>
              <Search aria-hidden />
              {t("Look into it")}
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => onDecide(dispute, "resolved")}>
            <CheckCircle2 aria-hidden />
            {t("Resolve")}
          </Button>
          <Button type="button" size="sm" variant="destructive" onClick={() => onDecide(dispute, "rejected")}>
            <XCircle aria-hidden />
            {t("Close without action")}
          </Button>
        </div>
      )}
    </li>
  );
}

export function AdminDisputesPage() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<string | null>("active");
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<{ dispute: Dispute; decision: Decision } | null>(null);
  const list = useLiveResource(`admin-disputes-${status}-${page}`, (signal) =>
    adminApi.disputes({ status: status ?? undefined, page }, signal), { pollMs: 60_000 },
  );

  async function submit(values: Record<string, string>) {
    if (!pending) return;
    await adminApi.decideDispute(pending.dispute.dispute_id, pending.decision, values.note);
    setPending(null);
    list.refresh();
    toast.success(t("Saved. Both sides are notified."));
  }

  const ui = pending ? DECISION_UI[pending.decision] : null;
  return (
    <AdminFrame
      title="Disputes"
      description="Deciding a dispute never moves money. While it is open the payment waits; a refund is a separate step in Finance."
    >
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No dispute here."
        filters={<Filters options={STATUSES} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((d) => (
              <DisputeCard key={d.dispute_id} dispute={d} onDecide={(dispute, decision) => setPending({ dispute, decision })} />
            ))}
          </ul>
        )}
      </PagedList>
      <ActionDialog
        open={pending !== null}
        title={ui?.title ?? ""}
        description={t("Both sides see this note.")}
        submitLabel={ui?.label ?? ""}
        destructive={ui?.destructive}
        fields={[{ name: "note", label: "Note to both sides", kind: "textarea", min: 3 }]}
        onClose={() => setPending(null)}
        onSubmit={submit}
      />
    </AdminFrame>
  );
}
