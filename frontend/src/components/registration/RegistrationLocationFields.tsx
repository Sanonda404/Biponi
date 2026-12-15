import { useEffect, useId, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { useLanguage } from "../language-context";
import { field } from "../market-ui";
import { placeName } from "../../lib/marketplace-query";
import {
  EMPTY_HIERARCHY,
  changeRegistrationLocation,
  districtsFor,
  geographyApi,
  type GeoPlace,
  type GeographyApi,
  type GeographyHierarchy,
  type LocationLevel,
  type RegistrationLocation,
} from "../../lib/registration-location";

/**
 * Division -> district -> upazila -> union for registration, from the real geography
 * tables. Controlled: `value` holds database ids (null = not chosen) and `onLists` reports
 * the lists on screen, so the form can check the choice against them before sending.
 *
 * One request per choice (district, then upazila) brings the next list; a newer choice
 * aborts the older request and a late answer for an earlier choice is ignored, so a list
 * can never show (or submit) another district's upazilas. Changing a level clears the ones
 * below it, and choosing a district selects its division.
 */
export function RegistrationLocationFields({
  value,
  onChange,
  onLists,
  api = geographyApi,
  disabled = false,
}: {
  value: RegistrationLocation;
  onChange: (value: RegistrationLocation) => void;
  onLists?: (lists: GeographyHierarchy) => void;
  api?: Pick<GeographyApi, "hierarchy">;
  disabled?: boolean;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const [lists, setLists] = useState<GeographyHierarchy>(EMPTY_HIERARCHY);
  // The district and upazila the lists on screen were loaded for.
  const [loadedFor, setLoadedFor] = useState<{ district: number | null; upazila: number | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { district_id: districtId, upazila_id: upazilaId } = value;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .hierarchy(districtId, upazilaId, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setLists(next);
        setLoadedFor({ district: districtId, upazila: upazilaId });
        onLists?.(next);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the locations. Please try again.");
        setLoading(false);
      });
    return () => controller.abort();
    // onLists is a notification only; a new function identity must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, districtId, upazilaId, attempt]);

  const fresh = {
    upazilas: districtId !== null && loadedFor?.district === districtId,
    unions: upazilaId !== null && loadedFor?.district === districtId && loadedFor?.upazila === upazilaId,
  };
  const upazilas = fresh.upazilas ? lists.upazilas : [];
  const unions = fresh.unions ? lists.unions : [];
  const waitingFor = (level: "upazila" | "union") =>
    loading && (level === "upazila" ? districtId !== null && !fresh.upazilas : upazilaId !== null && !fresh.unions);
  const unionRequired = upazilaId !== null && fresh.unions && unions.length > 0;

  const change = (level: LocationLevel, raw: string) =>
    onChange(changeRegistrationLocation(value, level, raw ? Number(raw) : null, lists.districts));

  const select = (
    level: LocationLevel,
    label: string,
    options: GeoPlace[],
    current: number | null,
    opts: { enabled: boolean; required?: boolean; busy?: boolean; placeholder?: string },
  ) => (
    <div className="space-y-1">
      <label htmlFor={`${id}-${level}`} className="flex items-center gap-1.5 text-xs font-medium">
        {t(label)}
        {opts.required && <span aria-hidden="true" className="text-destructive">*</span>}
        {opts.busy && <Loader2 className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />}
      </label>
      <select
        id={`${id}-${level}`}
        className={`${field} transition-colors`}
        value={current ?? ""}
        disabled={disabled || !opts.enabled || opts.busy}
        required={opts.required}
        aria-busy={opts.busy || undefined}
        onChange={(event) => change(level, event.target.value)}
      >
        <option value="">{t(opts.busy ? "Loading…" : opts.placeholder ?? (opts.enabled ? "Choose…" : "Choose the level above first"))}</option>
        {options.map((place) => (
          <option key={place.id} value={place.id}>
            {placeName(place, language)}
          </option>
        ))}
      </select>
    </div>
  );

  const firstLoad = loading && lists.districts.length === 0;

  return (
    <fieldset className="space-y-3 border-t pt-4" aria-busy={loading} disabled={disabled}>
      <legend className="text-sm font-semibold">{t("Your location")}</legend>
      <p className="text-xs text-muted-foreground">{t("Choose your district and upazila, then your union if it is listed.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {select("division_id", "Division", lists.divisions, value.division_id, {
          enabled: !firstLoad,
          busy: firstLoad,
          placeholder: "All divisions",
        })}
        {select("district_id", "District", districtsFor(value.division_id, lists.districts), districtId, {
          enabled: !firstLoad,
          busy: firstLoad,
          required: true,
        })}
        {select("upazila_id", "Upazila", upazilas, upazilaId, {
          enabled: districtId !== null,
          busy: waitingFor("upazila"),
          required: true,
        })}
        {select("union_id", "Union", unions, value.union_id, {
          enabled: upazilaId !== null && unions.length > 0,
          busy: waitingFor("union"),
          required: unionRequired,
          placeholder: upazilaId !== null && fresh.unions && unions.length === 0 ? "No unions listed" : undefined,
        })}
      </div>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <span>{t(error)}</span>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
            onClick={() => setAttempt((n) => n + 1)}
          >
            <RotateCw className="size-3.5" aria-hidden="true" />
            {t("Try again")}
          </button>
        </div>
      )}
      {!loading && !error && lists.districts.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("Locations are not available yet.")}</p>
      )}
    </fieldset>
  );
}
