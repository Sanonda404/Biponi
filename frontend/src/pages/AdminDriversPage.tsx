// /admin/drivers — driver identity and vehicle verification, apart from reputation: vehicle
// details, delivery record, rating and any cash the driver still holds for Biponi, with the
// audited decisions (approve, reject, suspend, restore, ask for a correction).
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, PencilLine, RotateCcw, Ban, X } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { AdminFrame, Fact, Pill, SearchBox } from "../components/admin/AdminKit";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Filters, PagedList } from "../components/finance/FinanceKit";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { DRIVER_ACTIONS, adminApi, humanize, taka, type AdminDriverRow, type DriverAction, formatWhen, toneOf } from "../lib/admin-api";

const STATUSES = [
  { value: null, label: "All drivers" },
  { value: "pending", label: "Waiting" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: "suspended", label: "Suspended" },
] as const;

const ACTION_UI: Record<DriverAction, { label: string; title: string; icon: typeof Check; destructive?: boolean; reason: boolean }> = {
  approve: { label: "Approve", title: "Approve this driver?", icon: Check, reason: false },
  reject: { label: "Reject", title: "Reject this driver?", icon: X, destructive: true, reason: true },
  suspend: { label: "Suspend", title: "Suspend this driver?", icon: Ban, destructive: true, reason: true },
  restore: { label: "Restore", title: "Restore this driver?", icon: RotateCcw, reason: true },
  request_correction: { label: "Ask for a correction", title: "Ask the driver to correct their details?", icon: PencilLine, reason: true },
};

export function DriverCard({ driver, onAction }: { driver: AdminDriverRow; onAction: (d: AdminDriverRow, a: DriverAction) => void }) {
  const { t, language } = useLanguage();
  return (
    <li className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{driver.full_name}</p>
          <p className="text-xs text-muted-foreground tabular">{driver.phone}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Pill tone={toneOf(driver.verification_status)}>{t(humanize(driver.verification_status))}</Pill>
          {driver.account_status === "suspended" && <Pill tone="bad">{t("Account suspended")}</Pill>}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label="Vehicle">{driver.vehicle_type ? t(humanize(driver.vehicle_type)) : t("Not added")}</Fact>
        <Fact label="Registration">{driver.vehicle_reg_no || t("Not added")}</Fact>
        <Fact label="Capacity">{driver.capacity_kg ? `${t(String(Number(driver.capacity_kg)))} ${t("kg")}` : "—"}</Fact>
        <Fact label="Licence">{driver.license_no || "—"}</Fact>
        <Fact label="Deliveries completed">{t(String(driver.deliveries_completed))}</Fact>
        <Fact label="Active / cancelled">{t(String(driver.deliveries_active))} / {t(String(driver.deliveries_cancelled))}</Fact>
        <Fact label="Rating">{driver.avg_rating ? `${driver.avg_rating} (${t(String(driver.reviews_received))})` : t("No reviews yet")}</Fact>
        <Fact label="Cash held for Biponi">{taka(driver.cash_held)}</Fact>
      </dl>
      {driver.verification_note && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs">
          {t("Last note")}: {driver.verification_note}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t("Last location report")}: {formatWhen(driver.last_located_at, language)}
        {driver.collections_pending > 0 && ` · ${t(String(driver.collections_pending))} ${t("cash collections pending")}`}
      </p>
      <div className="flex flex-wrap gap-2">
        {DRIVER_ACTIONS[driver.verification_status].map((action) => {
          const ui = ACTION_UI[action];
          const Icon = ui.icon;
          return (
            <Button key={action} type="button" size="sm" variant={ui.destructive ? "destructive" : action === "approve" ? "default" : "outline"}
              onClick={() => onAction(driver, action)}>
              <Icon aria-hidden />
              {t(ui.label)}
            </Button>
          );
        })}
      </div>
    </li>
  );
}

export function AdminDriversPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const status = params.get("status");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<{ driver: AdminDriverRow; action: DriverAction } | null>(null);
  const list = useLiveResource(`admin-drivers-${status}-${q}-${page}`, (signal) =>
    adminApi.drivers({ status: status ?? undefined, q, page }, signal),
  );
  const onSearch = useCallback((v: string) => {
    setQ(v);
    setPage(1);
  }, []);

  async function submit(values: Record<string, string>) {
    if (!pending) return;
    await adminApi.decideDriver(pending.driver.user_id, pending.action, values.reason);
    setPending(null);
    list.refresh();
    toast.success(t("Saved. The driver is notified and the decision is in the audit trail."));
  }

  const ui = pending ? ACTION_UI[pending.action] : null;
  return (
    <AdminFrame title="Drivers" description="Verify identity and vehicle. Ratings and badges are reputation and are never changed here.">
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No driver matches these filters."
        filters={
          <div className="space-y-3">
            <SearchBox value={q} onChange={onSearch} placeholder="Search by name, phone or plate" />
            <Filters
              options={STATUSES}
              value={status}
              onChange={(v) => {
                const next = new URLSearchParams(params);
                if (v) next.set("status", v);
                else next.delete("status");
                setParams(next, { replace: true });
                setPage(1);
              }}
            />
          </div>
        }
      >
        {(items) => (
          <ul className="grid gap-3 lg:grid-cols-2">
            {items.map((d) => (
              <DriverCard key={d.user_id} driver={d} onAction={(driver, action) => setPending({ driver, action })} />
            ))}
          </ul>
        )}
      </PagedList>
      <ActionDialog
        open={pending !== null}
        title={ui?.title ?? ""}
        description={pending?.driver.full_name}
        submitLabel={ui?.label ?? ""}
        destructive={ui?.destructive}
        fields={ui?.reason ? [{ name: "reason", label: "Reason (the driver sees it)", kind: "textarea", min: 3 }]
          : [{ name: "reason", label: "Note", kind: "textarea", optional: true }]}
        onClose={() => setPending(null)}
        onSubmit={submit}
      />
    </AdminFrame>
  );
}
