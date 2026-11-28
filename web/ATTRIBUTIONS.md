# Nida-Grid Frontend Attributions & Licenses

Nida-Grid is a **training prototype** for Rawalpindi and Islamabad dispatch desks. All fictional unit rosters, simulated WhatsApp previews, and local gazetteer coordinates are explicitly labeled in the UI.

## Libraries (Vendored Locally under `web/vendor/`)

| Asset | Version | License | Source |
| --- | --- | --- | --- |
| **Leaflet** | 1.9.4 | BSD-2-Clause (`web/vendor/leaflet/LICENSE`) | https://leafletjs.com/ |
| **MapLibre GL JS** | 4.7.1 | BSD-3-Clause (`web/vendor/maplibre/LICENSE.txt`) | https://maplibre.org/ |

## Typography (Vendored Locally under `web/vendor/fonts/`)

| Typeface | Role | License |
| --- | --- | --- |
| **Barlow Condensed** | Condensed grotesque display & headings | SIL OFL 1.1 (`web/vendor/fonts/OFL-1.1.txt`) |
| **IBM Plex Sans** | UI labels, body copy, controls | SIL OFL 1.1 (`web/vendor/fonts/OFL-1.1.txt`) |
| **IBM Plex Mono** | IDs, timestamps, coordinates, tabular numerals | SIL OFL 1.1 (`web/vendor/fonts/OFL-1.1.txt`) |
| **Noto Nastaliq Urdu** | Urdu RTL caller intake & live transcript | SIL OFL 1.1 (`web/vendor/fonts/OFL-1.1.txt`) |

## Map Data, Vector Tiles & Terrain (Runtime External Sources)

- **OpenFreeMap** (https://openfreemap.org/) — Vector tile hosting (`https://tiles.openfreemap.org/planet`) and PBF glyph hosting (`https://tiles.openfreemap.org/fonts/`).
- **OpenMapTiles** (https://openmaptiles.org/) — Vector tile schema.
- **OpenStreetMap contributors** (https://www.openstreetmap.org/copyright) — Map data & 2D Leaflet raster tiles (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`), licensed under ODbL.
- **AWS Open Data / Mapzen Terrain Tiles** (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) — Terrarium-encoded elevation DEM tiles for Margalla Hills & Twin Cities terrain relief (derived from SRTM, GMTED, ETOPO1, and public elevation datasets; attribution per Mapzen/Tilezen Terrain Tiles terms: https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

## Original Artwork & Local Data

- **Nida-Grid Mark & Pictograms (`web/js/core/icons.js`)** — All incident, unit, resource, status, and map control inline SVG pictograms are original vector artwork created for Nida-Grid with uniform stroke weight.
- **Twin Cities Training Gazetteer (`web/data/gazetteer.json`)** — Local Rawalpindi/Islamabad landmark and sector coordinates verified against OpenStreetMap data for offline/keyless training demonstration.
