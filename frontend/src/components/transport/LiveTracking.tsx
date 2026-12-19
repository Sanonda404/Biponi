import { useCallback, useEffect, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import { followContainerSize } from "../../lib/map-resize";
import { toast } from "sonner";
import { Clock, Crosshair, Expand, Layers, Loader2, MapPin, Maximize2, Minimize2, Navigation, Pause, Play, Radio, Route, ShieldCheck, Square } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { useMapResize } from "../../hooks/use-map-resize";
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
import {
  ageText,
  arrivalEstimate,
  canReport,
  distanceMeters,
  easeOutCubic,
  etaText,
  FRESHNESS,
  GLIDE_MAX_METERS,
  interpolate,
  isNewerFix,
  routeText,
  STATUS_TEXT,
  STOP_REASON,
  TILE_ERRORS_BEFORE_BACKUP,
  TILES,
  type BaseLayer,
} from "../../lib/tracking-format";
import type { Tracking } from "../../lib/tracking-types";
import type { LatLng } from "../../lib/transport-types";
import { cn } from "../../lib/utils";
import { StageHeadline } from "./DeliveryStages";

// Map colours from the Biponi palette: forest pickup, charcoal destination, terracotta driver,
// olive road route. Leaflet draws SVG, so these are plain colour strings.
const COLORS = { pickup: "#3c7550", destination: "#34392f", driver: "#b4613a", route: "#7b8a3a", trail: "#b4613a" };
const AREA_RADIUS_M = 2500;
const GLIDE_MS = 1200;
const TRUCK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Map of the live delivery: pickup, destination, road route, the driver's trail and last
 * reported position. The driver marker glides from one real fix to the next (no points are
 * invented between them; reduced motion jumps). The map follows the driver until you drag it;
 * "Recentre" follows again, "Whole route" shows everything. Street and satellite views keep the
 * same place and zoom; if the tiles fail, a backup map is used and the markers stay. A fix older
 * than the one shown is ignored, and a stale position is drawn greyed as the last known one.
 */
export function LiveTrackingMap({ tracking, className }: { tracking: Tracking; className?: string }) {
  const { t, language } = useLanguage();
  const el = useRef<HTMLDivElement | null>(null);
  const leaflet = useRef<typeof LeafletNamespace | null>(null);
  const map = useRef<LeafletNamespace.Map | null>(null);
  const staticLayer = useRef<LeafletNamespace.LayerGroup | null>(null);
  const marker = useRef<LeafletNamespace.Marker | null>(null);
  const accuracy = useRef<LeafletNamespace.Circle | null>(null);
  const shown = useRef<LatLng | null>(null);
  const shownAt = useRef<string | null>(null);
  const frame = useRef<number | null>(null);
  const bounds = useRef<[number, number][]>([]);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState(true);
  const [base, setBase] = useState<BaseLayer>("street");
  const [backup, setBackup] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useMapResize(el, map);
  const followRef = useRef(true);
  const label = useRef(t);
  useEffect(() => {
    label.current = t;
    followRef.current = follow;
  });

  useEffect(() => {
    let dead = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([mod]) => {
      if (dead || !el.current) return;
      const L = ((mod as { default?: typeof LeafletNamespace }).default ?? mod) as typeof LeafletNamespace;
      leaflet.current = L;
      const instance = L.map(el.current, { maxZoom: 18, minZoom: 6, zoomControl: true }).setView([23.7, 90.35], 7);
      map.current = instance;
      followContainerSize(instance);
      // Moving the map by hand stops following the driver (until "Recentre").
      instance.on("dragstart", () => setFollow(false));
      setReady(true);
    });
    return () => {
      dead = true;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      map.current?.remove();
      map.current = null;
      marker.current = null;
      accuracy.current = null;
      staticLayer.current = null;
    };
  }, []);

  // The base map. Swapping it keeps the view (centre and zoom). When tiles keep failing before
  // any loads, switch to the backup source; if that fails too, say so (the markers still show).
  useEffect(() => {
    const L = leaflet.current;
    const instance = map.current;
    if (!ready || !L || !instance) return;
    const source = backup ? TILES.backup : TILES[base];
    let loaded = 0;
    let errors = 0;
    const layer = L.tileLayer(source.url, { maxZoom: source.maxZoom, attribution: source.attribution });
    layer.on("tileload", () => {
      loaded += 1;
    });
    layer.on("tileerror", () => {
      errors += 1;
      if (loaded > 0 || errors < TILE_ERRORS_BEFORE_BACKUP) return;
      if (backup) setTilesFailed(true);
      else setBackup(true);
    });
    layer.addTo(instance);
    layer.bringToBack();
    return () => {
      layer.remove();
    };
  }, [ready, base, backup]);

  // Expanded view: the map fills the screen; Escape closes it. Leaflet must re-measure.
  useEffect(() => {
    map.current?.invalidateSize();
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const fitAll = useCallback(() => {
    const instance = map.current;
    const points = [...bounds.current];
    if (shown.current) points.push([shown.current.lat, shown.current.lng]);
    if (!instance || points.length === 0) return;
    if (points.length === 1) instance.setView(points[0]!, 13, { animate: !reducedMotion() });
    else instance.fitBounds(points, { padding: [36, 36], maxZoom: 15, animate: !reducedMotion() });
  }, []);

  // Pickup, destination, road route and trail: redrawn when the data changes.
  useEffect(() => {
    const L = leaflet.current;
    const instance = map.current;
    if (!ready || !L || !instance) return;
    const tr = label.current;
    staticLayer.current?.remove();
    const group = L.layerGroup().addTo(instance);
    staticLayer.current = group;
    const points: [number, number][] = [];
    const at = (p: LatLng): [number, number] => {
      points.push([p.lat, p.lng]);
      return [p.lat, p.lng];
    };
    const place = (point: Tracking["pickup"], color: string, text: string) => {
      if (!point) return;
      if (point.precision === "area") {
        L.circle(at(point), { radius: AREA_RADIUS_M, color, weight: 2, dashArray: "4 4", fillOpacity: 0.1 })
          .bindTooltip(`${tr(text)} (${tr("area")})`)
          .addTo(group);
      } else {
        L.circleMarker(at(point), { radius: 9, color: "#fff", weight: 3, fillColor: color, fillOpacity: 1 })
          .bindTooltip(tr(text))
          .addTo(group);
      }
    };
    if (tracking.route.available && tracking.route.geometry.length > 1) {
      L.polyline(tracking.route.geometry.map(at), { color: COLORS.route, weight: 5, opacity: 0.8, lineCap: "round" })
        .bindTooltip(tr("Road route"))
        .addTo(group);
    }
    if (tracking.trail.length > 1) {
      L.polyline(tracking.trail.map(at), { color: COLORS.trail, weight: 3, opacity: 0.8, dashArray: "2 7", lineCap: "round" })
        .bindTooltip(tr("Where the driver has been"))
        .addTo(group);
    }
    place(tracking.pickup, COLORS.pickup, "Pickup");
    place(tracking.destination, COLORS.destination, "Destination");
    bounds.current = points;
    if (!fitted.current && (points.length > 0 || tracking.position)) {
      if (tracking.position) shown.current ??= { lat: tracking.position.lat, lng: tracking.position.lng };
      fitAll();
      fitted.current = true;
    }
  }, [ready, tracking.route, tracking.trail, tracking.pickup, tracking.destination, language, fitAll, tracking.position]);

  // The driver: one marker that glides to each new reported position.
  const position = tracking.position;
  const live = tracking.status === "active" && tracking.freshness === "live";
  const stale = tracking.freshness === "stale";
  useEffect(() => {
    const L = leaflet.current;
    const instance = map.current;
    if (!ready || !L || !instance) return;
    const tr = label.current;
    if (!position) {
      marker.current?.remove();
      accuracy.current?.remove();
      marker.current = null;
      accuracy.current = null;
      shown.current = null;
      shownAt.current = null;
      return;
    }
    const target: LatLng = { lat: position.lat, lng: position.lng };
    const icon = L.divIcon({
      className: "driver-pin-wrap",
      html: `<span class="driver-pin${live ? " is-live" : ""}${stale ? " is-stale" : ""}">${TRUCK_SVG}</span>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    const tooltip = `${tr(stale ? "Last known position" : "Driver")} · ${tr(formatDateTime(position.reported_at))}`;
    if (marker.current && !isNewerFix(shownAt.current, position.reported_at)) {
      // The same fix again (or an older one arriving late): restyle, never move back.
      marker.current.setIcon(icon);
      marker.current.setTooltipContent(tooltip);
      return;
    }
    shownAt.current = position.reported_at;
    if (!marker.current) {
      marker.current = L.marker([target.lat, target.lng], { icon, keyboard: false, zIndexOffset: 1000 })
        .bindTooltip(tooltip)
        .addTo(instance);
      shown.current = target;
    } else {
      marker.current.setIcon(icon);
      marker.current.setTooltipContent(tooltip);
      const from = shown.current ?? target;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (reducedMotion() || distanceMeters(from, target) > GLIDE_MAX_METERS) {
        marker.current.setLatLng([target.lat, target.lng]);
        shown.current = target;
      } else {
        const start = performance.now();
        const step = (now: number) => {
          const point = interpolate(from, target, easeOutCubic((now - start) / GLIDE_MS));
          marker.current?.setLatLng([point.lat, point.lng]);
          shown.current = point;
          frame.current = now - start < GLIDE_MS ? requestAnimationFrame(step) : null;
        };
        frame.current = requestAnimationFrame(step);
      }
    }
    const radius = position.accuracy_m && position.accuracy_m > 30 ? position.accuracy_m : null;
    if (radius) {
      if (!accuracy.current) {
        accuracy.current = L.circle([target.lat, target.lng], {
          radius, color: COLORS.driver, weight: 1, fillOpacity: 0.08, interactive: false,
        }).addTo(instance);
      } else {
        accuracy.current.setLatLng([target.lat, target.lng]).setRadius(radius);
      }
    } else {
      accuracy.current?.remove();
      accuracy.current = null;
    }
    if (followRef.current && !instance.getBounds().pad(-0.2).contains([target.lat, target.lng])) {
      instance.panTo([target.lat, target.lng], { animate: !reducedMotion() });
    }
  }, [ready, position, live, stale, language]);

  const recentre = () => {
    setFollow(true);
    const instance = map.current;
    if (position && instance) instance.setView([position.lat, position.lng], Math.max(instance.getZoom(), 14), { animate: !reducedMotion() });
    else fitAll();
  };

  const control =
    "flex h-10 items-center gap-1.5 rounded-lg border bg-card/95 px-3 text-xs font-semibold shadow-soft backdrop-blur-[2px] transition-colors duration-150 hover:bg-muted active:scale-[0.97] pointer-coarse:h-11";
  return (
    <div className={cn("space-y-2", className)}>
      <div className={cn("relative", expanded && "fixed inset-0 z-[1100] bg-background p-2 sm:p-4")}>
        <div
          ref={el}
          role="region"
          aria-label={t("Live delivery map")}
          className={cn(
            "geo-map w-full overflow-hidden rounded-xl border",
            expanded ? "h-full" : "h-[min(56dvh,26rem)] min-h-72 lg:h-96",
          )}
        />
        {(backup || tilesFailed) && (
          <p className="absolute inset-x-2 bottom-7 z-[500] rounded-md bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow-soft">
            {t(
              tilesFailed
                ? "Map tiles could not load. Pickup, destination and the driver are still shown."
                : "The usual map did not load, so a backup map is shown.",
            )}
          </p>
        )}
        <div className="absolute right-2 top-2 z-[500] flex flex-col items-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              setBase((current) => (current === "street" ? "satellite" : "street"));
              setBackup(false);
              setTilesFailed(false);
            }}
            aria-label={t(base === "street" ? "Show satellite view" : "Show street map")}
            className={control}
          >
            <Layers className="size-4" aria-hidden />
            {t(base === "street" ? "Satellite" : "Street map")}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-pressed={expanded}
            aria-label={t(expanded ? "Close full screen map" : "Full screen map")}
            className={control}
          >
            {expanded ? <Minimize2 className="size-4" aria-hidden /> : <Expand className="size-4" aria-hidden />}
          </button>
          {position && (
            <button
              type="button"
              onClick={recentre}
              aria-pressed={follow}
              className={cn(
                "flex h-10 items-center gap-1.5 rounded-lg border bg-card/95 px-3 text-xs font-semibold shadow-soft backdrop-blur-[2px] transition-colors duration-150 active:scale-[0.97] pointer-coarse:h-11",
                follow ? "text-primary" : "text-foreground hover:bg-muted",
              )}
            >
              <Crosshair className="size-4" aria-hidden />
              {t(follow ? "Following driver" : "Recentre")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFollow(false);
              fitAll();
            }}
            className="flex h-10 items-center gap-1.5 rounded-lg border bg-card/95 px-3 text-xs font-semibold shadow-soft backdrop-blur-[2px] transition-colors duration-150 hover:bg-muted active:scale-[0.97] pointer-coarse:h-11"
          >
            <Maximize2 className="size-4" aria-hidden />
            {t("Whole route")}
          </button>
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label={t("Map legend")}>
        {tracking.pickup && <Legend color={COLORS.pickup} text={tracking.pickup.precision === "area" ? "Pickup (area)" : "Pickup"} />}
        {tracking.destination && (
          <Legend color={COLORS.destination} text={tracking.destination.precision === "area" ? "Destination (area)" : "Destination"} />
        )}
        {tracking.position && <Legend color={COLORS.driver} text={stale ? "Driver (last known position, not live)" : "Driver (last position)"} />}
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

/** A clock that ticks every `ms` (for "arrives in N min" between polls). */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

/** Sharing state, freshness, the arrival estimate (only when it can be honest) and the route. */
export function TrackingStatusPanel({ tracking }: { tracking: Tracking }) {
  const { t, language } = useLanguage();
  const now = useNow(30_000);
  const fresh = FRESHNESS[tracking.freshness];
  const route = routeText(tracking.route);
  const age = ageText(tracking.age_seconds);
  const eta = arrivalEstimate(tracking, now);
  const sharing = tracking.status === "active" || tracking.status === "paused";
  const beforePickup = tracking.job_status !== "completed" && (tracking.progress_pct ?? 0) < 25;
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 text-sm" aria-live="polite">
      {tracking.progress_pct !== null && <StageHeadline job={{ status: tracking.job_status, progress_pct: tracking.progress_pct }} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <Radio className={cn("size-4", tracking.status === "active" ? "text-success motion-safe:animate-pulse" : "text-muted-foreground")} aria-hidden />
          {t(STATUS_TEXT[tracking.status])}
        </span>
        {sharing && <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", fresh.tone)}>{t(fresh.label)}</span>}
      </div>

      {eta && (
        <div className="rounded-lg bg-secondary/70 px-3 py-2.5">
          <p className="text-xs font-medium text-secondary-foreground/80">{t("Estimated arrival")}</p>
          <p className="font-display text-2xl font-semibold leading-tight tabular">{t(etaText(eta.minutes))}</p>
          <p className="text-xs text-muted-foreground">
            {t("around")}{" "}
            {new Date(eta.at).toLocaleTimeString(language === "bn" ? "bn-BD" : "en-GB", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
              timeZone: "Asia/Dhaka",
            })}{" "}
            · {t("by road, from the driver's last position")}
          </p>
        </div>
      )}

      {tracking.position && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="size-3.5" aria-hidden />
          {t("Last update")}: {t(formatDateTime(tracking.position.reported_at))}
          {age && ` (${t(age)})`}
          {tracking.position.accuracy_m !== null && ` · ±${t(String(Math.round(tracking.position.accuracy_m)))} m`}
        </p>
      )}
      {tracking.status === "stopped" && tracking.stop_reason && (
        <p className="text-xs text-muted-foreground">{t(STOP_REASON[tracking.stop_reason] ?? "")}</p>
      )}
      <p className="flex items-start gap-1.5 text-xs">
        <Route className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
        <span>
          <span className="font-medium">{t(route.summary)}</span>
          {route.detail && <span className="block text-muted-foreground">{t(route.detail)}</span>}
          {!tracking.route.available && (
            <span className="block text-muted-foreground">{t("A straight line is not a road route, so none is drawn.")}</span>
          )}
          {tracking.route.available && beforePickup && (
            <span className="block text-muted-foreground">{t("The arrival time appears once the harvest is picked up.")}</span>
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
    <section aria-label={t("Share my location")} className="space-y-3 rounded-xl border border-primary/30 bg-secondary/40 p-4 text-sm">
      <h3 className="flex items-center gap-2 font-semibold">
        <Navigation className="size-4 text-primary" />
        {t("Share my location")}
      </h3>
      {tracking.status === "active" && (
        <p className="flex items-center gap-2 rounded-md bg-success/12 px-2 py-1.5 text-xs font-medium text-success">
          <span className="relative flex size-2.5">
            <span className="absolute inline-flex size-full rounded-full bg-success opacity-75 motion-safe:animate-ping" />
            <span className="relative inline-flex size-2.5 rounded-full bg-success" />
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

/** Live tracking for the delivery's buyer, farmer and driver, refreshed as often as the server allows. */
export function LiveTracking({ jobId }: { jobId: string }) {
  const { t } = useLanguage();
  const resource = useLiveResource(`tracking-${jobId}`, (signal) => trackingApi.get(jobId, signal), { pollMs: 10_000 });

  if (resource.state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading…")} className="space-y-2">
        <Skeleton className="h-80 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
    );
  }
  if (resource.state.status === "error") {
    return (
      <div className="space-y-2 rounded-xl border border-dashed p-4 text-sm">
        <p className="flex items-center gap-2 text-muted-foreground">
          <MapPin className="size-4" aria-hidden />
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
