// Desktop / Mobile view mode: pure rules (the React side is components/shell/ViewModeProvider).
//
// "auto"    the device decides: phones get the mobile layout, laptops the desktop layout.
// "desktop" on a small screen the page is laid out 1280px wide (the browser's "desktop site").
// "mobile"  on a large screen the app runs inside a phone-sized iframe: a real, separate
//           viewport, so every media query, touch target and bottom bar behaves exactly as it
//           does on a phone. It is not the desktop page scaled down.
//
// The iframe is named PREVIEW_FRAME_NAME; a window with that name never opens another frame.

export type ViewMode = "auto" | "desktop" | "mobile";
export const VIEW_MODES: readonly ViewMode[] = ["auto", "desktop", "mobile"];
export const VIEW_MODE_KEY = "biponi-view-mode";
export const PREVIEW_DEVICE_KEY = "biponi-preview-device";
export const PREVIEW_FRAME_NAME = "biponi-mobile-preview";

/** Below this width the app is already in its mobile layout, so "mobile" needs no frame. */
export const FRAME_MIN_WIDTH = 640;
/** Below this width "desktop" widens the layout viewport (the app's desktop layout starts at lg). */
export const DESKTOP_MIN_WIDTH = 1024;
export const DESKTOP_LAYOUT_WIDTH = 1280;

export const DEFAULT_VIEWPORT = "width=device-width, initial-scale=1.0, viewport-fit=cover";
export const DESKTOP_VIEWPORT = `width=${DESKTOP_LAYOUT_WIDTH}, viewport-fit=cover`;

export interface PreviewDevice {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** CSS-pixel sizes of common devices (portrait). */
export const PREVIEW_DEVICES: readonly PreviewDevice[] = [
  { id: "small", label: "Small phone", width: 360, height: 760 },
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "large", label: "Large phone", width: 430, height: 932 },
  { id: "tablet", label: "Tablet", width: 820, height: 1180 },
];
export const DEFAULT_DEVICE = PREVIEW_DEVICES[1];

interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readViewMode(storage: KeyValueStore | null): ViewMode {
  try {
    const value = storage?.getItem(VIEW_MODE_KEY);
    return VIEW_MODES.includes(value as ViewMode) ? (value as ViewMode) : "auto";
  } catch {
    return "auto";
  }
}

export function writeViewMode(storage: KeyValueStore | null, mode: ViewMode): void {
  try {
    storage?.setItem(VIEW_MODE_KEY, mode);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

export function readPreviewDevice(storage: KeyValueStore | null): PreviewDevice {
  try {
    const id = storage?.getItem(PREVIEW_DEVICE_KEY);
    return PREVIEW_DEVICES.find((d) => d.id === id) ?? DEFAULT_DEVICE;
  } catch {
    return DEFAULT_DEVICE;
  }
}

/** What the top-level window shows: the app itself, or the app inside a phone frame. */
export function topLevelLayout(mode: ViewMode, viewportWidth: number): "page" | "phone-frame" {
  return mode === "mobile" && viewportWidth >= FRAME_MIN_WIDTH ? "phone-frame" : "page";
}

/** The <meta name="viewport"> content for this mode on a screen this wide. */
export function viewportContent(mode: ViewMode, screenWidth: number): string {
  return mode === "desktop" && screenWidth < DESKTOP_MIN_WIDTH ? DESKTOP_VIEWPORT : DEFAULT_VIEWPORT;
}

/** Shrink the frame (never enlarge it) so the whole device fits the space available. */
export function frameScale(device: PreviewDevice, availableWidth: number, availableHeight: number): number {
  const frame = 24; // the device bezel (padding) on each axis
  const scale = Math.min(1, availableWidth / (device.width + frame), availableHeight / (device.height + frame));
  return Math.max(0.3, Math.round(scale * 1000) / 1000);
}

// Messages between the phone frame (child) and the page around it (parent). Same origin only.
export type FrameMessage =
  | { type: "biponi:route"; url: string }
  | { type: "biponi:view-mode"; mode: ViewMode };

export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  if (message.type === "biponi:route" && typeof message.url === "string" && message.url.startsWith("/") && !message.url.startsWith("//")) {
    return { type: "biponi:route", url: message.url };
  }
  if (message.type === "biponi:view-mode" && VIEW_MODES.includes(message.mode as ViewMode)) {
    return { type: "biponi:view-mode", mode: message.mode as ViewMode };
  }
  return null;
}
