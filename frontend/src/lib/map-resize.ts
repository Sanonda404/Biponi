// Leaflet measures its container once. When the container changes size later (the sidebar
// collapses or expands, a tablet rotates, a panel opens beside the map) the map keeps the old
// size and shows grey strips until the page reloads. This keeps it in step.
import type * as LeafletNamespace from "leaflet";

/** Re-measure `map` whenever its container is resized; stops by itself when the map is removed. */
export function followContainerSize(map: LeafletNamespace.Map): void {
  if (typeof ResizeObserver === "undefined") return;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    // one re-measure per frame, however many resize events the sidebar's animation fires
    frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
  });
  observer.observe(map.getContainer());
  map.once("unload", () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  });
}
