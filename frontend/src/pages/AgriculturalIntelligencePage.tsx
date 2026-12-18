import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, Eraser, Info, Layers, Map as MapIcon, RefreshCw, Satellite, SlidersHorizontal } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { ErrorNotice } from "../components/buyer/ListingResults";
import { Button } from "../components/ui/button";
import { AnalyticsCards, AreaInfoPanel, AreaList, type AreaListRow } from "../components/intelligence/AreaStats";
import { CropSelector } from "../components/intelligence/CropSelector";
import { DistrictRanking } from "../components/intelligence/DistrictRanking";
import { GeoMap, type MapArea } from "../components/intelligence/GeoMap";
import { HistoricalPanel } from "../components/intelligence/HistoricalPanel";
import { LocalListings } from "../components/intelligence/LocalListings";
import { MapBreadcrumbs, MapLegend, Segmented, type Crumb } from "../components/intelligence/MapParts";
import { PlaceSearch } from "../components/intelligence/PlaceSearch";
import { useApiResource } from "../hooks/use-api-resource";
import { useGeoLayer } from "../hooks/use-geo-layer";
import { loadCrops } from "../lib/crops";
import { intelligenceApi } from "../lib/intelligence-api";
import {
  ADMIN_VIEWS,
  AVAILABILITY_COLORS,
  areaValue,
  availabilityFor,
  bilingual,
  deepest,
  displayLevel,
  displayParent,
  formatUnitAmount,
  hasSelection,
  LEVEL_LABELS,
  makeScale,
  parseIntelligenceParams,
  SATELLITE_VIEWS,
  selectArea,
  selectionForPlace,
  toIntelligenceParams,
  TRADE_COLORS,
  TRADE_WINDOWS,
  upTo,
  type IntelligenceState,
} from "../lib/intelligence-format";
import type { AreaStat, GeoSelection, Level } from "../lib/intelligence-types";
import { satelliteSource } from "../lib/map-config";
import { marketplaceApi } from "../lib/marketplace-api";
import { cropName as cropLabel } from "../lib/marketplace-query";
import { GROUP_LABELS, productGroupOf, type ProductGroup } from "../lib/product-groups";
import { ProductGroupPicker } from "../components/listing/ProductDetails";

/** The "everything" choice of the product list for a group. */
const ALL_OF: Record<ProductGroup, string> = { crops: "All crops", fish: "All fish", meat: "All meat", eggs: "All eggs" };

const PAGE_SIZE = 8;
const UNITS = [
  { value: "kg", label: "By kg" },
  { value: "piece", label: "By piece" },
] as const;
const MODES = [
  { value: "admin", label: "Administrative map" },
  { value: "satellite", label: "Satellite map" },
] as const;
const NATIONAL = [
  { value: "district", label: "Districts" },
  { value: "division", label: "Divisions" },
] as const;

function parentFor(level: Level, s: GeoSelection): number | null {
  if (level === "district") return s.division_id;
  if (level === "upazila") return s.district_id;
  if (level === "union") return s.upazila_id;
  return null;
}

/**
 * Agricultural intelligence (Milestone 6): where a crop is available now and where it has
 * been traded, on an administrative or satellite map, with Top 5 districts, imported
 * official statistics and the marketplace listings of the chosen area.
 * MAP -> CROP ANALYSIS -> LISTING -> NEGOTIATION -> ORDER.
 */
export function AgriculturalIntelligencePage() {
  const { t, language } = useLanguage();
  const { account } = useMarket();
  const canSeeListings = account.role === "buyer" || account.role === "farmer";
  const canBuy = account.role === "buyer";
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseIntelligenceParams(params), [params]);
  const [period, setPeriod] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const satellite = useMemo(() => satelliteSource(), []);

  const update = useCallback(
    (patch: Partial<IntelligenceState>, history = false) => {
      const next = { ...state, page: 1, ...patch };
      setParams(toIntelligenceParams(next), { replace: !history });
    },
    [state, setParams],
  );
  const select = (selection: GeoSelection) => update({ selection }, true);

  const { selection, crop_id, unit, window, group } = state;
  const level = displayLevel(selection, state.national);
  const parent = displayParent(selection);
  const windowLabel = TRADE_WINDOWS.find((w) => w.value === window)!.label;
  const view = state.mode === "admin" ? state.adminView : state.satelliteView;

  // ---- data -------------------------------------------------------------------------
  const crops = useApiResource("crop-catalogue", () => loadCrops());
  const hierarchy = useApiResource("intel-hierarchy", (signal) => intelligenceApi.hierarchy(signal));
  const h = hierarchy.state.status === "success" ? hierarchy.state.data : null;
  const overview = useApiResource(`intel-overview:${group}:${crop_id}:${window}`, (signal) =>
    intelligenceApi.overview(crop_id, window, signal, group),
  );
  const areas = useApiResource(`intel-areas:${level}:${parent}:${group}:${crop_id}:${window}`, (signal) =>
    intelligenceApi.areas({ level, parent_id: parent, crop_id, window, group }, signal),
  );
  const layer = useGeoLayer(level, selection, h);
  const focus = deepest(selection);
  const focusParent = focus ? parentFor(focus.level, selection) : null;
  const focusStats = useApiResource(
    focus ? `intel-focus:${focus.level}:${focusParent}:${group}:${crop_id}:${window}` : null,
    (signal) => intelligenceApi.areas({ level: focus!.level, parent_id: focusParent, crop_id, window, group }, signal),
  );
  const upazilaNames = useApiResource(selection.district_id ? `intel-upazilas:${selection.district_id}` : null, (signal) =>
    marketplaceApi.locations(selection.district_id, null, signal),
  );
  const ranking = useApiResource(`intel-rank:${state.metric}:${unit}:${group}:${crop_id}:${window}`, (signal) =>
    intelligenceApi.rankings({ metric: state.metric, unit, crop_id, window, group }, signal),
  );
  const historical = useApiResource(crop_id ? `intel-hist:${crop_id}:${period}` : null, (signal) =>
    intelligenceApi.historical(crop_id, period, signal),
  );
  const listings = useApiResource(
    canSeeListings
      ? `intel-listings:${group}:${crop_id}:${selection.district_id}:${selection.upazila_id}:${selection.union_id}:${state.sort}:${state.page}`
      : null,
    (signal) =>
      intelligenceApi.listings(
        {
          crop_id,
          group,
          district_id: selection.district_id,
          upazila_id: selection.upazila_id,
          union_id: selection.union_id,
          sort: state.sort,
          page: state.page,
          page_size: PAGE_SIZE,
        },
        signal,
      ),
  );

  const allCrops = crops.state.status === "success" ? crops.state.data : null;
  // The product list follows the chosen group (the catalogue's own categories decide it).
  const cropList = useMemo(
    () => (allCrops && group ? allCrops.filter((c) => productGroupOf(c) === group) : allCrops),
    [allCrops, group],
  );
  const crop = allCrops?.find((c) => c.crop_id === crop_id) ?? null;
  const allLabel = group ? ALL_OF[group] : "All products";
  const cropText = crop ? `${cropLabel(crop, language)} (${language === "bn" ? crop.name_en : crop.name_bn})` : t(allLabel);

  // ---- map model ----------------------------------------------------------------------
  const stats = useMemo(() => {
    const byId = new Map<number, AreaStat>();
    if (areas.state.status === "success") for (const a of areas.state.data.areas) byId.set(a.area_id, a);
    return byId;
  }, [areas.state]);
  const layerData = layer.status === "success" ? layer.data : null;
  const availabilityScale = useMemo(
    () => makeScale([...stats.values()].map((a) => areaValue(a, "availability", unit)), AVAILABILITY_COLORS),
    [stats, unit],
  );
  const tradeScale = useMemo(() => makeScale([...stats.values()].map((a) => a.trades.orders), TRADE_COLORS), [stats]);
  const maxOrders = Math.max(0, ...[...stats.values()].map((a) => a.trades.orders));
  const unitText = unit === "piece" ? "pieces" : "kg";

  const placeName = useCallback(
    (id: number | null) => {
      const place = layerData?.places.find((p) => p.id === id);
      return place ? bilingual(place, language) : null;
    },
    [layerData, language],
  );

  const mapAreas: MapArea[] = useMemo(() => {
    if (!layerData) return [];
    return layerData.features.map((f) => {
      const stat = f.id !== null ? stats.get(f.id) : undefined;
      const available = availabilityFor(stat?.availability ?? [], unit);
      const lines =
        f.id === null
          ? [f.name, t("Boundary not linked to a Biponi area")]
          : [
              placeName(f.id) ?? f.name,
              `${t("Available now")}: ${t(formatUnitAmount(available?.quantity ?? 0, unit))}${
                available ? ` · ${t(`${available.listings} listings`)}` : ""
              }`,
              `${t("Trades")}: ${t(String(stat?.trades.orders ?? 0))} · ${t(windowLabel)}`,
            ];
      return {
        key: f.key,
        id: f.id,
        feature: f.feature,
        availability: areaValue(stat, "availability", unit),
        orders: stat?.trades.orders ?? 0,
        lines,
      };
    });
  }, [layerData, stats, unit, t, placeName, windowLabel]);

  const listRows: AreaListRow[] = useMemo(() => {
    if (!layerData) return [];
    const drawn = new Set(layerData.features.map((f) => f.id));
    return layerData.places
      .map((p) => {
        const stat = stats.get(p.id);
        return {
          key: `${level}-${p.id}`,
          id: p.id,
          name_en: p.name_en,
          name_bn: p.name_bn,
          availability: areaValue(stat, "availability", unit),
          orders: stat?.trades.orders ?? 0,
          onMap: drawn.has(p.id),
        };
      })
      .sort((a, b) => b.availability - a.availability || b.orders - a.orders || a.name_en.localeCompare(b.name_en));
  }, [layerData, stats, unit, level]);

  const choose = (lvl: Level, id: number) => {
    const parents: Partial<GeoSelection> = {};
    if (lvl === "district") parents.division_id = h?.districts.find((d) => d.id === id)?.parent_id ?? null;
    select(selectArea(selection, lvl, id, parents));
  };
  const selectedId = selection.union_id ?? null;
  const selectedKey = selectedId !== null ? (mapAreas.find((a) => a.id === selectedId)?.key ?? null) : null;

  // ---- names for breadcrumbs and the info panel ----------------------------------------
  const divisionName = h?.divisions.find((d) => d.id === selection.division_id);
  const districtName = h?.districts.find((d) => d.id === selection.district_id);
  const upazilaName =
    upazilaNames.state.status === "success" ? upazilaNames.state.data.upazilas.find((u) => u.id === selection.upazila_id) : undefined;
  const unionName = level === "union" ? layerData?.places.find((u) => u.id === selection.union_id) : undefined;
  const crumbs: Crumb[] = [
    { key: "bd", label: t("Bangladesh"), onClick: hasSelection(selection) ? () => select(upTo(selection, "country")) : null },
  ];
  const addCrumb = (lvl: Level, place: { name_en: string; name_bn: string } | undefined, last: boolean) =>
    crumbs.push({ key: lvl, label: place ? bilingual(place, language) : "…", onClick: last ? null : () => select(upTo(selection, lvl)) });
  if (selection.division_id !== null) addCrumb("division", divisionName, selection.district_id === null);
  if (selection.district_id !== null) addCrumb("district", districtName, selection.upazila_id === null);
  if (selection.upazila_id !== null) addCrumb("upazila", upazilaName, selection.union_id === null);
  if (selection.union_id !== null) addCrumb("union", unionName, true);
  const focusName =
    focus?.level === "union" ? unionName : focus?.level === "upazila" ? upazilaName : focus?.level === "district" ? districtName : divisionName;
  const focusArea =
    focus && focusStats.state.status === "success" ? (focusStats.state.data.areas.find((a) => a.area_id === focus.id) ?? null) : null;
  const areaLabel = focusName ? bilingual(focusName, language) : t("All of Bangladesh");

  // ---- page -----------------------------------------------------------------------------
  if (hierarchy.state.status === "error") {
    return (
      <BuyerShell>
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
          <ErrorNotice error={hierarchy.state.error} onRetry={hierarchy.reload} title="Could not load the map" />
        </div>
      </BuyerShell>
    );
  }

  const filterSummary = [cropText, t(UNITS.find((u) => u.value === unit)!.label), t(windowLabel)].join(" · ");

  return (
    <BuyerShell>
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        <header>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">{t("Market Intelligence")}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {t(
              "See where crops, fish, meat and eggs can be bought now and where they have been traded, from live Biponi posts and orders. Choose an area to find its posts.",
            )}
          </p>
        </header>

        <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <div className="lg:sticky lg:top-[4.5rem] lg:self-start">
            {/* Phones and tablets: filters fold away so the map comes first. */}
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5 text-left text-sm lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="intel-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <span className="min-w-0">
                <span className="block font-semibold">{t("Filters")}</span>
                <span className="block truncate text-xs text-muted-foreground">{filterSummary}</span>
              </span>
              <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
            <aside
              id="intel-filters"
              className={`${filtersOpen ? "mt-3 block" : "hidden"} space-y-4 lg:mt-0 lg:block`}
              aria-label={t("Filters")}
            >
              <ProductGroupPicker
                includeAll
                wrap
                name="intel-group"
                value={group}
                onChange={(next) =>
                  // a product from another group no longer fits: show the whole group instead
                  update({ group: next, crop_id: crop && next && productGroupOf(crop) !== next ? null : crop_id })
                }
              />
              <section className="space-y-2">
                <h2 className="text-sm font-semibold">{t(group ? GROUP_LABELS[group] : "Product")}</h2>
                <CropSelector
                  crops={cropList}
                  value={crop_id}
                  allLabel={allLabel}
                  onChange={(id) => update({ crop_id: id })}
                  error={crops.state.status === "error" ? crops.state.error.message : null}
                  onRetry={crops.reload}
                />
              </section>
              <section className="space-y-2">
                <h2 className="text-sm font-semibold">{t("Selling unit")}</h2>
                <Segmented label="Selling unit" value={unit} options={UNITS} onChange={(v) => update({ unit: v })} size="sm" />
                <p className="text-xs text-muted-foreground">{t("Kilograms and pieces are never added together.")}</p>
              </section>
              <section className="space-y-2">
                <h2 className="text-sm font-semibold">{t("Trade period")}</h2>
                <select
                  value={window}
                  onChange={(event) => update({ window: event.target.value as IntelligenceState["window"] })}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                  aria-label={t("Trade period")}
                >
                  {TRADE_WINDOWS.map((w) => (
                    <option key={w.value} value={w.value}>
                      {t(w.label)}
                    </option>
                  ))}
                </select>
              </section>
              {(hasSelection(selection) || crop_id !== null || group !== null) && (
                <Button variant="outline" size="sm" className="w-full" onClick={() => update({ group: null, crop_id: null, selection: upTo(selection, "country") }, true)}>
                  <Eraser />
                  {t("Clear filters")}
                </Button>
              )}
            </aside>
          </div>

          <div className="min-w-0 space-y-6">
            <section aria-label={t("Map")} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  label="Map type"
                  value={state.mode}
                  options={MODES}
                  onChange={(mode) => update({ mode, page: state.page })}
                />
                {state.mode === "admin" ? (
                  <Segmented label="Map view" value={state.adminView} options={ADMIN_VIEWS} onChange={(v) => update({ adminView: v, page: state.page })} size="sm" />
                ) : (
                  <Segmented label="Map overlay" value={state.satelliteView} options={SATELLITE_VIEWS} onChange={(v) => update({ satelliteView: v, page: state.page })} size="sm" />
                )}
                {!hasSelection(selection) && (
                  <Segmented label="Show" value={state.national} options={NATIONAL} onChange={(v) => update({ national: v, page: state.page })} size="sm" />
                )}
                <div className="w-full sm:ml-auto sm:w-auto">
                  <PlaceSearch onPick={(hit) => select(selectionForPlace(hit))} />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <MapBreadcrumbs crumbs={crumbs} />
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {state.mode === "admin" ? <MapIcon className="size-3.5" /> : <Satellite className="size-3.5" />}
                  <Layers className="size-3.5" />
                  {t(LEVEL_LABELS[level])}
                </span>
              </div>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="min-w-0 space-y-2">
                  {areas.state.status === "error" && (
                    <SectionError title="Could not load map figures" error={areas.state.error} onRetry={areas.reload} />
                  )}
                  {layer.status === "error" ? (
                    <ErrorNotice error={layer.error} onRetry={hierarchy.reload} title="Could not load the map" />
                  ) : (
                    <GeoMap
                      mode={state.mode}
                      view={view}
                      areas={mapAreas}
                      outline={layerData?.outline ?? []}
                      selectedKey={selectedKey}
                      onSelect={(area) => {
                        if (area.id === null) toast.info(t("This boundary is not linked to a Biponi area, so it has no figures."));
                        else choose(level, area.id);
                      }}
                      availabilityScale={availabilityScale}
                      tradeScale={tradeScale}
                      maxOrders={maxOrders}
                      fitKey={`${level}:${parent}:${mapAreas.length}`}
                      satellite={satellite}
                      label={t(state.mode === "admin" ? "Administrative map" : "Satellite map")}
                    />
                  )}
                  {layerData?.parentUnmapped && (
                    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                      <Info className="mt-0.5 size-3.5 shrink-0" />
                      {t("This upazila has no linked boundary, so its unions are listed but not drawn.")}
                    </p>
                  )}
                  <MapLegend
                    mode={state.mode}
                    view={view}
                    availabilityScale={availabilityScale}
                    tradeScale={tradeScale}
                    unitLabel={unitText}
                    windowLabel={windowLabel}
                    imagery={satellite.attribution}
                    unmatched={layerData?.unmatched ?? 0}
                  />
                </div>
                <div className="space-y-3">
                  {focus && (
                    <AreaInfoPanel
                      level={focus.level}
                      area={focusArea}
                      name={focusName ?? null}
                      loading={focusStats.state.status === "loading"}
                      windowLabel={windowLabel}
                      onClear={() => select(upTo(selection, "country"))}
                    />
                  )}
                  {focus && focusStats.state.status === "error" && (
                    <SectionError title="Could not load this area's figures" error={focusStats.state.error} onRetry={focusStats.reload} />
                  )}
                  <AreaList
                    rows={listRows}
                    level={level}
                    unitLabel={unitText}
                    selectedId={selectedId}
                    loading={layer.status === "loading" || areas.state.status === "loading"}
                    onSelect={(row) => choose(level, row.id)}
                  />
                </div>
              </div>
            </section>

            {overview.state.status === "error" ? (
              <SectionError title="Could not load the summary" error={overview.state.error} onRetry={overview.reload} />
            ) : (
              <AnalyticsCards
                overview={overview.state.status === "success" ? overview.state.data : null}
                unit={unit}
                windowLabel={windowLabel}
              />
            )}

            <div className="grid items-start gap-5 xl:grid-cols-2 [&>*]:min-w-0">
              <DistrictRanking
                metric={state.metric}
                onMetric={(metric) => update({ metric, page: state.page })}
                ranking={ranking.state.status === "success" ? ranking.state.data : null}
                error={ranking.state.status === "error" ? ranking.state.error.message : null}
                onRetry={ranking.reload}
                windowLabel={windowLabel}
                onPick={(id) => choose("district", id)}
              />
              <HistoricalPanel
                cropChosen={crop_id !== null}
                historical={historical.state.status === "success" ? historical.state.data : null}
                error={historical.state.status === "error" ? historical.state.error.message : null}
                onPeriod={setPeriod}
              />
            </div>

            {canSeeListings ? (
              <LocalListings
                state={listings.state}
                canBuy={canBuy}
                areaName={selection.district_id === null ? t("All of Bangladesh") : areaLabel}
                cropName={cropText}
                sort={state.sort}
                onSort={(sort) => update({ sort })}
                onPage={(page) => update({ page }, true)}
                onRetry={listings.reload}
              />
            ) : (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                {t("Marketplace listings are shown to buyers and farmers.")}
              </p>
            )}
            {canSeeListings && selection.division_id !== null && selection.district_id === null && (
              <p className="text-xs text-muted-foreground">{t("Listings are filtered from district level down; choose a district to narrow them.")}</p>
            )}
          </div>
        </div>
      </div>
    </BuyerShell>
  );
}

/** A compact, retryable notice for one section; the rest of the page keeps working. */
function SectionError({ title, error, onRetry }: { title: string; error: Error; onRetry: () => void }) {
  const { t } = useLanguage();
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-3 text-sm">
      <span className="flex min-w-0 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <span className="min-w-0">
          <span className="block font-medium">{t(title)}</span>
          <span className="block text-xs text-muted-foreground">{t(error.message)}</span>
        </span>
      </span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RefreshCw />
        {t("Try again")}
      </Button>
    </div>
  );
}
