import { useState, type FormEvent } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { ActionError } from "../trade/TradeBits";
import { fieldClass } from "../../lib/buyer";
import {
  adminApi,
  normaliseAgentPhone,
  pickName,
  validateAgentForm,
  type CreatedAgent,
  type DistrictCoverage,
} from "../../lib/admin-api";

/**
 * Admin only (the server checks the role again): create a district agent from a name, phone
 * number and district. The server sets up the phone sign-in, the agent account and the agent
 * record; the agent then signs in with that phone number.
 */
export function CreateAgentDialog({
  open,
  districts,
  onClose,
  onCreated,
}: {
  open: boolean;
  districts: DistrictCoverage[];
  onClose: () => void;
  onCreated: (agent: CreatedAgent) => void;
}) {
  const { t, language } = useLanguage();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [district, setDistrict] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const free = districts
    .filter((d) => !d.agent_id)
    .sort((a, b) => pickName(language, a.name_en, a.name_bn).localeCompare(pickName(language, b.name_en, b.name_bn)));

  function reset() {
    setName("");
    setPhone("");
    setDistrict("");
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const problem = validateAgentForm({ name, phone, district });
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const agent = await adminApi.createAgent({
        name: name.trim(),
        phone_number: normaliseAgentPhone(phone)!,
        district_id: Number(district),
      });
      reset();
      onCreated(agent);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the agent.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Create a district agent")}</DialogTitle>
          <DialogDescription>
            {t("The agent signs in with this phone number. Only districts without an agent are listed.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3" noValidate>
          <label className="block text-xs font-medium">
            {t("Full name")}
            <input className={`${fieldClass} mt-1 w-full`} value={name} maxLength={120} autoComplete="off"
              onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block text-xs font-medium">
            {t("Phone number")}
            <input className={`${fieldClass} mt-1 w-full`} value={phone} inputMode="tel" placeholder="01712345678"
              maxLength={20} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label className="block text-xs font-medium">
            {t("District")}
            <select className={`${fieldClass} mt-1 w-full`} value={district} onChange={(e) => setDistrict(e.target.value)}>
              <option value="">{t("Choose a district")}</option>
              {free.map((d) => (
                <option key={d.district_id} value={d.district_id}>
                  {pickName(language, d.name_en, d.name_bn)}
                </option>
              ))}
            </select>
          </label>
          {free.length === 0 && <p className="text-xs text-muted-foreground">{t("Every district already has an agent.")}</p>}
          <ActionError message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving || free.length === 0}>
              {saving ? <Loader2 className="animate-spin" /> : <UserPlus />}
              {t("Create agent")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
