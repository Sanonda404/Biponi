// /admin/agents — district coverage. District agents are their own feature (created on the
// district-agent screens or with "Create agent" here: admin only, checked again by the server); here an admin sees which districts have an active agent, each
// district's waiting listings and farmer messages, and can pause or resume an agent (audited).
// Agents never see this page or any other district's data.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MapPinned, Pause, Play, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { AdminFrame, Pill } from "../components/admin/AdminKit";
import { CreateAgentDialog } from "../components/admin/CreateAgentDialog";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Filters } from "../components/finance/FinanceKit";
import { StatTile } from "../components/kit/StatTile";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { adminApi, coverageFilter, pickName, type CoverageShow as Show, type DistrictCoverage } from "../lib/admin-api";

export function AdminAgentsPage() {
  const { t, language } = useLanguage();
  const [show, setShow] = useState<Show>("uncovered");
  const [pending, setPending] = useState<DistrictCoverage | null>(null);
  const [creating, setCreating] = useState(false);
  const data = useLiveResource("admin-coverage", (signal) => adminApi.coverage(signal), { pollMs: 60_000 });
  const rows = useMemo(
    () => (data.state.status === "success" ? coverageFilter(data.state.data.districts, show) : []),
    [data.state, show],
  );

  async function submit(values: Record<string, string>) {
    if (!pending?.agent_id) return;
    const next = await adminApi.setAgentActive(pending.agent_id, !pending.agent_active, values.reason);
    data.setData(next);
    setPending(null);
    toast.success(t("Saved. The decision is in the audit trail."));
  }

  return (
    <AdminFrame
      title="Agents and districts"
      description="Which districts an active agent covers. Listings from the others wait for an admin."
      actions={
        <Button type="button" onClick={() => setCreating(true)} disabled={data.state.status !== "success"}>
          <UserPlus aria-hidden />
          {t("Create agent")}
        </Button>
      }
    >
      {data.state.status === "loading" ? (
        <SkeletonRows rows={5} />
      ) : data.state.status === "error" ? (
        <ErrorState message={data.state.error.message} onRetry={data.reload} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label={t("Active agents")} value={t(String(data.state.data.agents_active))} />
            <StatTile label={t("All agents")} value={t(String(data.state.data.agents_total))} />
            <StatTile label={t("Districts without an agent")} value={t(String(data.state.data.districts_without_agent))} tone="warning" />
            <StatTile label={t("Listings waiting there")} value={t(String(data.state.data.pending_without_agent))}
              to="/admin/listings" hint={t("Review")} tone={data.state.data.pending_without_agent ? "warning" : "default"} />
          </div>
          <Filters
            options={[
              { value: "uncovered", label: "Without an active agent" },
              { value: "waiting", label: "With work waiting" },
              { value: "all", label: "All districts" },
            ]}
            value={show}
            onChange={(v) => setShow((v as Show) ?? "all")}
          />
          {rows.length === 0 ? (
            <EmptyState icon={<MapPinned />} title={t("No district in this view.")} />
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="p-3 font-medium">{t("District")}</th>
                    <th className="p-3 font-medium">{t("Agent")}</th>
                    <th className="p-3 text-right font-medium">{t("Farmers")}</th>
                    <th className="p-3 text-right font-medium">{t("Listings waiting")}</th>
                    <th className="p-3 text-right font-medium">{t("Open messages")}</th>
                    <th className="p-3 font-medium"><span className="sr-only">{t("Actions")}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.district_id}>
                      <td className="p-3 font-medium">{pickName(language, r.name_en, r.name_bn)}</td>
                      <td className="p-3">
                        {r.agent_id ? (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {r.agent_name}
                            <Pill tone={r.agent_active ? "good" : "muted"}>{t(r.agent_active ? "Active" : "Paused")}</Pill>
                          </span>
                        ) : (
                          <Pill tone="warn">{t("No agent")}</Pill>
                        )}
                      </td>
                      <td className="p-3 text-right tabular">{t(String(r.farmers))}</td>
                      <td className="p-3 text-right tabular">
                        {r.pending_listings > 0 ? (
                          <Link className="font-semibold text-primary underline-offset-2 hover:underline" to="/admin/listings">
                            {t(String(r.pending_listings))}
                          </Link>
                        ) : t("0")}
                      </td>
                      <td className="p-3 text-right tabular">{t(String(r.open_messages))}</td>
                      <td className="p-3 text-right">
                        {r.agent_id && (
                          <Button type="button" size="sm" variant="outline" onClick={() => setPending(r)}>
                            {r.agent_active ? <Pause aria-hidden /> : <Play aria-hidden />}
                            {t(r.agent_active ? "Pause agent" : "Resume agent")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <CreateAgentDialog
        open={creating}
        districts={data.state.status === "success" ? data.state.data.districts : []}
        onClose={() => setCreating(false)}
        onCreated={(agent) => {
          setCreating(false);
          data.reload();
          toast.success(`${t("Agent created")}: ${agent.name} · ${pickName(language, agent.district_name_en, agent.district_name_bn)}`);
        }}
      />
      <ActionDialog
        open={pending !== null}
        title={pending?.agent_active ? "Pause this agent?" : "Resume this agent?"}
        description={pending ? `${pending.agent_name} · ${pickName(language, pending.name_en, pending.name_bn)}` : undefined}
        submitLabel={pending?.agent_active ? "Pause agent" : "Resume agent"}
        destructive={!!pending?.agent_active}
        fields={[{ name: "reason", label: "Reason (kept in the audit trail)", kind: "textarea", min: 3 }]}
        onClose={() => setPending(null)}
        onSubmit={submit}
      />
    </AdminFrame>
  );
}
