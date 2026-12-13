import { useEffect, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import { toast } from "sonner";
import { Clock, Loader2, MapPin, Navigation, Pause, Play, Radio, Route, ShieldCheck, Square } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { useLiveResource } from "../../hooks/use-live-resource";
import { useLocationSharing } from "../../hooks/use-location-sharing";
import { formatDateTime } from "../../lib/trade-format";
import { trackingApi } from "../../lib/tracking-api";
import { ageText, canReport, FRESHNESS, routeText, STATUS_TEXT, STOP_REASON } from "../../lib/tracking-format";
import type { Tracking } from "../../lib/tracking-types";
import type { LatLng } from "../../lib/transport-types";
import { cn } from "../../lib/utils";

const COLORS = { pickup: "#16a34a", destination: "#2563eb", driver: "#ea580c", route: "#7c3aed", trail: "#ea580c" };
const AREA_RADIUS_M = 2500;

/** Map of the live delivery: pickup, destination, the driver's last position and trail, and the road route if one exists. */
export function LiveTrackingMap({ tracking }: { tracking: Tracking }) {
  const { t, language } = useLanguage();
  const el = useRef<HTMLDivElement | null>(null);
  const leaflet = useRef<typeof LeafletNamespace | null>(null);
  const map = useRef<LeafletNamespace.Map | null>(null);
  const layer = useRef<LeafletNamespace.LayerGroup | null>(null);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const label = useRef(t);
  useEffect(() => {
    label.current = t;
  });

  useEffect(() => {
    let dead = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([mod]) => {
      if (dead || !el.current) return;
      const L = ((mod as { default?: typeof LeafletNamespace }).default ?? mod) as typeof LeafletNamespace;
      leaflet.current = L;
      map.current = L.map(el.current, { maxZoom: 18, minZoom: 6 }).setView([23.7, 90.35], 7);
      // Street map from the same provider the delivery map already uses (Esri), with its attribution.
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 18,
        attribution: "Tiles © Esri — Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS User Community",
      }).addTo(map.current);
      setReady(true);
    });
    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leaflet.current;
    const instance = map.current;
    if (!ready || !L || !instance) return;
    const t = label.current;
    layer.current?.remove();
    const group = L.layerGroup().addTo(instance);
    layer.current = group;
    const bounds: [number, number][] = [];
    const at = (p: LatLng): [number, number] => {
      bounds.push([p.lat, p.lng]);
      return [p.lat, p.lng];
    };
    const place = (point: Tracking["pickup"], color: string, text: string) => {
      if (!point) return;
      if (point.precision === "area") {
        L.circle(at(point), { radius: AREA_RADIUS_M, color, weight: 2, dashArray: "4 4", fillOpacity: 0.12 })
          .bindTooltip(`${t(text)} (${t("area")})`)
          .addTo(group);
      } else {
        L.circleMarker(at(point), { radius: 9, color: "#fff", weight: 2, fillColor: color, fillOpacity: 0.95 })
          .bindTooltip(t(text))
          .addTo(group);
      }
    };
    if (tracking.route.available && tracking.route.geometry.length > 1) {
      L.polyline(tracking.route.geometry.map(at), { color: COLORS.route, weight: 5, opacity: 0.75 })
        .bindTooltip(t("Road route"))
        .addTo(group);
    }
    place(tracking.pickup, COLORS.pickup, "Pickup");
    place(tracking.destination, COLORS.destination, "Destination");
    if (tracking.trail.length > 1) {
      L.polyline(tracking.trail.map(at), { color: COLORS.trail, weight: 3, dashArray: "2 6" })
        .bindTooltip(t("Where the driver has been"))
        .addTo(group);
    }
    const p = tracking.position;
    if (p) {
      if (p.accuracy_m && p.accuracy_m > 30) {
        L.circle([p.lat, p.lng], { radius: p.accuracy_m, color: COLORS.driver, weight: 1, fillOpacity: 0.08, interactive: false }).addTo(group);
      }
      L.circleMarker(at(p), { radius: 11, color: "#fff", weight: 3, fillColor: COLORS.driver, fillOpacity: 1 })
        .bindTooltip(`${t("Driver")} · ${t(formatDateTime(p.reported_at))}`)
        .addTo(group);
    }
    if (!fitted.current && bounds.length) {
      if (bounds.length === 1) instance.setView(bounds[0]!, 13);
      else instance.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
      fitted.current = true;
    } else if (p && !instance.getBounds().contains([p.lat, p.lng])) {
      instance.panTo([p.lat, p.lng]);
    }
  }, [ready, tracking, language]);

  return (
    <div className="space-y-2">
      <div ref={el} role="region" aria-label={t("Live delivery map")} className="geo-map h-80 w-full overflow-hidden rounded-lg border" />
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label={t("Map legend")}>
        {tracking.pickup && <Legend color={COLORS.pickup} text={tracking.pickup.precision === "area" ? "Pickup (area)" : "Pickup"} />}
        {tracking.destination && (
          <Legend color={COLORS.destination} text={tracking.destination.precision === "area" ? "Destination (area)" : "Destination"} />
        )}
        {tracking.position && <Legend color={COLORS.driver} text="Driver (last position)" />}
        {tracking.route.available && <Legend color={COLORS.route} text="Road route" />}
      </ul>
    </div>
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

/** Status line: sharing state, freshness, last update, route and ETA (or why there is none). */
export function TrackingStatusPanel({ tracking }: { tracking: Tracking }) {
  const { t } = useLanguage();
  const fresh = FRESHNESS[tracking.freshness];
  const route = routeText(tracking.route);
  const age = ageText(tracking.age_seconds);
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3 text-sm" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <Radio className={cn("size-4", tracking.status === "active" ? "animate-pulse text-green-600" : "text-muted-foreground")} />
          {t(STATUS_TEXT[tracking.status])}
        </span>
        {(tracking.status === "active" || tracking.status === "paused") && (
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", fresh.tone)}>{t(fresh.label)}</span>
        )}
      </div>
      {tracking.position && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="size-3.5" />
          {t("Last update")}: {t(formatDateTime(tracking.position.reported_at))}
          {age && ` (${t(age)})`}
          {tracking.position.accuracy_m !== null && ` · ±${t(String(Math.round(tracking.position.accuracy_m)))} m`}
        </p>
      )}
      {tracking.status === "stopped" && tracking.stop_reason && (
        <p className="text-xs text-muted-foreground">{t(STOP_REASON[tracking.stop_reason] ?? "")}</p>
      )}
      {tracking.progress_pct !== null && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{t("Delivery progress")}</span>
            <span>{t(`${tracking.progress_pct}%`)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${tracking.progress_pct}%` }} />
          </div>
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs">
        <Route className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <span>
          <span className="font-medium">{t(route.summary)}</span>
          {route.detail && <span className="block text-muted-foreground">{t(route.detail)}</span>}
          {!tracking.route.available && (
            <span className="block text-muted-foreground">{t("A straight line is not a road route, so none is drawn.")}</span>
          )}
        </span>
      </p>
    </div>
  );
}

/** The assigned driver's controls: consent, start, pause, resume and stop, with what is shared. */
export function TrackingControls({ tracking, onChange }: { tracking: Tracking; onChange: (next: Tracking) => void }) {
  const { t } = useLanguage();
  const [consentOpen, setConsentOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const sharing = useLocationSharing(tracking.job_id, canReport(tracking), tracking.min_report_seconds, () =>
    trackingApi.get(tracking.job_id).then(onChange, () => undefined),
  );

  // Only the assigned driver of an active delivery gets controls (the server enforces the same).
  if (tracking.my_relation !== "driver" || !tracking.can_share) return null;

  async function run(action: "start" | "pause" | "resume" | "stop", success: string) {
    setBusy(action);
    try {
      const next = await trackingApi[action](tracking.job_id);
      onChange(next);
      toast.success(t(success));
    } catch (error) {
      toast.error(t(error instanceof Error ? error.message : "Something went wrong"));
    } finally {
      setBusy(null);
    }
  }

  const spinner = (action: string) => busy === action && <Loader2 className="animate-spin" />;
  return (
    <section aria-label={t("Share my location")} className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
      <h3 className="flex items-center gap-2 font-semibold">
        <Navigation className="size-4 text-primary" />
        {t("Share my location")}
      </h3>
      {tracking.status === "active" && (
        <p className="flex items-center gap-2 rounded-md bg-green-600/10 px-2 py-1.5 text-xs font-medium text-green-800 dark:text-green-300">
          <span className="relative flex size-2.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-75" />
            <span className="relative inline-flex size-2.5 rounded-full bg-green-600" />
          </span>
          {t("Your location is being shared with this order's buyer and farmer.")}
        </p>
      )}
      {sharing.lastSentAt && (
        <p className="text-xs text-muted-foreground">
          {t("Last sent")}: {t(formatDateTime(new Date(sharing.lastSentAt).toISOString()))}
          {sharing.accuracy !== null && ` · ±${t(String(Math.round(sharing.accuracy)))} m`}
        </p>
      )}
      {sharing.error && <p className="text-xs text-destructive">{t(sharing.error)}</p>}

      <div className="flex flex-wrap gap-2">
        {(tracking.status === "off" || tracking.status === "stopped") && tracking.can_share && (
          <Button size="sm" onClick={() => setConsentOpen(true)} disabled={busy !== null}>
            {spinner("start") || <Play />}
            {t("Start sharing")}
          </Button>
        )}
        {tracking.status === "active" && (
          <Button size="sm" variant="outline" onClick={() => run("pause", "Location sharing paused")} disabled={busy !== null}>
            {spinner("pause") || <Pause />}
            {t("Pause")}
          </Button>
        )}
        {tracking.status === "paused" && (
          <Button size="sm" onClick={() => run("resume", "Location sharing resumed")} disabled={busy !== null}>
            {spinner("resume") || <Play />}
            {t("Resume")}
          </Button>
        )}
        {(tracking.status === "active" || tracking.status === "paused") && (
          <Button size="sm" variant="destructive" onClick={() => run("stop", "Location sharing stopped")} disabled={busy !== null}>
            {spinner("stop") || <Square />}
            {t("Stop sharing")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "Keep this page open while driving: phones usually stop sending the location when the browser is in the background or the screen is locked.",
        )}
      </p>

      <AlertDialog open={consentOpen} onOpenChange={setConsentOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-primary" />
              {t("Share your live location?")}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>{t("Only this order's buyer and farmer can see your position, and only for this delivery.")}</li>
                <li>{t("Your browser will ask for location permission. Positions are sent about every 15 seconds while this page is open.")}</li>
                <li>{t("You can pause or stop at any time. Sharing stops automatically when the delivery is completed or cancelled.")}</li>
                <li>{t("When sharing stops, the positions are deleted; only your milestone updates remain.")}</li>
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Not now")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConsentOpen(false);
                void run("start", "Location sharing started");
              }}
            >
              {t("I agree, start sharing")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Live tracking for the delivery's buyer, farmer and driver, refreshed every few seconds. */
export function LiveTracking({ jobId }: { jobId: string }) {
  const { t } = useLanguage();
  const resource = useLiveResource(`tracking-${jobId}`, (signal) => trackingApi.get(jobId, signal), { pollMs: 10_000 });

  if (resource.state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading…")} className="space-y-2">
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (resource.state.status === "error") {
    return (
      <div className="space-y-2 rounded-lg border border-dashed p-4 text-sm">
        <p className="flex items-center gap-2 text-muted-foreground">
          <MapPin className="size-4" />
          {t("Live tracking is not available for this delivery.")}
        </p>
        <Button size="sm" variant="outline" onClick={resource.reload}>
          {t("Try again")}
        </Button>
      </div>
    );
  }
  const tracking = resource.state.data;
  return (
    <div className="space-y-3">
      <LiveTrackingMap tracking={tracking} />
      <TrackingStatusPanel tracking={tracking} />
      {tracking.my_relation === "driver" && <TrackingControls tracking={tracking} onChange={resource.setData} />}
    </div>
  );
}
