import { memo, useState } from "react";
import { LocateFixed} from "lucide-react";
import { useLanguage } from "../language-context";
import { fieldClass as field } from "../../lib/buyer";
import { Button } from "../ui/button";
import type { Resource } from "../../hooks/use-api-resource";
import type { CropCategory } from "../../types/farmer";
import { CropSearchAutocomplete } from "./CropSearchAutomate";
import type { ListCropsFn } from "../../hooks/useCropRecommendations";
import {
  CATEGORIES,
  MAX_SEARCH_LENGTH,
  SORTS,
  placeName,
  type MarketQuery,
  type NearScope,
} from "../../lib/marketplace-query";
import type { ListingSort, LocationOptions, Place } from "../../lib/marketplace-types";
import { CategoryIcon } from "./ListingPhoto";
import { GROUP_HINTS, GROUP_LABELS, PRODUCT_GROUPS } from "../../lib/product-groups";
import { GROUP_ICONS } from "../listing/group-icons";

type Change = (patch: Partial<MarketQuery>) => void;

export const SearchForm = memo(function SearchForm({
  value,
  category = null,
  listCrops,
  onSearch,
}: {
  value: string;
  category?: CropCategory | null;
  listCrops: ListCropsFn;
  onSearch: (q: string) => void;
}) {
  const { t } = useLanguage();
  const [text, setText] = useState(value);

  return (
    <form
      role="search"
      className="flex w-full gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text.slice(0, MAX_SEARCH_LENGTH));
      }}
    >
      <div className="min-w-0 flex-1">
        <CropSearchAutocomplete
          listCrops={listCrops}
          value={text}
          category={category}
          onChangeText={(next) => setText(next.slice(0, MAX_SEARCH_LENGTH))}
          onSubmitSearch={(q) => onSearch(q.slice(0, MAX_SEARCH_LENGTH))}
          placeholder="Search products, e.g. potato or rui"
        />
      </div>
      <Button type="submit">{t("Search")}</Button>
    </form>
  );
});

const chipRow =
  "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>button]:shrink-0";

/**
 * What to browse: every product, or crops, fish, meat or eggs. Crops can be narrowed further
 * to vegetables, fruits, grains, pulses or spices; the other groups have no sub-categories.
 */
export const CategoryChips = memo(function CategoryChips({
  group = null,
  value,
  onChange,
}: {
  group?: MarketQuery["group"];
  value: MarketQuery["category"];
  onChange: Change;
}) {
  const { t } = useLanguage();
  const showCropCategories = group === "crops" || value !== null;
  return (
    <div className="space-y-2">
      <div className={chipRow} role="group" aria-label={t("Product categories")}>
        <Button
          size="sm"
          variant={group === null && value === null ? "default" : "outline"}
          aria-pressed={group === null && value === null}
          onClick={() => onChange({ group: null, category: null })}
        >
          {t("All products")}
        </Button>
        {PRODUCT_GROUPS.map((g) => {
          const Icon = GROUP_ICONS[g];
          const on = group === g;
          return (
            <Button
              key={g}
              size="sm"
              variant={on ? "default" : "outline"}
              aria-pressed={on}
              title={t(GROUP_HINTS[g])}
              onClick={() => onChange({ group: g, category: null })}
            >
              <Icon className="size-4" aria-hidden />
              {t(GROUP_LABELS[g])}
            </Button>
          );
        })}
      </div>
      {showCropCategories && (
        <div className={chipRow} role="group" aria-label={t("Crop categories")}>
          <Button
            size="sm"
            variant={value === null ? "secondary" : "ghost"}
            aria-pressed={value === null}
            onClick={() => onChange({ group: "crops", category: null })}
          >
            {t("All crops")}
          </Button>
          {CATEGORIES.map((c) => (
            <Button
              key={c.value}
              size="sm"
              variant={value === c.value ? "secondary" : "ghost"}
              aria-pressed={value === c.value}
              onClick={() => onChange({ group: "crops", category: c.value })}
            >
              <CategoryIcon category={c.value} />
              {t(c.label)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
});

function PlaceSelect({
  label,
  allLabel,
  value,
  places,
  disabled,
  onSelect,
}: {
  label: string;
  allLabel: string;
  value: number | null;
  places: Place[];
  disabled: boolean;
  onSelect: (id: number | null) => void;
}) {
  const { t, language } = useLanguage();
  return (
    <label className="block min-w-0 text-xs font-medium text-muted-foreground">
      {t(label)}
      <select
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onSelect(e.target.value ? Number(e.target.value) : null)}
        className={`${field} mt-1 text-foreground disabled:opacity-60`}
      >
        <option value="">{t(allLabel)}</option>
        {places.map((p) => (
          <option key={p.id} value={p.id}>
            {placeName(p, language)}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface BuyerHomeIds {
  districtId: number | null;
  upazilaId: number | null;
  divisionName: string | null;
  districtName: string | null;
  upazilaName: string | null;
}

export function LocationFilters({
  query,
  locations,
  buyerHome,
  onChange,
}: {
  query: MarketQuery;
  locations: Resource<LocationOptions>;
  buyerHome: BuyerHomeIds;
  onChange: Change;
}) {
  const { t } = useLanguage();
  const data = locations.status === "success" ? locations.data : null;
  const noGeography = data !== null && data.districts.length === 0;

  const hasDistrict = buyerHome.districtId !== null;
  const hasUpazila = buyerHome.upazilaId !== null;
  const hasDivision = Boolean(buyerHome.divisionName);

  function toggleNear(scope: NearScope) {
    if (query.nearScope === scope) {
      onChange({ nearScope: null, districtId: null, upazilaId: null, unionId: null, divisionId: null });
      return;
    }
    if (scope === "district" && buyerHome.districtId) {
      onChange({
        nearScope: "district",
        districtId: buyerHome.districtId,
        upazilaId: null,
        unionId: null,
        divisionId: null,
      });
    } else if (scope === "upazila" && buyerHome.upazilaId) {
      onChange({
        nearScope: "upazila",
        districtId: buyerHome.districtId,
        upazilaId: buyerHome.upazilaId,
        unionId: null,
        divisionId: null,
      });
    } else if (scope === "division") {
      onChange({
        nearScope: "division",
        districtId: null,
        upazilaId: null,
        unionId: null,
      });
    }
  }

  return (
    <div className="space-y-3">
      {(hasDistrict || hasDivision || hasUpazila) && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Near me")}>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <LocateFixed className="size-3.5 text-primary" />
            {t("Near me")}:
          </span>
          {hasDistrict && (
            <Button
              type="button"
              size="sm"
              variant={query.nearScope === "district" ? "default" : "outline"}
              aria-pressed={query.nearScope === "district"}
              onClick={() => toggleNear("district")}
            >
              {t("Same district")}
              {buyerHome.districtName ? ` (${buyerHome.districtName})` : ""}
            </Button>
          )}
          {hasDivision && (
            <Button
              type="button"
              size="sm"
              variant={query.nearScope === "division" ? "default" : "outline"}
              aria-pressed={query.nearScope === "division"}
              onClick={() => toggleNear("division")}
            >
              {t("Same division")}
              {buyerHome.divisionName ? ` (${buyerHome.divisionName})` : ""}
            </Button>
          )}
          {hasUpazila && (
            <Button
              type="button"
              size="sm"
              variant={query.nearScope === "upazila" ? "default" : "outline"}
              aria-pressed={query.nearScope === "upazila"}
              onClick={() => toggleNear("upazila")}
            >
              {t("Same upazila")}
              {buyerHome.upazilaName ? ` (${buyerHome.upazilaName})` : ""}
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <PlaceSelect
          label="District"
          allLabel="All districts"
          value={query.districtId}
          places={data?.districts ?? []}
          disabled={!data || noGeography}
          onSelect={(districtId) => onChange({ districtId, nearScope: null })}
        />
        <PlaceSelect
          label="Upazila"
          allLabel="All upazilas"
          value={query.upazilaId}
          places={data?.upazilas ?? []}
          disabled={!data || !query.districtId}
          onSelect={(upazilaId) => onChange({ upazilaId, nearScope: null })}
        />
        <PlaceSelect
          label="Union"
          allLabel="All unions"
          value={query.unionId}
          places={data?.unions ?? []}
          disabled={!data || !query.upazilaId}
          onSelect={(unionId) => onChange({ unionId, nearScope: null })}
        />
      </div>

      {locations.status === "error" && (
        <p className="text-xs text-muted-foreground">{t("Location filters are unavailable right now.")}</p>
      )}
      {noGeography && (
        <p className="text-xs text-muted-foreground">
          {t("Location filters will appear once district and union data has been added.")}
        </p>
      )}
    </div>
  );
}

export const SortSelect = memo(function SortSelect({
  value,
  onChange,
}: {
  value: ListingSort;
  onChange: Change;
}) {
  const { t } = useLanguage();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0 text-muted-foreground">{t("Sort by")}</span>
      <select
        value={value}
        onChange={(e) => onChange({ sort: e.target.value as ListingSort })}
        className={`${field} w-auto`}
      >
        {SORTS.map((s) => (
          <option key={s.value} value={s.value}>
            {t(s.label)}
          </option>
        ))}
      </select>
    </label>
  );
});