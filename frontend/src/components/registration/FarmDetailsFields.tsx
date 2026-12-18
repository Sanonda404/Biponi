import { useId } from "react";
import { useLanguage } from "../language-context";
import { field } from "../market-ui";
import { cn } from "../../lib/utils";
import { FARM_TYPES, type FarmDraft, type FarmType } from "../../lib/seller-verification";

/**
 * The registered farm's own details: name, type, address and the representative's role.
 * Used by sign-up (step 2) and by "My verification" (edit / change to a registered farm).
 */
export function FarmDetailsFields({
  value,
  onChange,
  disabled = false,
}: {
  value: FarmDraft;
  onChange: (next: FarmDraft) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  const set = <K extends keyof FarmDraft>(key: K, next: FarmDraft[K]) => onChange({ ...value, [key]: next });

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-xs font-medium sm:col-span-2">
        {t("Farm name")} <span className="text-destructive">*</span>
        <input
          required
          maxLength={150}
          disabled={disabled}
          value={value.farm_name}
          onChange={(e) => set("farm_name", e.target.value)}
          placeholder={t("As written on your registration or signboard")}
          className={`${field} mt-1`}
        />
      </label>

      <fieldset className="sm:col-span-2" disabled={disabled}>
        <legend className="mb-2 text-xs font-medium">
          {t("Type of farm")} <span className="text-destructive">*</span>
        </legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {FARM_TYPES.map((type) => {
            const active = value.farm_type === type.value;
            return (
              <label
                key={type.value}
                className={cn(
                  "flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
                  active ? "border-primary bg-secondary/60" : "hover:bg-muted",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-farm-type`}
                  value={type.value}
                  checked={active}
                  onChange={() => set("farm_type", type.value as FarmType)}
                  className="sr-only"
                />
                <span className="font-semibold">{t(type.label)}</span>
                <span className="text-xs text-muted-foreground">{t(type.hint)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {value.farm_type === "other" && (
        <label className="block text-xs font-medium sm:col-span-2">
          {t("Describe the type of farm")} <span className="text-destructive">*</span>
          <input
            maxLength={80}
            disabled={disabled}
            value={value.farm_type_other}
            onChange={(e) => set("farm_type_other", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
      )}

      <label className="block text-xs font-medium sm:col-span-2">
        {t("Farm address")} <span className="text-destructive">*</span>
        <textarea
          rows={2}
          maxLength={500}
          disabled={disabled}
          value={value.farm_address}
          onChange={(e) => set("farm_address", e.target.value)}
          placeholder={t("Village, road or landmark where the farm is")}
          className={`${field} mt-1`}
        />
      </label>

      <label className="block text-xs font-medium">
        {t("Your role at the farm")} <span className="font-normal text-muted-foreground">({t("Optional")})</span>
        <input
          maxLength={80}
          disabled={disabled}
          value={value.representative_title}
          onChange={(e) => set("representative_title", e.target.value)}
          placeholder={t("e.g. owner, manager")}
          className={`${field} mt-1`}
        />
      </label>
    </div>
  );
}
