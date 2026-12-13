# Administrative map

Component: `frontend/src/components/intelligence/GeoMap.tsx`, with `mode="admin"`. Page: `src/pages/AgriculturalIntelligencePage.tsx`.

## Levels and navigation

| Selection | Map shows | Figures from |
|---|---|---|
| nothing | all **districts** (or all **divisions**, via the "Show" switch) | `/api/intelligence/areas?level=district` (or `division`) |
| a division | its districts, with the division outlined | `level=district&parent_id=<division>` |
| a district | its upazilas, with the district outlined | `level=upazila&parent_id=<district>` |
| an upazila | its unions, with the upazila outlined | `level=union&parent_id=<upazila>` |
| a union | the same unions, with the selected one highlighted | same |

- **Click** a polygon, or a row in the area list beside the map, to drill down.
- **Breadcrumbs** (Bangladesh › division › district › upazila › union) go back up.
- **Place search** finds divisions, districts, upazilas and unions in English or Bangla (`/api/intelligence/places`), and selects the result together with its parents.
- **Hover** shows a tooltip: the name, the quantity available in the chosen unit, the number of listings, and trades in the chosen period.
- **Info panel**: names in both languages, availability per selling unit (listings, farmers), and trades split into in progress, completed and disputed.
- **Clear filters** resets the crop and the area. Zoom and pan are Leaflet's controls; pinch-zoom works on mobile.
- **Keyboard and screen readers**: every area is also a button in the area list, and the view switches are radio groups.

## Views

| View | Fill | Extra |
|---|---|---|
| Crop availability | Red-to-white scale of the quantity available now, in the selected unit (kg *or* pieces) | — |
| Confirmed trades | White-to-green scale of orders that were not cancelled, in the selected period | — |
| Combined | The availability scale | Green circles sized by the number of trades (area proportional to the count) |

The scale has five equal classes up to a round maximum, computed from the areas shown. Zero has its own white class. The legend lists every class with its unit, the trade period, the sources (Biponi listings and orders; boundaries from geoBoundaries) and the number of unlinked boundaries.

## Boundaries

The boundaries come from geoBoundaries gbOpen (BBS / OCHA). See `frontend/public/geo/README.md` for the files, licences and the rebuild script.

- Districts match the database by id. The build stops if any of the 64 fails to match.
- Divisions, upazilas and unions are matched by English name within their parent: no accents, no filler words such as "Upazila", and known old spellings (Bogra → Bogura, Chittagong → Chattogram, …). The match must be one-to-one. A second pass ignores a trailing "Sadar".
- **Unmatched polygons** are drawn grey and dashed, with the tooltip "Boundary not linked to a Biponi area", and have no figures. **Database places without a polygon** (the database has 495 upazilas; the boundary set has 544, which includes city areas) still appear in the area list, marked "not on map".
- If the selected upazila has no linked polygon, its unions are listed but not drawn, and a note says so.

## Dark mode

The map background uses `--map-water`, and the tooltip and controls use theme tokens. Area fills keep their legend colours in dark mode, so the legend stays correct.
