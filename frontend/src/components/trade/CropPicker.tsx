import { useId, useState } from "react";
import { Search } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { useApiResource } from "../../hooks/use-api-resource";
import { fieldClass } from "../../lib/buyer";
import { categoriesIn, filterCrops, findCrop, loadCrops, unitNote, UNIT_LABELS } from "../../lib/crops";
import { categoryLabel, cropName } from "../../lib/marketplace-query";
import type { CropCategory, CropSummary } from "../../lib/marketplace-types";
import { cn } from "../../lib/utils";
import { ActionError } from "./TradeBits";

/**
 * Choose a crop from the database catalogue (GET /api/crops). The value is the real
 * crop_id; names show in the current language with the other language beside them, and
 * search matches either. For the farmer's listing form:
 *
 *   <CropPicker value={form.cropId} onChange={(crop) => set("cropId", crop.crop_id)} />
 *
 * `crops` skips loading (tests, or a page that already has the catalogue).
 */
export function CropPicker({
  value,
  onChange,
  crops: given,
  invalid = false,
  name = "crop_id",
}: {
  value: number | null;
  onChange: (crop: CropSummary) => void;
  crops?: CropSummary[];
  invalid?: boolean;
  name?: string;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CropCategory | null>(null);
  const resource = useApiResource(given ? null : "crop-catalogue", () => loadCrops());
  const crops = given ?? (resource.state.status === "success" ? resource.state.data : null);

  if (!crops) {
    if (resource.state.status === "error") {
      return (
        <div className="space-y-2">
          <ActionError message={t("Could not load crops")} />
          <Button type="button" variant="outline" size="sm" onClick={resource.reload}>
            {t("Try again")}
          </Button>
        </div>
      );
    }
    return (
      <div role="status" aria-label={t("Loading crops…")} className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const selected = findCrop(crops, value);
  const shown = filterCrops(crops, query, category);
  const other = (crop: CropSummary) => (language === "bn" ? crop.name_en : crop.name_bn);
  const note = unitNote(selected?.default_unit);

  return (
    <fieldset className="space-y-3" aria-invalid={invalid || undefined}>
      <legend className="text-sm font-medium">{t("Crop")}</legend>

      {selected && (
        <p className="rounded-md bg-secondary/60 p-2 text-sm" aria-live="polite">
          <span className="text-muted-foreground">{t("Selected crop")}:</span>{" "}
          <strong>{cropName(selected, language)}</strong> ({other(selected)})
          {note && <span className="mt-1 block text-xs text-muted-foreground">{t(note)}</span>}
        </p>
      )}

      <label htmlFor={`${id}-search`} className="sr-only">
        {t("Search crops")}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id={`${id}-search`}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search in English or Bangla")}
          className={cn(fieldClass, "pl-9")}
          autoComplete="off"
        />
      </div>

      <div role="group" aria-label={t("Crop category")} className="flex flex-wrap gap-2">
        {[{ value: null, label: "All crops" }, ...categoriesIn(crops)].map((option) => {
          const active = option.value === category;
          return (
            <button
              key={option.value ?? "all"}
              type="button"
              aria-pressed={active}
              onClick={() => setCategory(option.value)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60",
              )}
            >
              {t(option.label)}
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t("No crops match your search.")}
        </p>
      ) : (
        <ul className={cn("max-h-72 divide-y overflow-y-auto rounded-md border", invalid && "border-destructive")}>
          {shown.map((crop) => {
            const checked = crop.crop_id === value;
            return (
              <li key={crop.crop_id}>
                <label
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-muted/60",
                    checked && "bg-primary/10",
                  )}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name={name}
                      value={crop.crop_id}
                      checked={checked}
                      onChange={() => onChange(crop)}
                      className="accent-primary"
                    />
                    <span>
                      <span className="font-medium">{cropName(crop, language)}</span>
                      <span className="ml-2 text-muted-foreground">{other(crop)}</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t(categoryLabel(crop.category))}
                    {crop.default_unit && crop.default_unit !== "kg" && ` · ${t(UNIT_LABELS[crop.default_unit])}`}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
