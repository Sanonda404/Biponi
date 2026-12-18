import { useEffect, useRef } from "react";
import type * as LeafletNamespace from "leaflet";
import { followContainerSize } from "../../lib/map-resize";
import "leaflet/dist/leaflet.css";
import { MapPin } from "lucide-react";
import { useLanguage } from "../language-context";
import { useMapResize } from "../../hooks/use-map-resize";
import { formatDateTime } from "../../lib/trade-format";
import { mapCaption } from "../../lib/transport-format";
import type { DeliveryMap as DeliveryMapData, LatLng } from "../../lib/transport-types";

const COLORS = { pickup: "#16a34a", destination: "#2563eb", driver: "#ea580c", line: "#64748b" };
// An "area" point is somewhere inside the union: drawn as a circle, never as an exact pin.
const AREA_RADIUS_M = 2500;

/**
 * Pickup, destination, the driver's last reported position and the positions sent with
 * each milestone, all from stored coordinates. The dashed line joining pickup and
 * destination is a straight line, labelled as such: no road routing provider is configured.
 */
export function DeliveryMap({ map }: { map: DeliveryMapData }) {
  const { t, language } = useLanguage();
  const el = useRef<HTMLDivElement | null>(null);
  const translate = useRef(t);
  translate.current = t;
  const hasPoints = Boolean(map.pickup || map.destination || map.driver || map.trail.length);
  const mapRef = useRef<LeafletNamespace.Map | null>(null);
  useMapResize(el, mapRef, hasPoints);

  useEffect(() => {
    if (!hasPoints) return;
    let dead = false;
    let instance: LeafletNamespace.Map | null = null;
    import("leaflet").then((mod) => {
      if (dead || !el.current) return;
      const L = (mod.default ?? mod) as typeof LeafletNamespace;
      const t = translate.current;
      instance = L.map(el.current, { maxZoom: 18, minZoom: 6 }).setView([23.7, 90.3], 7);
      mapRef.current = instance;
      followContainerSize(instance);
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 18,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      }).addTo(instance);
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18 },
      ).addTo(instance);

      const bounds: [number, number][] = [];
      const at = (p: LatLng): [number, number] => {
        bounds.push([p.lat, p.lng]);
        return [p.lat, p.lng];
      };
      const place = (point: DeliveryMapData["pickup"], color: string, label: string) => {
        if (!point) return;
        if (point.precision === "area") {
          L.circle(at(point), { radius: AREA_RADIUS_M, color, weight: 2, dashArray: "4 4", fillOpacity: 0.15 })
            .bindTooltip(`${t(label)} (${t("area")})`)
            .addTo(instance!);
        } else {
          L.circleMarker(at(point), { radius: 9, color: "#fff", weight: 2, fillColor: color, fillOpacity: 0.95 })
            .bindTooltip(t(label))
            .addTo(instance!);
        }
      };
      place(map.pickup, COLORS.pickup, "Pickup");
      place(map.destination, COLORS.destination, "Destination");
      if (map.pickup && map.destination) {
        L.polyline([at(map.pickup), at(map.destination)], { color: COLORS.line, weight: 2, dashArray: "6 8" })
          .bindTooltip(t("Straight line, not a road route"))
          .addTo(instance);
      }
      if (map.trail.length > 1) {
        L.polyline(map.trail.map(at), { color: COLORS.driver, weight: 3 })
          .bindTooltip(t("Positions reported by the driver"))
          .addTo(instance);
      }
      for (const point of map.trail) {
        L.circleMarker(at(point), { radius: 4, color: COLORS.driver, fillOpacity: 0.8 }).addTo(instance);
      }
      if (map.driver) {
        L.circleMarker(at(map.driver), { radius: 10, color: "#fff", weight: 3, fillColor: COLORS.driver, fillOpacity: 1 })
          .bindTooltip(`${t("Driver")} · ${t(formatDateTime(map.driver.reported_at))}`)
          .addTo(instance);
      }
      if (bounds.length === 1) instance.setView(bounds[0]!, 12);
      else if (bounds.length > 1) instance.fitBounds(bounds, { padding: [30, 30] });
    });
    return () => {
      dead = true;
      instance?.remove();
      mapRef.current = null;
    };
  }, [map, hasPoints, language]);

  return (
    <figure className="min-w-0 space-y-2">
      {hasPoints ? (
        <div
          ref={el}
          className="geo-map h-[min(56dvh,22rem)] min-h-64 w-full overflow-hidden rounded-xl border lg:h-96"
          aria-label={t("Delivery map")}
          role="img"
        />
      ) : (
        <p className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <MapPin className="size-4" />
          {t("No stored location for this delivery yet.")}
        </p>
      )}
      <figcaption className="space-y-1 text-xs text-muted-foreground">
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label={t("Map legend")}>
          {map.pickup && <Legend color={COLORS.pickup} text={map.pickup.precision === "area" ? "Pickup (area)" : "Pickup"} />}
          {map.destination && (
            <Legend color={COLORS.destination} text={map.destination.precision === "area" ? "Destination (area)" : "Destination"} />
          )}
          {map.driver && <Legend color={COLORS.driver} text={`Driver, reported ${formatDateTime(map.driver.reported_at)}`} />}
        </ul>
        {mapCaption(map).map((line) => (
          <p key={line}>{t(line)}</p>
        ))}
      </figcaption>
    </figure>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  const { t } = useLanguage();
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: color }} />
      {t(text)}
    </li>
  );
}
