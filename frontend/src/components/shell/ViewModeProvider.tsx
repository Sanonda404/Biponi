import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  DEFAULT_VIEWPORT,
  PREVIEW_DEVICES,
  PREVIEW_DEVICE_KEY,
  PREVIEW_FRAME_NAME,
  frameScale,
  parseFrameMessage,
  readPreviewDevice,
  readViewMode,
  topLevelLayout,
  viewportContent,
  writeViewMode,
  type PreviewDevice,
  type ViewMode,
} from "../../lib/view-mode";
import { ViewModeContext, useViewMode } from "../../lib/view-mode-context";
import { useLanguage } from "../language-context";
import { ViewModeSwitch } from "./ViewModeSwitch";

const browser = typeof window !== "undefined";
const storage = () => {
  try {
    return browser ? window.localStorage : null;
  } catch {
    return null;
  }
};
const isFramed = () => browser && window.name === PREVIEW_FRAME_NAME && window.parent !== window;

function useViewportWidth() {
  const [width, setWidth] = useState(() => (browser ? window.innerWidth : 1280));
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}

/**
 * Auto / Desktop / Mobile view mode for every route and role (see lib/view-mode.ts).
 * In Mobile mode on a large screen the app is not rendered here at all, only the phone frame,
 * so nothing loads twice; the page and its URL carry over when you switch back.
 */
export function ViewModeProvider({ children }: { children: ReactNode }) {
  const framed = useMemo(isFramed, []);
  const [mode, setModeState] = useState<ViewMode>(() => (framed ? "mobile" : readViewMode(storage())));
  const [device, setDeviceState] = useState<PreviewDevice>(() => readPreviewDevice(storage()));
  const width = useViewportWidth();
  const location = useLocation();
  const navigate = useNavigate();

  const setMode = useCallback(
    (next: ViewMode) => {
      if (framed) {
        // The phone asks the page around it to switch (it owns the choice).
        window.parent.postMessage({ type: "biponi:view-mode", mode: next }, window.location.origin);
        return;
      }
      writeViewMode(storage(), next);
      setModeState(next);
    },
    [framed],
  );

  const setDevice = useCallback((next: PreviewDevice) => {
    try {
      storage()?.setItem(PREVIEW_DEVICE_KEY, next.id);
    } catch {
      /* ignore */
    }
    setDeviceState(next);
  }, []);

  // Desktop on a small screen: widen the layout viewport (the inline script in index.html
  // already did this before the first paint for a saved choice).
  useEffect(() => {
    if (framed || !browser) return;
    const meta = document.querySelector('meta[name="viewport"]');
    meta?.setAttribute("content", viewportContent(mode, Math.min(window.screen.width, width)));
    return () => meta?.setAttribute("content", DEFAULT_VIEWPORT);
  }, [mode, framed, width]);

  // Inside the phone: tell the page around it where we are, so switching back keeps the page.
  useEffect(() => {
    if (!framed) return;
    const url = `${location.pathname}${location.search}${location.hash}`;
    window.parent.postMessage({ type: "biponi:route", url }, window.location.origin);
  }, [framed, location.pathname, location.search, location.hash]);

  const value = useMemo(() => ({ mode, setMode, framed, device, setDevice }), [mode, setMode, framed, device, setDevice]);
  const layout = framed ? "page" : topLevelLayout(mode, width);

  useEffect(() => {
    if (framed || layout !== "phone-frame") return;
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      if (message.type === "biponi:route") navigate(message.url, { replace: true });
      else setMode(message.mode);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [framed, layout, navigate, setMode]);

  return (
    <ViewModeContext.Provider value={value}>
      {layout === "phone-frame" ? <MobilePreview /> : children}
    </ViewModeContext.Provider>
  );
}

/** The phone-sized preview: a toolbar and the app in a real phone-sized viewport. */
function MobilePreview() {
  const { t } = useLanguage();
  const { device, setDevice } = useViewMode();
  const location = useLocation();
  // The frame keeps its own history; only its first address comes from here (changing `src`
  // on every route message would reload it).
  const [src] = useState(() => `${location.pathname}${location.search}${location.hash}`);
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const update = () => setScale(frameScale(device, element.clientWidth - 32, element.clientHeight - 32));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [device]);

  return (
    <div className="flex h-dvh flex-col bg-muted">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-2.5">
        <div className="min-w-0">
          <p className="font-display text-base font-semibold leading-tight">{t("Mobile preview")}</p>
          <p className="text-xs text-muted-foreground">
            {t("The phone layout in a real phone-sized screen. Sign-in, language and theme are shared.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {t("Device")}
            <select
              value={device.id}
              onChange={(e) => setDevice(PREVIEW_DEVICES.find((d) => d.id === e.target.value) ?? device)}
              className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
            >
              {PREVIEW_DEVICES.map((d) => (
                <option key={d.id} value={d.id}>
                  {t(d.label)} · {d.width}×{d.height}
                </option>
              ))}
            </select>
          </label>
          <ViewModeSwitch />
        </div>
      </div>
      <div ref={stage} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        <div
          className="device-frame shrink-0 animate-fade-in"
          style={{ transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: "center" }}
        >
          <iframe
            name={PREVIEW_FRAME_NAME}
            title={t("Biponi on a phone")}
            src={src}
            width={device.width}
            height={device.height}
          />
        </div>
        {scale < 1 && (
          <p className="absolute bottom-2 right-4 text-xs text-muted-foreground tabular">
            {t("Shown at")} {Math.round(scale * 100)}%
          </p>
        )}
      </div>
    </div>
  );
}

