// Satellite imagery for the Milestone 6 maps. Configure with (no secret keys: tile URLs are
// public; a provider that needs a key must be proxied by the backend, never put here):
//   VITE_SATELLITE_TILE_URL      XYZ template with {z} {x} {y} (and optional {s})
//   VITE_SATELLITE_ATTRIBUTION   attribution required by that provider's terms
// Unset: Esri World Imagery (already used by the delivery map), attributed as Esri requires.
// Check the provider's terms before production use. The imagery is a picture of the ground:
// it does not identify crops, and the app never says it does.

export interface TileSource {
  url: string;
  attribution: string;
  provider: string;
  configured: boolean;
}

const ESRI_IMAGERY = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_ATTRIBUTION = "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community";

/** Only https (or http on localhost) templates with {z}, {x} and {y} are accepted. */
export function validTileTemplate(value: string | undefined | null): string | null {
  const url = (value ?? "").trim();
  if (!url || !/\{z\}/.test(url) || !/\{x\}/.test(url) || !/\{y\}/.test(url)) return null;
  if (url.startsWith("https://")) return url;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) return url;
  return null;
}

export function satelliteSource(env: Record<string, string | boolean | undefined> = import.meta.env): TileSource {
  const configured = validTileTemplate(typeof env.VITE_SATELLITE_TILE_URL === "string" ? env.VITE_SATELLITE_TILE_URL : null);
  if (configured) {
    const attribution = typeof env.VITE_SATELLITE_ATTRIBUTION === "string" ? env.VITE_SATELLITE_ATTRIBUTION.trim() : "";
    let provider = "custom";
    try {
      provider = new URL(configured.replace(/\{[a-z]\}/g, "0")).hostname;
    } catch {
      // keep "custom"
    }
    return { url: configured, attribution: attribution || provider, provider, configured: true };
  }
  return { url: ESRI_IMAGERY, attribution: ESRI_ATTRIBUTION, provider: "Esri World Imagery", configured: false };
}

export const BOUNDARY_ATTRIBUTION =
  'Boundaries: <a href="https://www.geoboundaries.org" target="_blank" rel="noreferrer">geoBoundaries</a> (BBS / OCHA)';

/** Bangladesh with a margin: the maps do not pan away from the country. */
export const BANGLADESH_BOUNDS: [[number, number], [number, number]] = [
  [19.8, 86.8],
  [27.2, 93.4],
];
export const BANGLADESH_CENTER: [number, number] = [23.75, 90.35];
