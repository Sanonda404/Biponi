import { useId } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { useLanguage } from "../language-context";
import { field } from "../market-ui";
import {
  REGISTRATIONS,
  applicableRegistrations,
  emptyRegistration,
  isExpired,
  type FarmType,
  type RegistrationDraft,
  type RegistrationKind,
  type SellerType,
} from "../../lib/seller-verification";

/**
 * Registration numbers the seller already has (DLS, fisheries, trade licence, TIN ...).
 * None is required: an empty row is simply not sent. The list of kinds follows the farm type,
 * the same table the server checks. Wording says "provided by you", never "verified".
 */
export function RegistrationRowsEditor({
  rows,
  onChange,
  sellerType,
  farmType,
  disabled = false,
}: {
  rows: RegistrationDraft[];
  onChange: (rows: RegistrationDraft[]) => void;
  sellerType: SellerType;
  farmType: FarmType | null;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  const allowed = applicableRegistrations(sellerType, farmType);
  const update = (index: number, patch: Partial<RegistrationDraft>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const remove = (index: number) => onChange(rows.filter((_, i) => i !== index));
  const unused = allowed.find((kind) => !rows.some((row) => row.kind === kind)) ?? allowed[allowed.length - 1];

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {t("No registration added. That is fine: you can still join and add one later.")}
        </p>
      )}
      {rows.map((row, index) => {
        const info = REGISTRATIONS[row.kind];
        const wrongKind = !allowed.includes(row.kind);
        const expired = isExpired(row.expires_on);
        return (
          <fieldset key={index} className="space-y-3 rounded-lg border p-3 sm:p-4" disabled={disabled}>
            <legend className="sr-only">{t(info.label)}</legend>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <label className="block min-w-0 flex-1 text-xs font-medium">
                {t("Registration type")}
                <select
                  value={row.kind}
                  onChange={(e) => {
                    const kind = e.target.value as RegistrationKind;
                    update(index, { kind, issuing_authority: REGISTRATIONS[kind].authority });
                  }}
                  className={`${field} mt-1`}
                >
                  {(wrongKind ? [row.kind, ...allowed] : allowed).map((kind) => (
                    <option key={kind} value={kind}>
                      {t(REGISTRATIONS[kind].label)}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-5 text-destructive"
                onClick={() => remove(index)}
                aria-label={`${t("Remove")}: ${t(info.label)}`}
              >
                <Trash2 />
                {t("Remove")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t(info.help)}</p>
            {wrongKind && (
              <p role="alert" className="text-xs text-destructive">
                {t("This registration does not apply to this type of farm. Change or remove it.")}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">
                {t("Registration number")}
                <input
                  maxLength={60}
                  value={row.number}
                  onChange={(e) => update(index, { number: e.target.value })}
                  className={`${field} mt-1`}
                  aria-describedby={`${id}-${index}-note`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Issued by")}
                <input
                  maxLength={150}
                  value={row.issuing_authority}
                  onChange={(e) => update(index, { issuing_authority: e.target.value })}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Issue date")} <span className="font-normal text-muted-foreground">({t("Optional")})</span>
                <input
                  type="date"
                  value={row.issued_on}
                  onChange={(e) => update(index, { issued_on: e.target.value })}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Expiry date")} <span className="font-normal text-muted-foreground">({t("Optional")})</span>
                <input
                  type="date"
                  value={row.expires_on}
                  min={row.issued_on || undefined}
                  onChange={(e) => update(index, { expires_on: e.target.value })}
                  className={`${field} mt-1`}
                />
              </label>
            </div>
            {expired && (
              <p className="flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                {t("This registration has expired. Add the renewed one if you have it.")}
              </p>
            )}
            <p id={`${id}-${index}-note`} className="sr-only">
              {t("Leave the number empty to skip this registration.")}
            </p>
          </fieldset>
        );
      })}
      {rows.length < 10 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChange([...rows, emptyRegistration(unused)])}
        >
          <Plus />
          {t("Add a registration")}
        </Button>
      )}
    </div>
  );
}
