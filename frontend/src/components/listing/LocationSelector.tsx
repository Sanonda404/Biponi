import { useEffect, useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { useLanguage } from "../language-context";
import { fieldClass } from "../../lib/buyer";
import { placeName } from "../../lib/marketplace-query";
import type { Place } from "../../lib/marketplace-types";
import { changeLocation, locationApi, type LocationApi, type LocationValue } from "../../lib/location-api";

type Lists = { districts: Place[]; upazilas: Place[]; unions: Place[] };

/**
 * District -> upazila -> union, from the real geography tables (GET /api/locations).
 * Choosing a district loads its upazilas, choosing an upazila loads its unions; changing a
 * higher level clears the lower ones, so only a matching chain can be picked. The server
 * checks the chain again when it is saved.
 *
 * Controlled: `value` holds the three ids (null = not chosen). Use it for the farmer's own
 * location (PUT /api/me/location) or a listing's union_id.
 */
export function LocationSelector({
  value,
  onChange,
  api = locationApi,
  disabled = false,
  required = false,
}: {
  value: LocationValue;
  onChange: (value: LocationValue) => void;
  api?: Pick<LocationApi, "options">;
  disabled?: boolean;
  required?: boolean;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const [lists, setLists] = useState<Lists>({ districts: [], upazilas: [], unions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .options(value.district_id, value.upazila_id, controller.signal)
      .then((options) => {
        setLists({ districts: options.districts, upazilas: options.upazilas, unions: options.unions });
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the locations. Please try again.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [api, value.district_id, value.upazila_id, attempt]);

  const select = (level: keyof LocationValue, label: string, options: Place[], current: number | null, enabled: boolean) => (
    <div>
      <label htmlFor={`${id}-${level}`} className="text-sm font-medium">
        {t(label)}
      </label>
      <select
        id={`${id}-${level}`}
        className={fieldClass}
        value={current ?? ""}
        disabled={disabled || !enabled}
        required={required}
        onChange={(event) => onChange(changeLocation(value, level, event.target.value ? Number(event.target.value) : null))}
      >
        <option value="">{t(enabled ? "Choose…" : "Choose the level above first")}</option>
        {options.map((place) => (
          <option key={place.id} value={place.id}>
            {placeName(place, language)}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <fieldset className="space-y-3" aria-busy={loading}>
      <legend className="flex items-center gap-2 text-sm font-medium">
        {t("Location")}
        {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t("Loading…")} />}
      </legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {select("district_id", "District", lists.districts, value.district_id, true)}
        {select("upazila_id", "Upazila", lists.upazilas, value.upazila_id, value.district_id !== null)}
        {select("union_id", "Union", lists.unions, value.union_id, value.upazila_id !== null)}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}{" "}
          <button type="button" className="font-medium underline" onClick={() => setAttempt((n) => n + 1)}>
            {t("Try again")}
          </button>
        </p>
      )}
      {!loading && !error && lists.districts.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("Locations are not available yet.")}</p>
      )}
    </fieldset>
  );
}
