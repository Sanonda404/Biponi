// Fees, commissions and switches. Each save adds a new version (the old ones stay, so every
// payment keeps the policy it was charged under); the server validates every number.
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { ActionError } from "../trade/TradeBits";
import { ErrorState, SkeletonRows } from "../kit/States";
import { Panel, Taka } from "../payments/PaymentBits";
import { useApiResource } from "../../hooks/use-api-resource";
import { fieldClass } from "../../lib/buyer";
import { financeAdminApi } from "../../lib/payment-api";
import { formatDateTime } from "../../lib/payment-format";
import type { FinanceSettings, FinanceSettingsInput } from "../../lib/payment-types";

type NumberKey = Exclude<keyof FinanceSettingsInput, "bkash_enabled" | "cod_enabled" | "note" | "cod_max_amount">;

const NUMBER_FIELDS: { key: NumberKey; label: string; hint: string }[] = [
  { key: "farmer_commission_pct", label: "Farmer commission (%)", hint: "Taken from the crop price before it reaches the farmer." },
  { key: "driver_commission_pct", label: "Driver commission (%)", hint: "Taken from the delivery fee before it reaches the driver." },
  { key: "buyer_platform_fee_pct", label: "Buyer platform fee (%)", hint: "Added to the buyer's total, as a share of the crop price." },
  { key: "buyer_platform_fee_fixed", label: "Buyer platform fee (৳ per order)", hint: "A fixed amount added to each order." },
  { key: "cod_fee", label: "Cash on delivery fee (৳)", hint: "Added only when the buyer pays in cash." },
  { key: "min_withdrawal", label: "Minimum withdrawal (৳)", hint: "" },
  { key: "withdrawal_fee", label: "Withdrawal fee (৳)", hint: "Kept by Biponi from each withdrawal." },
];

const plain = (value: string | null) => (value == null ? "" : String(Number(value)));

export function FinanceSettingsPanel() {
  const resource = useApiResource("finance-settings", (signal) => financeAdminApi.settings(signal));
  const [version, setVersion] = useState(0);
  if (resource.state.status === "loading") return <SkeletonRows rows={3} />;
  if (resource.state.status === "error")
    return <ErrorState message={resource.state.error.message || "Could not load the settings."} onRetry={resource.reload} />;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <SettingsForm
        key={resource.state.data.settings_id}
        current={resource.state.data}
        onSaved={() => {
          resource.reload();
          setVersion((v) => v + 1);
        }}
      />
      <SettingsHistory key={version} />
    </div>
  );
}

function SettingsForm({ current, onSaved }: { current: FinanceSettings; onSaved: () => void }) {
  const { t } = useLanguage();
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, plain(current[f.key])])),
    cod_max_amount: plain(current.cod_max_amount),
  }));
  const [bkash, setBkash] = useState(current.bkash_enabled);
  const [cod, setCod] = useState(current.cod_enabled);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    for (const field of NUMBER_FIELDS) {
      const v = values[field.key]?.trim() ?? "";
      if (!/^\d+(\.\d{1,2})?$/.test(v)) return setError(`${t(field.label)}: ${t("Enter a number with at most two decimals.")}`);
    }
    const max = values.cod_max_amount?.trim() ?? "";
    if (max && !/^\d+(\.\d{1,2})?$/.test(max)) return setError(`${t("Cash on delivery limit (৳)")}: ${t("Enter a number with at most two decimals.")}`);
    if (note.trim().length < 3) return setError("Say why the policy changes (at least 3 characters).");
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...(Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, values[f.key].trim()])) as Record<NumberKey, string>),
        cod_max_amount: max && Number(max) > 0 ? max : null,
        bkash_enabled: bkash,
        cod_enabled: cod,
        note: note.trim(),
      };
      await financeAdminApi.updateSettings(body);
      toast.success(t("Settings saved. New orders use them from now on."));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t("Fees and commissions")} description={t("Changes apply to payments started from now on. Payments already made keep their old fees.")}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          {NUMBER_FIELDS.map((field) => (
            <div key={field.key}>
              <label htmlFor={`${id}-${field.key}`} className="text-sm font-medium">
                {t(field.label)}
              </label>
              <input
                id={`${id}-${field.key}`}
                inputMode="decimal"
                className={fieldClass}
                value={values[field.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
              />
              {field.hint && <p className="mt-1 text-xs text-muted-foreground">{t(field.hint)}</p>}
            </div>
          ))}
          <div>
            <label htmlFor={`${id}-codmax`} className="text-sm font-medium">
              {t("Cash on delivery limit (৳)")}
            </label>
            <input
              id={`${id}-codmax`}
              inputMode="decimal"
              className={fieldClass}
              placeholder={t("No limit")}
              value={values.cod_max_amount ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, cod_max_amount: e.target.value }))}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t("Orders above this must be paid with bKash. Leave empty for no limit.")}</p>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border p-3">
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            <span>
              {t("bKash payments")}
              <span className="block text-xs font-normal text-muted-foreground">
                {current.bkash_configured
                  ? t(current.bkash_mode === "production" ? "Live bKash account connected." : "bKash sandbox (test) account connected.")
                  : t(current.bkash_unavailable_reason ?? "bKash is not configured on the server.")}
              </span>
            </span>
            <Switch checked={bkash} onCheckedChange={setBkash} aria-label={t("bKash payments")} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            <span>{t("Cash on delivery")}</span>
            <Switch checked={cod} onCheckedChange={setCod} aria-label={t("Cash on delivery")} />
          </label>
        </div>

        <div>
          <label htmlFor={`${id}-note`} className="text-sm font-medium">
            {t("Why are you changing this?")}
          </label>
          <textarea id={`${id}-note`} rows={2} maxLength={500} className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <ActionError message={error} />
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {t("Save new version")}
        </Button>
      </form>
    </Panel>
  );
}

function SettingsHistory() {
  const { t } = useLanguage();
  const resource = useApiResource("finance-settings-history", (signal) => financeAdminApi.settingsHistory(signal));
  if (resource.state.status !== "success") return null;
  return (
    <Panel title={t("Earlier versions")}>
      <ol className="space-y-3 text-sm">
        {resource.state.data.map((s) => (
          <li key={s.settings_id} className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">{t(formatDateTime(s.created_at))}</p>
            {s.note && <p className="mt-0.5 font-medium">{s.note}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Farmer")} {t(String(Number(s.farmer_commission_pct)))}% · {t("Driver")} {t(String(Number(s.driver_commission_pct)))}% ·{" "}
              {t("Buyer")} {t(String(Number(s.buyer_platform_fee_pct)))}% + <Taka value={s.buyer_platform_fee_fixed} /> · COD{" "}
              <Taka value={s.cod_fee} />
            </p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
