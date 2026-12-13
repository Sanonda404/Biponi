import { RotateCcw, Search } from "lucide-react";
import { useLanguage } from "../../../components/language-context";
import { Button } from "../../../components/ui/button";
import { field } from "../../../components/market-ui";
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

  const hasActiveFilters =
    statusFilter !== "all" ||
    cropFilter !== "" ||
    unionFilter.trim() !== "" ||
    searchQuery.trim() !== "";

  return (
    <section
      aria-label={t("Filter listings")}
      className="space-y-4 rounded-xl border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {LISTING_STATUSES.map((status) => (
            <Button
              key={status}
              type="button"
              size="sm"
              variant={statusFilter === status ? "default" : "outline"}
              onClick={() => onStatusChange(status)}
              className="capitalize"
            >
              {status === "all" ? t("All") : t(status)}
            </Button>
          ))}
        </div>

        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onResetFilters}
          >
            <RotateCcw className="size-3.5" />
            {t("Reset filters")}
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="relative block text-xs font-medium lg:col-span-2">
          {t("Search by crop, ID, or collection point")}
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t("Search crop name or listing ID...")}
              className={`${field} pl-9`}
            />
          </div>
        </label>

        <label className="block text-xs font-medium">
          {t("Crop")}
          <select
            value={cropFilter}
            onChange={(e) => onCropChange(e.target.value)}
            className={`${field} mt-1`}
          >
            <option value="">{t("All crops")}</option>
            {crops.map((crop) => (
              <option key={crop.crop_id} value={String(crop.crop_id)}>
                {language === "bn"
                  ? `${crop.name_bn} (${crop.name_en})`
                  : `${crop.name_en} (${crop.name_bn})`}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-medium">
          {t("Union ID")}
          <input
            type="number"
            min={1}
            step={1}
            value={unionFilter}
            onChange={(e) => onUnionChange(e.target.value)}
            placeholder={t("e.g. 101")}
            className={`${field} mt-1`}
          />
        </label>
      </div>
    </section>
  );
}