# Nida-Grid Frontend Attributions & Licenses

Nida-Grid is a **training prototype** for Rawalpindi and Islamabad dispatch desks. All fictional unit rosters, simulated WhatsApp previews, and local gazetteer coordinates are explicitly labeled in the UI.

## Libraries (Vendored Locally under `web/vendor/`)

| Asset | Version | License | Source |
| --- | --- | --- | --- |
| **Leaflet** | 1.9.4 | BSD-2-Clause (`web/vendor/leaflet/LICENSE`) | https://leafletjs.com/ |
| **MapLibre GL JS** | 4.7.1 | BSD-3-Clause (`web/vendor/maplibre/LICENSE.txt`) | https://maplibre.org/ |
| **@maplibre/maplibre-gl-leaflet** | 0.0.22 | ISC (`web/vendor/maplibre-gl-leaflet/LICENSE`) | https://github.com/maplibre/maplibre-gl-leaflet |

## Typography (Vendored Locally under `web/vendor/fonts/`)

| Typeface | Role | License |
| --- | --- | --- |
| **Barlow Condensed** | Sentence-case display & headings | [SIL OFL 1.1](vendor/fonts/OFL-Barlow.txt) |
| **Barlow** | UI labels, body copy, controls | [SIL OFL 1.1](vendor/fonts/OFL-Barlow.txt) |
| **Courier Prime** | Clock, ticket IDs, coordinates, map edge/legend labels | [SIL OFL 1.1](vendor/fonts/OFL-Courier-Prime.txt) |
| **Noto Nastaliq Urdu** | Urdu RTL caller intake & live transcript | [SIL OFL 1.1](vendor/fonts/OFL-Noto-Nastaliq-Urdu.txt) |

## Map Data, Vector Tiles & Terrain (Runtime External Sources)

- **OpenFreeMap** (https://openfreemap.org/) — Vector tile hosting (`https://tiles.openfreemap.org/planet`) and PBF glyph hosting (`https://tiles.openfreemap.org/fonts/`).
- **OpenMapTiles** (https://openmaptiles.org/) — Vector tile schema.
- **OpenStreetMap contributors** (https://www.openstreetmap.org/copyright) — Map data & road network, licensed under ODbL.
- **CARTO Basemaps** (https://carto.com/attributions) — Fallback raster tiles when WebGL is disabled.
- **AWS Open Data / Mapzen Terrain Tiles** (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) — Terrarium-encoded elevation DEM tiles for Margalla Hills & Twin Cities terrain relief (derived from SRTM, GMTED, ETOPO1, and public elevation datasets; attribution per Mapzen/Tilezen Terrain Tiles terms: https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

## Original Artwork & Local Data

- **Nida-Grid Mark & Pictograms (`web/js/core/icons.js`)** — All Nida-Grid square cross/node emblem, unit, and minimal control SVG glyphs are original vector artwork created for Nida-Grid with uniform stroke weight.
- **Twin Cities Training Gazetteer (`web/data/gazetteer.json`)** — Local Rawalpindi/Islamabad landmark and sector coordinates verified against OpenStreetMap data for offline/keyless training demonstration.
