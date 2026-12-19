import { Info, RotateCcw, Search } from "lucide-react";
import { useLanguage } from "../../../components/language-context";
import { Button } from "../../../components/ui/button";
import { HScroller } from "../../kit/HScroller";
import {
  extractCropCategories,
  formatCropCategory,
  getFriendlyListingStatus,
} from "../../../lib/farmer-listings";
import { cn } from "../../../lib/utils";
import {
  type Crop,
  type ListingStatus,
  LISTING_STATUSES,
} from "../../../types/farmer";

interface ListingsFilterBarProps {
  statusFilter: "all" | ListingStatus;
  onStatusChange: (status: "all" | ListingStatus) => void;
  categoryFilter: string;
  onCategoryChange: (category: string) => void;
  cropFilter: string;
  onCropChange: (cropId: string) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  crops: Crop[];
  onResetFilters: () => void;
  /** How many of the loaded posts have each status ("all" = every loaded post). */
  statusCounts?: Partial<Record<"all" | ListingStatus, number>>;
}

export function ListingsFilterBar({
  statusFilter,
  onStatusChange,
  categoryFilter,
  onCategoryChange,
  cropFilter,
  onCropChange,
  searchQuery,
  onSearchChange,
  crops,
  onResetFilters,
  statusCounts,
}: ListingsFilterBarProps) {
  const { t, language } = useLanguage();

  const categories = extractCropCategories(crops);
  const selectedStatusInfo =
    statusFilter !== "all" ? getFriendlyListingStatus(statusFilter) : null;

  const selectedCrop = cropFilter
    ? crops.find((c) => String(c.crop_id) === cropFilter)
    : undefined;
  const selectedCropLabel = selectedCrop
    ? language === "bn"
      ? selectedCrop.name_bn
      : selectedCrop.name_en
    : "";

  const selectedCategoryLabel = categoryFilter
    ? formatCropCategory(categoryFilter, language)
    : "";

  const hasActiveFilters =
    statusFilter !== "all" ||
    categoryFilter !== "" ||
    cropFilter !== "" ||
    searchQuery.trim() !== "";

  const filterNotes: string[] = [];
  if (selectedStatusInfo) {
    filterNotes.push(
      `${t("Status")} (${t(selectedStatusInfo.label)}): ${t(selectedStatusInfo.explanation)}`,
    );
  }
  if (selectedCategoryLabel) {
    filterNotes.push(
      `${t("Category")} (${selectedCategoryLabel}): ${t("Showing only crop posts in this category.")}`,
    );
  }
  if (selectedCropLabel) {
    filterNotes.push(
      `${t("Crop")} (${selectedCropLabel}): ${t("Showing only posts for this crop.")}`,
    );
  }
  if (searchQuery.trim() !== "") {
    filterNotes.push(
      `${t("Search")} ("${searchQuery.trim()}"): ${t("Showing posts that match what you typed.")}`,
    );
  }

  return (
    <section
      aria-label={t("Filter your crop posts")}
      className="space-y-4 rounded-2xl border bg-card p-4 shadow-xs sm:p-5"
    >
      {/* 1. Status */}
      <div className="space-y-2">
        <p className="text-sm font-semibold text-foreground">
          {t("1. Filter by post status")}
        </p>
        {/* One row at every width: compact chips that scroll sideways when they do not fit. */}
        <HScroller label={t("Post status")} trackClassName="gap-2">
          {LISTING_STATUSES.map((status) => {
            const active = statusFilter === status;
            const label =
              status === "all"
                ? t("All posts")
                : t(getFriendlyListingStatus(status).label);
            const count = statusCounts?.[status];

            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => onStatusChange(status)}
                className={cn(
                  "inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-xs"
                    : "border-border bg-background text-foreground hover:border-primary/50 hover:bg-muted/60",
                )}
              >
                {label}
                {count !== undefined && (
                  <span
                    className={cn(
                      "inline-flex min-w-6 justify-center rounded-full px-1.5 text-xs font-bold tabular",
                      active ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {t(String(count))}
                  </span>
                )}
              </button>
            );
          })}
        </HScroller>
      </div>

      {/* 2. Category, Crop, Search */}
      <div className="grid gap-3 border-t pt-4 sm:grid-cols-3">
        {categories.length > 0 && (
          <label className="block space-y-1.5 text-sm font-semibold text-foreground">
            <span>{t("2. Choose a category")}</span>
            <select
              value={categoryFilter}
              onChange={(e) => onCategoryChange(e.target.value)}
              className="h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base font-normal text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
            >
              <option value="">{t("All categories")}</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {formatCropCategory(cat, language)}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block space-y-1.5 text-sm font-semibold text-foreground">
          <span>
            {categories.length > 0
              ? t("3. Choose a crop")
              : t("2. Choose a crop")}
          </span>
          <select
            value={cropFilter}
            onChange={(e) => onCropChange(e.target.value)}
            className="h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base font-normal text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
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

        <label className="block space-y-1.5 text-sm font-semibold text-foreground">
          <span>
            {categories.length > 0
              ? t("4. Search by word")
              : t("3. Search by word")}
          </span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t("Type crop name, village, or note...")}
              className="h-12 w-full rounded-xl border border-input bg-background pl-11 pr-3.5 text-base font-normal text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
        </label>
      </div>

      {/* Clear explanation of what the selected filter(s) do */}
      {filterNotes.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3.5 text-sm text-foreground"
        >
          <Info className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          <div className="space-y-1">
            <p className="font-bold">{t("What this filter does:")}</p>
            {filterNotes.map((note, idx) => (
              <p key={idx} className="leading-relaxed text-foreground/90">
                {note}
              </p>
            ))}
          </div>
        </div>
      )}

      {hasActiveFilters && (
        <div className="flex justify-end border-t pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={onResetFilters}
            className="min-h-11 gap-2 rounded-xl px-4 text-sm font-semibold"
          >
            <RotateCcw className="size-4" aria-hidden />
            {t("Show all posts")}
          </Button>
        </div>
      )}
    </section>
  );
}