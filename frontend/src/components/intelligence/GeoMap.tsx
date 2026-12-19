import { useEffect, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import { followContainerSize } from "../../lib/map-resize";
import { useLanguage } from "../language-context";
import { useMapResize } from "../../hooks/use-map-resize";
import type { BoundaryFeature } from "../../lib/geo-boundaries";
import { BANGLADESH_BOUNDS, BANGLADESH_CENTER, BOUNDARY_ATTRIBUTION, type TileSource } from "../../lib/map-config";
import { colorOf, NO_DATA_COLOR, tradeRadius, type Scale } from "../../lib/intelligence-format";
import type { AdminView, MapMode, SatelliteView } from "../../lib/intelligence-types";

/** One polygon on the map, already matched to a database place (id) or not (id null). */
export interface MapArea {
  key: string;
  id: number | null;
  feature: BoundaryFeature<unknown>;
  availability: number;
  orders: number;
  /** Tooltip lines, already translated. */
  lines: string[];
}

type L = typeof LeafletNamespace;

/** Static on purpose: never derive it from props (see the render below). */
const LEAFLET_ELEMENT_CLASS = "geo-map-canvas h-full w-full";

const STROKE = { admin: "#3f5346", selected: "#0f3d24", satellite: "#fde68a", satelliteSelected: "#ffffff" };

/**
 * Leaflet map of administrative areas. "admin": the boundaries alone, filled by the chosen
 * measure. "satellite": imagery from the configured provider with the boundaries on top and,
 * if chosen, a semi-transparent data overlay. Imagery and data are separate layers: the
 * imagery never stands for crop data. Areas are also listed as buttons beside the map, so
 * nothing here is the only way to choose one.
 */
export function GeoMap({
  mode,
  view,
  areas,
  outline,
  selectedKey,
  onSelect,
  availabilityScale,
  tradeScale,
  maxOrders,
  fitKey,
  satellite,
  label,
}: {
  mode: MapMode;
  view: AdminView | SatelliteView;
  areas: MapArea[];
  outline: BoundaryFeature<unknown>[];
  selectedKey: string | null;
  onSelect: (area: MapArea) => void;
  availabilityScale: Scale;
  tradeScale: Scale;
  maxOrders: number;
  /** When this changes the map zooms to the areas shown (not on every data refresh). */
  fitKey: string;
  satellite: TileSource;
  label: string;
}) {
  const { t } = useLanguage();
  const el = useRef<HTMLDivElement | null>(null);
  const leaflet = useRef<L | null>(null);
  const map = useRef<LeafletNamespace.Map | null>(null);
  const base = useRef<LeafletNamespace.Layer[]>([]);
  const data = useRef<LeafletNamespace.LayerGroup | null>(null);
  const fitted = useRef<string | null>(null);
  const select = useRef(onSelect);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tilesFailing, setTilesFailing] = useState(false);

  useEffect(() => {
    select.current = onSelect;
  });
  // Re-measure when the panels around the map open, close or the screen turns.
  useMapResize(el, map, ready);

  // Create the map once; Leaflet and its CSS load only with this component.
  useEffect(() => {
    let dead = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(
      ([mod]) => {
        if (dead || !el.current) return;
        const lib = ((mod as { default?: L }).default ?? mod) as L;
        leaflet.current = lib;
        map.current = lib
          .map(el.current, { minZoom: 6, maxZoom: 18, zoomSnap: 0.25, maxBounds: BANGLADESH_BOUNDS, worldCopyJump: false })
          .setView(BANGLADESH_CENTER, 7);
        followContainerSize(map.current);
        map.current.attributionControl.setPrefix(false);
        map.current.attributionControl.addAttribution(BOUNDARY_ATTRIBUTION);
        setReady(true);
      },
      () => !dead && setFailed(true),
    );
    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
      data.current = null;
      base.current = [];
    };
  }, []);

  // Base layer: satellite imagery or none (the administrative map is drawn on plain water colour).
  useEffect(() => {
    const lib = leaflet.current;
    const instance = map.current;
    if (!ready || !lib || !instance) return;
    for (const layer of base.current) layer.remove();
    base.current = [];
    setTilesFailing(false);
    if (mode === "satellite") {
      let errors = 0;
      const tiles = lib.tileLayer(satellite.url, { maxZoom: 18, attribution: satellite.attribution });
      tiles.on("tileerror", () => {
        errors += 1;
        if (errors === 6) setTilesFailing(true);
      });
      tiles.on("load", () => {
        errors = 0;
        setTilesFailing(false);
      });
      tiles.addTo(instance);
      base.current.push(tiles);
    }
  }, [ready, mode, satellite.url, satellite.attribution]);

  // Data layer: rebuilt when the areas, view or selection change.
  useEffect(() => {
    const lib = leaflet.current;
    const instance = map.current;
    if (!ready || !lib || !instance) return;
    data.current?.remove();
    const group = lib.layerGroup().addTo(instance);
    data.current = group;
    const satelliteMode = mode === "satellite";
    const measure = view === "trades" ? "trades" : view === "explore" ? null : "availability";

    for (const feature of outline) {
      lib
        .geoJSON(feature as never, {
          interactive: false,
          style: { color: satelliteMode ? STROKE.satelliteSelected : STROKE.selected, weight: 3, fill: false, dashArray: "6 5" },
        })
        .addTo(group);
    }

    const all: LeafletNamespace.LatLngBounds[] = [];
    for (const area of areas) {
      const selected = area.key === selectedKey;
      const value = measure === "trades" ? area.orders : area.availability;
      const color =
        area.id === null ? NO_DATA_COLOR : colorOf(value, measure === "trades" ? tradeScale : availabilityScale);
      const style: LeafletNamespace.PathOptions = satelliteMode
        ? {
            color: selected ? STROKE.satelliteSelected : STROKE.satellite,
            weight: selected ? 3.5 : 1.4,
            fillColor: color,
            fillOpacity: measure === null || value <= 0 || area.id === null ? 0 : 0.55,
          }
        : {
            color: selected ? STROKE.selected : STROKE.admin,
            weight: selected ? 3.5 : 0.9,
            fillColor: color,
            fillOpacity: 0.92,
            dashArray: area.id === null ? "3 3" : undefined,
          };
      const layer = lib.geoJSON(area.feature as never, { style });
      const tip = document.createElement("div");
      tip.className = "space-y-0.5 text-xs";
      area.lines.forEach((line, index) => {
        const row = document.createElement("div");
        row.textContent = line;
        if (index === 0) row.style.fontWeight = "600";
        tip.appendChild(row);
      });
      layer.bindTooltip(tip, { sticky: true, direction: "top", opacity: 1 });
      layer.on("mouseover", () => layer.setStyle({ weight: (style.weight ?? 1) + 2 }));
      layer.on("mouseout", () => layer.setStyle({ weight: style.weight }));
      layer.on("click", () => select.current(area));
      layer.addTo(group);
      all.push(layer.getBounds());

      const combined = (view === "combined" && !satelliteMode) || false;
      if (combined && area.orders > 0) {
        lib
          .circleMarker(layer.getBounds().getCenter(), {
            radius: tradeRadius(area.orders, maxOrders),
            color: "#ffffff",
            weight: 1.5,
            fillColor: "#15803d",
            fillOpacity: 0.85,
            interactive: false,
          })
          .addTo(group);
      }
      if (selected) layer.bringToFront();
    }

    if (fitted.current !== fitKey && all.length) {
      const bounds = all.reduce((acc, b) => acc.extend(b), lib.latLngBounds(all[0]!.getSouthWest(), all[0]!.getNorthEast()));
      instance.fitBounds(bounds, { padding: [16, 16], maxZoom: 12 });
      fitted.current = fitKey;
    }
  }, [ready, mode, view, areas, outline, selectedKey, availabilityScale, tradeScale, maxOrders, fitKey]);

  return (
    <div className="relative">
      {/* React owns this wrapper's classes (they change with the mode). Leaflet owns the inner
          element: it adds leaflet-container and friends to it, and a changing React className
          there would wipe them on every mode switch (satellite tiles then stop showing). */}
      <div
        className={`geo-map ${mode === "admin" ? "geo-map-admin" : "geo-map-satellite"} h-[min(62vh,34rem)] min-h-[20rem] w-full overflow-hidden rounded-lg border lg:h-[calc(100vh-12rem)] lg:min-h-[28rem] lg:max-h-[46rem]`}
      >
        <div ref={el} role="region" aria-label={label} className={LEAFLET_ELEMENT_CLASS} />
      </div>
      {!ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-muted/60 text-sm text-muted-foreground">
          {t("Loading map…")}
        </div>
      )}
      {failed && (
        <div role="alert" className="absolute inset-0 flex items-center justify-center rounded-lg bg-muted p-4 text-center text-sm">
          {t("The map could not be loaded. The figures are listed beside it.")}
        </div>
      )}
      {mode === "satellite" && tilesFailing && (
        <p
          role="status"
          className="absolute inset-x-3 top-3 z-[500] rounded-md bg-card/95 px-3 py-2 text-xs shadow"
        >
          {t("Satellite imagery is not loading. Boundaries and data are still shown; try the administrative map.")}
        </p>
      )}
    </div>
  );
}
