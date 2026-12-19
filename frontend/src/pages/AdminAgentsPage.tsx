// /admin/agents — district agents and the districts they cover (admin only; the server checks
// every request). Two views of the same data:
//   Districts  which districts have an active agent, and the listings and farmer messages that
//              wait in each (listings from uncovered districts wait for an admin);
//   Agents     every agent, current or former: invited agents waiting for their first sign-in,
//              paused agents that can be resumed (if their district is free) or moved.
// An agent is invited by phone number: they sign in with that number and an SMS code, and the
// first sign-in links their account. Every change asks for a reason and is audited.
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRightLeft, MapPinned, Pause, Play, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { AdminFrame, MetricStrip, Pill } from "../components/admin/AdminKit";
import { CreateAgentDialog } from "../components/admin/CreateAgentDialog";
import { MoveAgentDialog } from "../components/admin/MoveAgentDialog";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Filters } from "../components/finance/FinanceKit";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { TabPanel, UnderlineTabs } from "../components/kit/UnderlineTabs";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import {
  adminApi,
  agentState,
  coverageFilter,
  formatWhen,
  pickName,
  type AgentRow,
  type CoverageShow as Show,
} from "../lib/admin-api";

type View = "districts" | "agents";
const VIEWS = [
  { value: "districts", label: "Districts" },
  { value: "agents", label: "Agents" },
] as const;


export function AdminAgentsPage() {
  const { t, language } = useLanguage();
  const [params, setParams] = useSearchParams();
  const view: View = params.get("view") === "agents" ? "agents" : "districts";
  const [show, setShow] = useState<Show>("uncovered");
  const [toggling, setToggling] = useState<AgentRow | null>(null);
  const [moving, setMoving] = useState<AgentRow | null>(null);
  const [creating, setCreating] = useState(false);
  const data = useLiveResource("admin-coverage", (signal) => adminApi.coverage(signal), { pollMs: 60_000 });
  const coverage = data.state.status === "success" ? data.state.data : null;
  const rows = useMemo(() => (coverage ? coverageFilter(coverage.districts, show) : []), [coverage, show]);
  const agents = useMemo(() => coverage?.agents ?? [], [coverage]);
  const agentById = useMemo(() => new Map(agents.map((a) => [a.agent_id, a])), [agents]);

  function choose(next: View) {
    const p = new URLSearchParams(params);
    if (next === "districts") p.delete("view");
    else p.set("view", next);
    setParams(p, { replace: true });
  }

  async function submitToggle(values: Record<string, string>) {
    if (!toggling) return;
    data.setData(await adminApi.setAgentActive(toggling.agent_id, !toggling.is_active, values.reason));
    setToggling(null);
    toast.success(t("Saved. The decision is in the audit trail."));
  }

  const actions = (agent: AgentRow) => (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setToggling(agent)}>
        {agent.is_active ? <Pause aria-hidden /> : <Play aria-hidden />}
        {t(agent.is_active ? "Pause" : "Resume")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setMoving(agent)}>
        <ArrowRightLeft aria-hidden />
        {t("Move")}
      </Button>
    </div>
  );

  return (
    <AdminFrame
      title="District agents"
      description="Agents review new listings and answer farmers in their district. Listings from districts without an active agent wait for an admin."
      actions={
        <Button type="button" onClick={() => setCreating(true)} disabled={!coverage}>
          <UserPlus aria-hidden />
          {t("Create agent")}
        </Button>
      }
    >
      {data.state.status === "loading" ? (
        <SkeletonRows rows={5} />
      ) : data.state.status === "error" ? (
        <ErrorState message={data.state.error.message} onRetry={data.reload} />
      ) : coverage ? (
        <>
          <MetricStrip
            tone="blue"
            metrics={[
              { label: "Active agents", value: t(String(coverage.agents_active)), hint: `${t(String(coverage.agents_total))} ${t("in all")}` },
              {
                label: "Waiting for first sign-in", value: t(String(coverage.agents_awaiting_sign_in ?? 0)),
                hint: t("Invited, not signed in yet"),
              },
              {
                label: "Districts without an agent", value: t(String(coverage.districts_without_agent)),
                tone: coverage.districts_without_agent ? "attention" : "default",
              },
              {
                label: "Listings waiting there", value: t(String(coverage.pending_without_agent)), to: "/admin/listings",
                hint: t("Review them"), tone: coverage.pending_without_agent ? "attention" : "default",
              },
            ]}
          />
          <UnderlineTabs
            label={t("Agent views")}
            idPrefix="agents-view"
            value={view}
            onChange={choose}
            items={VIEWS.map((v) => ({ value: v.value, label: t(v.label) }))}
          />
          <TabPanel idPrefix="agents-view" value={view} className="space-y-4">
            {view === "districts" ? (
              <>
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
                  <div className="relative overflow-x-auto rounded-xl border bg-card">
                    <table className="w-full min-w-[680px] text-sm">
                      <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="p-3 font-medium">{t("District")}</th>
                          <th scope="col" className="p-3 font-medium">{t("Agent")}</th>
                          <th scope="col" className="p-3 text-right font-medium">{t("Farmers")}</th>
                          <th scope="col" className="p-3 text-right font-medium">{t("Listings waiting")}</th>
                          <th scope="col" className="p-3 text-right font-medium">{t("Open messages")}</th>
                          <th scope="col" className="p-3 font-medium"><span className="sr-only">{t("Actions")}</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows.map((r) => {
                          const agent = r.agent_id ? agentById.get(r.agent_id) : undefined;
                          const state = agentState({ is_active: r.agent_active, awaiting_sign_in: r.agent_awaiting_sign_in });
                          return (
                            <tr key={r.district_id} className="hover:bg-muted/30">
                              <th scope="row" className="p-3 text-left font-medium">{pickName(language, r.name_en, r.name_bn)}</th>
                              <td className="p-3">
                                {r.agent_id ? (
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    {r.agent_name}
                                    <Pill tone={state.tone}>{t(state.label)}</Pill>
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
                              <td className="p-3 text-right">{agent ? actions(agent) : null}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : agents.length === 0 ? (
              <EmptyState icon={<Users />} title={t("No district agent yet.")} body={t("Create the first agent for a district.")} />
            ) : (
              <div className="relative overflow-x-auto rounded-xl border bg-card">
                <table className="w-full min-w-[680px] text-sm">
                  <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="p-3 font-medium">{t("Agent")}</th>
                      <th scope="col" className="p-3 font-medium">{t("Phone")}</th>
                      <th scope="col" className="p-3 font-medium">{t("District")}</th>
                      <th scope="col" className="p-3 font-medium">{t("Status")}</th>
                      <th scope="col" className="p-3 font-medium">{t("Created")}</th>
                      <th scope="col" className="p-3 font-medium"><span className="sr-only">{t("Actions")}</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {agents.map((a) => {
                      const state = agentState(a);
                      return (
                        <tr key={a.agent_id} className="hover:bg-muted/30">
                          <th scope="row" className="p-3 text-left font-medium">{a.name}</th>
                          <td className="p-3 tabular">{a.phone_number}</td>
                          <td className="p-3">{pickName(language, a.district_en, a.district_bn)}</td>
                          <td className="p-3"><Pill tone={state.tone}>{t(state.label)}</Pill></td>
                          <td className="p-3 text-muted-foreground">{formatWhen(a.created_at, language)}</td>
                          <td className="p-3 text-right">{actions(a)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </TabPanel>
        </>
      ) : null}
      <CreateAgentDialog
        open={creating}
        districts={coverage?.districts ?? []}
        onClose={() => setCreating(false)}
        onCreated={(agent) => {
          setCreating(false);
          data.reload();
          toast.success(`${t("Agent created")}: ${agent.name} · ${pickName(language, agent.district_name_en, agent.district_name_bn)}`, {
            description: t("They can sign in now with this phone number and an SMS code."),
          });
        }}
      />
      <MoveAgentDialog
        agent={moving}
        districts={coverage?.districts ?? []}
        onClose={() => setMoving(null)}
        onMoved={(next) => {
          data.setData(next);
          setMoving(null);
          toast.success(t("Saved. The decision is in the audit trail."));
        }}
      />
      <ActionDialog
        open={toggling !== null}
        title={toggling?.is_active ? "Pause this agent?" : "Resume this agent?"}
        description={toggling ? `${toggling.name} · ${pickName(language, toggling.district_en, toggling.district_bn)}` : undefined}
        submitLabel={toggling?.is_active ? "Pause agent" : "Resume agent"}
        destructive={!!toggling?.is_active}
        fields={[{ name: "reason", label: "Reason (kept in the audit trail)", kind: "textarea", min: 3 }]}
        onClose={() => setToggling(null)}
        onSubmit={submitToggle}
      />
    </AdminFrame>
  );
}
