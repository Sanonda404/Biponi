import { useId } from "react";
import { Lock } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import type { CropUnit, SellingUnit } from "../../lib/marketplace-types";
import { SELLING_UNITS, unitName } from "../../lib/units";

const HINTS: Record<SellingUnit, string> = {
  kg: "Quantity and price per kilogram.",
  piece: "Quantity in whole pieces, price per piece.",
  maund: "Quantity and price per maund."
};

/**
 * Choose how a listing is sold: by the kg or by the piece. Native radio inputs, so it works
 * with keyboard, screen readers and plain form posts (name="selling_unit").
 *
 * The unit cannot change after the listing is created: pass `locked` on edit screens.
 * Crops usually sold by the maund are listed in kg (a note says so).
 */
export function SellingUnitSelector({
  value,
  onChange,
  cropUnit,
  locked = false,
  name = "selling_unit",
}: {
  value: SellingUnit;
  onChange?: (unit: SellingUnit) => void;
  /** The selected crop's usual unit, for the hint. */
  cropUnit?: CropUnit | null;
  locked?: boolean;
  name?: string;
}) {
  const { t } = useLanguage();
  const id = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-note`}>
      <legend className="text-sm font-medium">{t("Selling unit")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {SELLING_UNITS.map((unit) => {
          const checked = value === unit;
          return (
            <label
              key={unit}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-md border bg-card p-3 text-sm transition-colors",
                checked ? "border-primary ring-1 ring-primary/30" : "hover:bg-secondary/40",
                locked && "cursor-not-allowed opacity-70",
              )}
            >
              <input
                type="radio"
                name={name}
                value={unit}
                checked={checked}
                disabled={locked}
                onChange={() => onChange?.(unit)}
                className="mt-1 accent-primary"
              />
              <span>
                <span className="block font-semibold">{t(unitName(unit))}</span>
                <span className="block text-xs text-muted-foreground">{t(HINTS[unit])}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p id={`${id}-note`} className="flex items-start gap-1.5 text-xs text-muted-foreground">
        {locked ? (
          <>
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            {t("The selling unit cannot be changed after the listing is created.")}
          </>
        ) : cropUnit === "maund" ? (
          t("Crops usually sold by the maund are listed in kg.")
        ) : cropUnit === "piece" && value !== "piece" ? (
          t("This product is usually sold by the piece.")
        ) : (
          t("Buyers make offers in this unit. It cannot be changed later.")
        )}
      </p>
    </fieldset>
  );
}
