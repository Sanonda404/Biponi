import { useEffect, useId, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import { followContainerSize } from "../../lib/map-resize";
import { toast } from "sonner";
import { Crosshair, Loader2, MapPin, Save } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { useApiResource } from "../../hooks/use-api-resource";
import { useMapResize } from "../../hooks/use-map-resize";
import { trackingApi } from "../../lib/tracking-api";
import { ADDRESS_MAX, deliveryPointProblem, geolocationMessage } from "../../lib/tracking-format";
import type { DeliveryLocation } from "../../lib/tracking-types";
import type { LatLng } from "../../lib/transport-types";


function PointMap({ point, editable, onPick }: { point: LatLng | null; editable: boolean; onPick: (p: LatLng) => void }) {
  const { t } = useLanguage();
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<LeafletNamespace.Map | null>(null);
  const marker = useRef<LeafletNamespace.CircleMarker | null>(null);
  const lib = useRef<typeof LeafletNamespace | null>(null);
  const pick = useRef(onPick);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    pick.current = onPick;
  });
  useMapResize(el, map);

  useEffect(() => {
    let dead = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([mod]) => {
      if (dead || !el.current) return;
      const L = ((mod as { default?: typeof LeafletNamespace }).default ?? mod) as typeof LeafletNamespace;
      lib.current = L;
      map.current = L.map(el.current, { minZoom: 6, maxZoom: 18 }).setView([23.75, 90.35], 7);
      followContainerSize(map.current);
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 18,
        attribution: "Tiles © Esri — Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS User Community",
      }).addTo(map.current);
      if (editable) map.current.on("click", (event: LeafletNamespace.LeafletMouseEvent) => pick.current({ lat: event.latlng.lat, lng: event.latlng.lng }));
      setReady(true);
    });
    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
    };
  }, [editable]);

  useEffect(() => {
    const L = lib.current;
    if (!ready || !L || !map.current) return;
    marker.current?.remove();
    marker.current = null;
    if (point) {
      marker.current = L.circleMarker([point.lat, point.lng], { radius: 10, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 })
        .bindTooltip(t("Delivery point"))
        .addTo(map.current);
      if (!map.current.getBounds().contains([point.lat, point.lng]) || map.current.getZoom() < 12) map.current.setView([point.lat, point.lng], 15);
    }
  }, [ready, point, t]);

  return (
    <div
      ref={el}
      role="region"
      aria-label={t(editable ? "Click the map to choose the delivery point" : "Delivery point map")}
      className="geo-map h-[min(48dvh,18rem)] min-h-56 w-full overflow-hidden rounded-xl border sm:h-72"
    />
  );
}

function Editor({ orderId, current, onSaved }: { orderId: string; current: DeliveryLocation; onSaved: (d: DeliveryLocation) => void }) {
  const { t } = useLanguage();
  const id = useId();
  const [point, setPoint] = useState<LatLng | null>(current.lat !== null && current.lng !== null ? { lat: current.lat, lng: current.lng } : null);
  const [address, setAddress] = useState(current.address ?? "");
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const problem = deliveryPointProblem(point, address);

  function useMyLocation() {
    if (!("geolocation" in navigator)) {
      toast.error(t("This browser cannot share its location."));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setPoint({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      (error) => {
        setLocating(false);
        toast.error(t(geolocationMessage(error.code)));
      },
      { enableHighAccuracy: true, timeout: 20_000 },
    );
  }

  async function save() {
    if (problem || !point) return;
    setSaving(true);
    try {
      const saved = await trackingApi.setDeliveryLocation(orderId, {
        lat: Number(point.lat.toFixed(6)),
        lng: Number(point.lng.toFixed(6)),
        address: address.trim().replace(/\s+/g, " "),
      });
      onSaved(saved);
      toast.success(t("Delivery point saved"));
    } catch (error) {
      toast.error(t(error instanceof Error ? error.message : "Something went wrong"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <PointMap point={point} editable onPick={setPoint} />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{t("Click the map to place the point, or")}</span>
        <Button type="button" size="sm" variant="outline" onClick={useMyLocation} disabled={locating}>
          {locating ? <Loader2 className="animate-spin" /> : <Crosshair />}
          {t("Use my current location")}
        </Button>
      </div>
      <label htmlFor={`${id}-address`} className="block text-sm font-medium">
        {t("Delivery address")}
      </label>
      <textarea
        id={`${id}-address`}
        value={address}
        maxLength={ADDRESS_MAX}
        rows={2}
        onChange={(event) => setAddress(event.target.value)}
        placeholder={t("House, road, area, landmark")}
        className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {problem && <p className="text-xs text-muted-foreground">{t(problem)}</p>}
      <Button size="sm" onClick={save} disabled={Boolean(problem) || saving}>
        {saving ? <Loader2 className="animate-spin" /> : <Save />}
        {t("Save delivery point")}
      </Button>
    </div>
  );
}

/**
 * The order's exact delivery point: chosen by the buyer, seen by the farmer and, once a
 * delivery is assigned, by its driver. Nobody else can read it.
 */
export function DeliveryPointPicker({ orderId }: { orderId: string }) {
  const { t } = useLanguage();
  const resource = useApiResource(`delivery-point-${orderId}`, (signal) => trackingApi.deliveryLocation(orderId, signal));
  const [saved, setSaved] = useState<DeliveryLocation | null>(null);
  const data = saved ?? (resource.state.status === "success" ? resource.state.data : null);

  return (
    <section aria-labelledby={`dp-${orderId}`} className="space-y-3 rounded-lg border bg-card p-4">
      <h3 id={`dp-${orderId}`} className="flex items-center gap-2 font-semibold">
        <MapPin className="size-4 text-primary" />
        {t("Delivery point")}
      </h3>
      {resource.state.status === "loading" && !saved && <Skeleton className="h-40 w-full" />}
      {resource.state.status === "error" && !saved && <p className="text-sm text-muted-foreground">{t(resource.state.error.message)}</p>}
      {data &&
        (data.can_edit ? (
          <>
            <p className="text-xs text-muted-foreground">
              {t("Only the farmer and the assigned driver can see this point. It is used for the driver's route.")}
            </p>
            <Editor orderId={orderId} current={data} onSaved={setSaved} />
          </>
        ) : data.lat !== null && data.lng !== null ? (
          <>
            <p className="text-sm">{data.address}</p>
            <PointMap point={{ lat: data.lat, lng: data.lng }} editable={false} onPick={() => undefined} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("The buyer has not chosen a delivery point yet.")}</p>
        ))}
    </section>
  );
}
