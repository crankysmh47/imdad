# Imdad Frontend Attributions & Licenses

Imdad is a **training prototype** for Rawalpindi and Islamabad dispatch desks. All fictional unit rosters, simulated WhatsApp previews, and local gazetteer coordinates are explicitly labeled in the UI.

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

## Map Data and Tiles (Runtime External Sources)

- **OpenFreeMap** (https://openfreemap.org/) — Vector tile hosting (`https://tiles.openfreemap.org/planet`) and PBF glyph hosting (`https://tiles.openfreemap.org/fonts/`).
- **OpenMapTiles** (https://openmaptiles.org/) — Vector tile schema.
- **OpenStreetMap contributors** (https://www.openstreetmap.org/copyright) — Map data & road network, licensed under ODbL.

## Original Artwork & Local Data

- **Imdad Mark & Pictograms (`web/js/core/icons.js`)** — All Imdad square cross/node emblem, unit, and minimal control SVG glyphs are original vector artwork created for Imdad with uniform stroke weight.
- **Twin Cities Training Gazetteer (`web/data/gazetteer.json`)** — The 50 Islamabad and 50 Rawalpindi entries use the OpenStreetMap Pakistan extract from Geofabrik. Each verified entry links to its source geometry. Area and road references support review and require a scene pin. Super Market (F-6 Markaz), Rawal Dam Chowk, Peshawar Road, Kamalabad, Koral Town and supplemental Bahria Town Phases 5 and 6 have no verified geometry in this release. [Pakistan extract](https://download.geofabrik.de/asia/pakistan.html)
