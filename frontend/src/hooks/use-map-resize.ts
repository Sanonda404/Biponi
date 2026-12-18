import { useEffect, type RefObject } from "react";

/** The one Leaflet call this needs (kept structural so tests need no Leaflet). */
interface Resizable {
  invalidateSize: (options?: { pan?: boolean; debounceMoveend?: boolean }) => unknown;
}

/**
 * Leaflet measures its container once, when the map is created. When the container's size
 * changes afterwards (the sidebar collapses, the phone rotates, a panel opens, the layout
 * switches from one column to two), the map must be told or it draws grey gaps and clips its
 * tiles and markers. This watches the container and re-measures the map (once per frame).
 */
export function useMapResize(
  container: RefObject<HTMLElement | null>,
  map: RefObject<Resizable | null>,
  /** False while the map's container is not rendered (watching starts when it becomes true). */
  enabled = true,
): void {
  useEffect(() => {
    const node = container.current;
    if (!enabled || !node || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        map.current?.invalidateSize({ pan: false, debounceMoveend: true });
      });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [container, map, enabled]);
}
