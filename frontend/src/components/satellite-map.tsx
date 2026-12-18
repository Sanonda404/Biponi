import { useCallback, useEffect, useRef } from "react";
import type * as LeafletNamespace from "leaflet";
import { followContainerSize } from "../lib/map-resize";
import "leaflet/dist/leaflet.css";

export type SatPoint = {
  id: string;
  label: string;
  center: number[];
  heat: number;
  tip: string;
};

interface SatelliteMapProps {
  points: SatPoint[];
  focus?: number[] | undefined;
  onSelect: (id: string) => void;
  showHeat: boolean;
}

const heatColors = [
  "#ffffff",
  "#fde68a",
  "#facc15",
  "#fb923c",
  "#ef4444",
  "#991b1b",
];

// Converts the bundled SVG map coordinates to approximate latitude/longitude.
export const toLatLng = (c: number[]): [number, number] => [
  26.6872 - 0.0062064 * (c[1] ?? 0),
  88.0136 + 0.0067278 * (c[0] ?? 0),
];

export function SatelliteMap({
  points,
  focus,
  onSelect,
  showHeat,
}: SatelliteMapProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<LeafletNamespace.Map | null>(null);
  const layer = useRef<LeafletNamespace.LayerGroup | null>(null);
  const L = useRef<typeof LeafletNamespace | null>(null);
  const sel = useRef(onSelect);
  sel.current = onSelect;

  const focusLat = focus?.[0];
  const focusLng = focus?.[1];

  const draw = useCallback(() => {
    if (!layer.current || !L.current) return;
    const leaflet = L.current;
    layer.current.clearLayers();
    points.forEach((p) => {
      const marker = leaflet.circleMarker(toLatLng(p.center), {
        radius: 9,
        color: "#fff",
        weight: 2,
        fillColor: showHeat ? heatColors[p.heat] : "#16a34a",
        fillOpacity: showHeat ? 0.75 : 0.9,
      });
      marker
        .bindTooltip(p.tip)
        .on("click", () => sel.current(p.id))
        .addTo(layer.current!);
    });
  }, [points, showHeat]);

  useEffect(() => {
    let dead = false;
    import("leaflet").then((mod) => {
      if (dead || !el.current) return;
      const leaflet = (mod.default ?? mod) as typeof LeafletNamespace;
      L.current = leaflet;

      const m = leaflet
        .map(el.current, { maxZoom: 19, minZoom: 6 })
        .setView([23.7, 90.3], 7);

      leaflet
        .tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          {
            maxZoom: 19,
            attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
          },
        )
        .addTo(m);

      leaflet
        .tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          { maxZoom: 19 },
        )
        .addTo(m);

      map.current = m;
      followContainerSize(m);
      layer.current = leaflet.layerGroup().addTo(m);
      draw();
    });

    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
    };
  }, [draw]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    if (!map.current) return;
    if (focusLat !== undefined && focusLng !== undefined) {
      map.current.flyTo(toLatLng([focusLat, focusLng]), 11);
    } else {
      map.current.flyTo([23.7, 90.3], 7);
    }
  }, [focusLat, focusLng]);

  return <div ref={el} className="h-full w-full" aria-label="Satellite map" />;
}