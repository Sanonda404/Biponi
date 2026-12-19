import { useId, useState } from "react";
import { Check, Search, Wheat } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { categoriesIn, filterCrops } from "../../lib/crops";
import { categoryLabel, cropName } from "../../lib/marketplace-query";
import type { CropCategory, CropSummary } from "../../lib/marketplace-types";
import { cn } from "../../lib/utils";
import { PRODUCT_GROUPS, productGroupOf, type ProductGroup } from "../../lib/product-groups";

/**
 * Choose one crop from the database catalogue (GET /api/crops) or "All crops". Search
 * matches English or Bangla (Unicode-normalised); chips filter by category.
 */
export function CropSelector({
  crops,
  value,
  onChange,
  error,
  onRetry,
}: {
  crops: CropSummary[] | null;
  value: number | null;
  onChange: (cropId: number | null) => void;
  error?: string | null;
  onRetry?: () => void;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CropCategory | null>(null);
  const [group, setGroup] = useState<ProductGroup | null>(null);

  if (error) {
    return (
      <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
        <p>{t("Could not load crops")}</p>
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("Try again")}
          </Button>
        )}
      </div>
    );
  }
  if (!crops) {
    return (
      <div role="status" aria-label={t("Loading crops…")} className="space-y-2">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const inGroup = group ? crops.filter((crop) => productGroupOf(crop) === group) : crops;
  const shown = filterCrops(inGroup, query, group === null || group === "crops" ? category : null);
  const other = (crop: CropSummary) => (language === "bn" ? crop.name_en : crop.name_bn);
  const option = (selected: boolean) =>
    cn(
      "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/70 focus-visible:bg-muted focus-visible:outline-none",
      selected && "bg-primary/10 font-medium",
    );

  return (
    <div className="space-y-2.5">
      <label htmlFor={`${id}-q`} className="sr-only">
        {t("Search crops")}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id={`${id}-q`}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search in English or Bangla")}
          autoComplete="off"
          className="h-9 w-full rounded-md border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      {/* Product type first (All / Crops / Fish / Meat / Eggs), then crop categories for crops. */}
      <div role="group" aria-label={t("Product type")} className="flex flex-wrap gap-1.5">
        {[{ value: null as ProductGroup | null, label: "All Products" }, ...PRODUCT_GROUPS].map((g) => (
          <button
            key={g.value ?? "all"}
            type="button"
            aria-pressed={g.value === group}
            onClick={() => {
              setGroup(g.value);
              setCategory(null);
              if (g.value !== null) onChange(null);
            }}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-semibold transition-colors",
              g.value === group ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60",
            )}
          >
            {t(g.label)}
          </button>
        ))}
      </div>
      {(group === null || group === "crops") && (
      <div role="group" aria-label={t("Crop category")} className="flex flex-wrap gap-1.5">
        {[{ value: null, label: "All categories" }, ...categoriesIn(inGroup)].map((c) => (
          <button
            key={c.value ?? "all"}
            type="button"
            aria-pressed={c.value === category}
            onClick={() => setCategory(c.value)}
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
              c.value === category ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60",
            )}
          >
            {t(c.label)}
          </button>
        ))}
      </div>
      )}
      {group !== null && group !== "crops" && inGroup.length === 0 && (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          {t("No products of this type are in the catalogue yet. An administrator adds catalogue items.")}
        </p>
      )}
      <ul role="listbox" aria-label={t("Crop")} className="max-h-64 divide-y overflow-y-auto rounded-md border bg-card">
        {!query && category === null && group === null && (
          <li role="option" aria-selected={value === null}>
            <button type="button" className={option(value === null)} onClick={() => onChange(null)}>
              <span className="flex items-center gap-2">
                <Wheat className="size-4 text-primary" />
                {t("All Products")}
              </span>
              {value === null && <Check className="size-4 text-primary" />}
            </button>
          </li>
        )}
        {shown.map((crop) => (
          <li key={crop.crop_id} role="option" aria-selected={crop.crop_id === value}>
            <button type="button" className={option(crop.crop_id === value)} onClick={() => onChange(crop.crop_id)}>
              <span className="min-w-0">
                <span className="block truncate">{cropName(crop, language)}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {other(crop)} · {t(categoryLabel(crop.category))}
                </span>
              </span>
              {crop.crop_id === value && <Check className="size-4 shrink-0 text-primary" />}
            </button>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="p-4 text-center text-sm text-muted-foreground">{t("No crops match your search.")}</li>
        )}
      </ul>
    </div>
  );
}
