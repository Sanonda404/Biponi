import { useEffect, useId, useRef, useState } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { fieldClass as field } from "../../lib/buyer";
import type { CropCategory } from "../../lib/marketplace-types";
import {
  useCropRecommendations,
  type Crop,
  type ListCropsFn,
} from "../../hooks/useCropRecommendations";

export function CropSearchAutocomplete({
  listCrops,
  value,
  category = null,
  onChangeText,
  onSelectCrop,
  onSubmitSearch,
  placeholder = "Search crops, e.g. potato / আলু",
}: {
  listCrops: ListCropsFn;
  value: string;
  category?: CropCategory | null;
  onChangeText: (next: string) => void;
  onSelectCrop?: (crop: Crop) => void;
  onSubmitSearch?: (query: string) => void;
  placeholder?: string;
}) {
  const { t, language } = useLanguage();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const { recommendations, loading } = useCropRecommendations({
    listCrops,
    query: value,
    category,
    limit: 8,
  });

  useEffect(() => {
    setActiveIndex(-1);
  }, [value, recommendations.length]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  function pickCrop(crop: Crop) {
    const label = (language === "bn" ? crop.name_bn : crop.name_en) || crop.name_en;
    onChangeText(label);
    onSelectCrop?.(crop);
    onSubmitSearch?.(crop.name_en);
    setOpen(false);
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" aria-hidden />
        <input
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChangeText(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              setOpen(true);
              return;
            }
            if (!open) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % Math.max(recommendations.length, 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((prev) =>
                prev <= 0 ? Math.max(recommendations.length - 1, 0) : prev - 1,
              );
            } else if (e.key === "Enter" && activeIndex >= 0 && recommendations[activeIndex]) {
              e.preventDefault();
              pickCrop(recommendations[activeIndex].crop);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={t(placeholder)}
          className={`${field} pl-9 pr-9`}
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChangeText("");
              onSubmitSearch?.("");
            }}
            aria-label={t("Clear search")}
            className="absolute right-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {loading && recommendations.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">{t("Loading crops...")}</li>
          ) : recommendations.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">{t("No matching crops")}</li>
          ) : (
            recommendations.map(({ crop, isInSeason }, idx) => {
              const primary = language === "bn" ? crop.name_bn : crop.name_en;
              const secondary = language === "bn" ? crop.name_en : crop.name_bn;
              const isSelected = idx === activeIndex;

              return (
                <li
                  key={crop.crop_id}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickCrop(crop);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition-colors ${
                    isSelected ? "bg-accent text-accent-foreground" : "hover:bg-secondary/60"
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block truncate font-medium">{primary}</span>
                    {secondary && secondary !== primary && (
                      <span className="block truncate text-xs text-muted-foreground">{secondary}</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isInSeason && (
                      <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                        <Sparkles className="size-3" />
                        {t("In season")}
                      </span>
                    )}
                    {crop.default_unit && (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {crop.default_unit}
                      </span>
                    )}
                  </div>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}