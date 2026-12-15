import { useState } from "react";
import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { useLanguage } from "../../../components/language-context";
import { Button } from "../../../components/ui/button";
import { field } from "../../../components/market-ui";
import { BottomSheet } from "../../kit/BottomSheet";
import { cn } from "../../../lib/utils";
import {
  type Crop,
  type ListingStatus,
  LISTING_STATUSES,
} from "../../../types/farmer";

interface ListingsFilterBarProps {
  statusFilter: "all" | ListingStatus;
  onStatusChange: (status: "all" | ListingStatus) => void;
  cropFilter: string;
  onCropChange: (cropId: string) => void;
  unionFilter: string;
  onUnionChange: (unionId: string) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  crops: Crop[];
  onResetFilters: () => void;
}

/**
 * Listing filters. Desktop: one card with everything inline. Phones: search and a swipeable
 * status row stay in view; crop and union open in a bottom sheet so the list keeps the screen.
 */
export function ListingsFilterBar({
  statusFilter,
  onStatusChange,
  cropFilter,
  onCropChange,
  unionFilter,
  onUnionChange,
  searchQuery,
  onSearchChange,
  crops,
  onResetFilters,
}: ListingsFilterBarProps) {
  const { t, language } = useLanguage();
  const [sheetOpen, setSheetOpen] = useState(false);

  const hasActiveFilters =
    statusFilter !== "all" ||
    cropFilter !== "" ||
    unionFilter.trim() !== "" ||
    searchQuery.trim() !== "";
  const extraFilters = (cropFilter !== "" ? 1 : 0) + (unionFilter.trim() !== "" ? 1 : 0);

  const cropSelect = (
    <label className="block text-xs font-medium">
      {t("Crop")}
      <select value={cropFilter} onChange={(e) => onCropChange(e.target.value)} className={`${field} mt-1`}>
        <option value="">{t("All crops")}</option>
        {crops.map((crop) => (
          <option key={crop.crop_id} value={String(crop.crop_id)}>
            {language === "bn" ? `${crop.name_bn} (${crop.name_en})` : `${crop.name_en} (${crop.name_bn})`}
          </option>
        ))}
      </select>
    </label>
  );

  const unionInput = (
    <label className="block text-xs font-medium">
      {t("Union ID")}
      <input
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        value={unionFilter}
        onChange={(e) => onUnionChange(e.target.value)}
        placeholder={t("e.g. 101")}
        className={`${field} mt-1`}
      />
    </label>
  );

  return (
    <section aria-label={t("Filter listings")} className="space-y-3 lg:rounded-xl lg:border lg:bg-card lg:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0" role="group" aria-label={t("Status")}>
          {LISTING_STATUSES.map((status) => {
            const on = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={on}
                onClick={() => onStatusChange(status)}
                className={cn(
                  "shrink-0 rounded-full border px-3.5 text-sm font-medium capitalize transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97]",
                  "h-9 pointer-coarse:h-10",
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                {status === "all" ? t("All") : t(status)}
              </button>
            );
          })}
        </div>

        {hasActiveFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={onResetFilters} className="hidden shrink-0 lg:inline-flex">
            <RotateCcw className="size-3.5" />
            {t("Reset filters")}
          </Button>
        )}
      </div>

      <div className="flex gap-2 lg:grid lg:grid-cols-4 lg:gap-3">
        <label className="relative block min-w-0 flex-1 text-xs font-medium lg:col-span-2">
          <span className="sr-only lg:not-sr-only">{t("Search by crop, ID, or collection point")}</span>
          <div className="relative lg:mt-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t("Search crop name or listing ID...")}
              className={`${field} pl-9`}
            />
          </div>
        </label>

        <div className="hidden lg:block">{cropSelect}</div>
        <div className="hidden lg:block">{unionInput}</div>

        <Button
          type="button"
          variant="outline"
          onClick={() => setSheetOpen(true)}
          className="relative shrink-0 lg:hidden"
          aria-label={extraFilters > 0 ? `${t("Filters")} (${extraFilters})` : t("Filters")}
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("Filters")}</span>
          {extraFilters > 0 && (
            <span aria-hidden className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-clay text-[11px] font-semibold text-clay-foreground">
              {extraFilters}
            </span>
          )}
        </Button>
      </div>

      <BottomSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title={t("Filter listings")}
        footer={
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => {
                onResetFilters();
                setSheetOpen(false);
              }}
            >
              <RotateCcw className="size-4" />
              {t("Reset filters")}
            </Button>
            <Button type="button" className="flex-1" onClick={() => setSheetOpen(false)}>
              {t("Show listings")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {cropSelect}
          {unionInput}
        </div>
      </BottomSheet>
    </section>
  );
}
