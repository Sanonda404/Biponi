# Satellite map

The satellite map uses the same component as the administrative map (`GeoMap.tsx` with `mode="satellite"`), with the same levels, drill-down, search, breadcrumbs, info panel and area list. Only the base layer and the styling differ.

## Views

| View | What is drawn |
|---|---|
| Exploration | Imagery plus boundary outlines (yellow; the selected area in white). No data colours. |
| Satellite + availability | Imagery plus a semi-transparent availability fill (red scale, 55 % opacity). Areas with nothing available stay clear. |
| Satellite + trades | Imagery plus a semi-transparent trades fill (green scale). |

The imagery and the marketplace data are **separate layers**. The legend always says: "Imagery shows the ground only; it does not identify crops." Nowhere does the app derive crop information from the imagery.

## Imagery provider

Configuration lives in `frontend/src/lib/map-config.ts` and is read at build time:

| Variable | Meaning |
|---|---|
| `VITE_SATELLITE_TILE_URL` | XYZ tile template with `{z}`, `{x}`, `{y}` (optionally `{s}`). Only `https://` is accepted (or `http://localhost` for development). Anything else is ignored. |
| `VITE_SATELLITE_ATTRIBUTION` | The attribution the provider requires. If empty, the provider's host name is shown. |

**Default:** Esri World Imagery (`server.arcgisonline.com/.../World_Imagery`), attributed "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community". The project already used it for the Milestone 5 delivery map. Before production, confirm that Esri's terms of use cover your traffic, or configure a provider you have an agreement with.

**No secrets in the browser.** Tile URLs are public. If a provider needs an API key, put a backend or CDN proxy in front of it that adds the key server-side, and point `VITE_SATELLITE_TILE_URL` at the proxy.

## Fallback

If six tile requests fail in a row, a notice appears over the map: "Satellite imagery is not loading. Boundaries and data are still shown; try the administrative map." The boundaries, the data overlay and the area list keep working, and the administrative map needs no tiles at all.

## Attribution

Leaflet's attribution control shows the imagery attribution, plus "Boundaries: geoBoundaries (BBS / OCHA)".
