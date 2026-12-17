import { useEffect, useState, type FormEvent } from "react";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { ActionError } from "../trade/TradeBits";
import { fieldClass } from "../../lib/buyer";
import { adminApi, moveTargets, pickName, type AgentRow, type Coverage, type DistrictCoverage } from "../../lib/admin-api";


/** Admin only (checked again by the server): give an agent another district, with a reason for the audit trail. */
export function MoveAgentDialog({
  agent,
  districts,
  onClose,
  onMoved,
}: {
  agent: AgentRow | null;
  districts: DistrictCoverage[];
  onClose: () => void;
  onMoved: (coverage: Coverage) => void;
}) {
  const { t, language } = useLanguage();
  const [district, setDistrict] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDistrict("");
    setReason("");
    setError(null);
  }, [agent?.agent_id]);
  const targets = agent
    ? moveTargets(agent, districts).sort((a, b) =>
        pickName(language, a.name_en, a.name_bn).localeCompare(pickName(language, b.name_en, b.name_bn)))
    : [];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!agent || saving) return;
    if (!district) return setError("Choose the new district.");
    if (reason.trim().length < 3) return setError("Give a reason (at least 3 characters). It is kept in the audit trail.");
    setSaving(true);
    setError(null);
    try {
      onMoved(await adminApi.moveAgent(agent.agent_id, Number(district), reason.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move the agent.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={agent !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Move agent to another district")}</DialogTitle>
          <DialogDescription>
            {agent ? `${agent.name} · ${pickName(language, agent.district_en, agent.district_bn)}` : null}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3" noValidate>
          <label className="block text-xs font-medium">
            {t("New district")}
            <select className={`${fieldClass} mt-1 w-full`} value={district} onChange={(e) => setDistrict(e.target.value)}>
              <option value="">{t("Choose a district")}</option>
              {targets.map((d) => (
                <option key={d.district_id} value={d.district_id}>
                  {pickName(language, d.name_en, d.name_bn)}
                </option>
              ))}
            </select>
          </label>
          {agent?.is_active && (
            <p className="text-xs text-muted-foreground">{t("Only districts without an active agent are listed.")}</p>
          )}
          <label className="block text-xs font-medium">
            {t("Reason (kept in the audit trail)")}
            <textarea className={`${fieldClass} mt-1 w-full`} rows={2} maxLength={500} value={reason}
              onChange={(e) => setReason(e.target.value)} />
          </label>
          <ActionError message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving || targets.length === 0}>
              {saving ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />}
              {t("Move agent")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
