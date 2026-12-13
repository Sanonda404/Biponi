import { useState } from "react";
import { LocateFixed, Search, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { fieldClass as field } from "../../lib/buyer";
import { Button } from "../ui/button";
import type { Resource } from "../../hooks/use-api-resource";
import {
  CATEGORIES,
  MAX_SEARCH_LENGTH,
  SORTS,
  placeName,
  type MarketQuery,
} from "../../lib/marketplace-query";
import type { ListingSort, LocationOptions, Place } from "../../lib/marketplace-types";
import { CategoryIcon } from "./ListingPhoto";

type Change = (patch: Partial<MarketQuery>) => void;

/** Search box. Remount it (key) when the URL's search changes to resync the text. */
export function SearchForm({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const { t } = useLanguage();
  const [text, setText] = useState(value);
  return (
    <form
      role="search"
      className="flex w-full gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text);
      }}
    >
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">{t("Search crops")}</span>
        <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <input
          type="search"
          name="q"
          value={text}
          maxLength={MAX_SEARCH_LENGTH}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Search crops, e.g. potato")}
          className={`${field} pl-9 pr-9`}
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              setText("");
              if (value) onSearch("");
            }}
            className="absolute right-2 top-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label={t("Clear search")}
          >
            <X className="size-4" />
          </button>
        )}
      </label>
      <Button type="submit">{t("Search")}</Button>
    </form>
  );
}

export function CategoryChips({ value, onChange }: { value: MarketQuery["category"]; onChange: Change }) {
  const { t } = useLanguage();
  return (
    <div
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>button]:shrink-0"
      role="group"
      aria-label={t("Crop categories")}
    >
      <Button
        size="sm"
        variant={value === null ? "default" : "outline"}
        aria-pressed={value === null}
        onClick={() => onChange({ category: null })}
      >
        {t("All crops")}
      </Button>
      {CATEGORIES.map((c) => (
        <Button
          key={c.value}
          size="sm"
          variant={value === c.value ? "default" : "outline"}
          aria-pressed={value === c.value}
          onClick={() => onChange({ category: c.value })}
        >
          <CategoryIcon category={c.value} />
          {t(c.label)}
        </Button>
      ))}
    </div>
  );
}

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

export function LocationFilters({
  query,
  locations,
  onChange,
}: {
  query: MarketQuery;
  locations: Resource<LocationOptions>;
  onChange: Change;
}) {
  const { t, language } = useLanguage();
  const data = locations.status === "success" ? locations.data : null;
  const noGeography = data !== null && data.districts.length === 0;
  const home = data?.home?.district ?? null;

  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <PlaceSelect
          label="District"
          allLabel="All districts"
          value={query.districtId}
          places={data?.districts ?? []}
          disabled={!data || noGeography}
          onSelect={(districtId) => onChange({ districtId })}
        />
        <PlaceSelect
          label="Upazila"
          allLabel="All upazilas"
          value={query.upazilaId}
          places={data?.upazilas ?? []}
          disabled={!data || !query.districtId}
          onSelect={(upazilaId) => onChange({ upazilaId })}
        />
        <PlaceSelect
          label="Union"
          allLabel="All unions"
          value={query.unionId}
          places={data?.unions ?? []}
          disabled={!data || !query.upazilaId}
          onSelect={(unionId) => onChange({ unionId })}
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
      {home && query.districtId !== home.id && (
        <Button variant="ghost" size="sm" className="px-2" onClick={() => onChange({ districtId: home.id })}>
          <LocateFixed />
          {t("Show crops near me")} ({placeName(home, language)})
        </Button>
      )}
    </div>
  );
}

export function SortSelect({ value, onChange }: { value: ListingSort; onChange: Change }) {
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
}
