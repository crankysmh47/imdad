/**
 * Credits & Attributions (#credits), Privacy (#privacy), and Demo Terms (#terms) views.
 * Satisfies Section C Milestone 4 & Section E10.
 */

import { el, clearNode } from "../core/utils.js";
import { t } from "../core/i18n.js";
import { renderSharedHeader, renderSharedFooter } from "./landing-view.js";

export function mountLegalView(container, route) {
  function draw() {
    clearNode(container);
    const panel = el("article", { className: "surface-panel", style: "display:flex;flex-direction:column;gap:14px;" });

    if (route === "credits") {
      panel.append(
        el("h1", { className: "display-title", style: "margin:0;font-size:1.8rem;" }, "Credits and Attributions"),
        el("p", { style: "margin:0;color:var(--ink-1);" }, "Nida-Grid is a training prototype for Rawalpindi and Islamabad dispatch desks. All third-party libraries and fonts are vendored locally under web/vendor/."),
        el("h2", { className: "display-title", style: "margin:8px 0 0;font-size:1.15rem;" }, "Mapping and Terrain"),
        el(
          "ul",
          { style: "margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:14px;" },
          el("li", {}, el("strong", {}, "MapLibre GL JS 4.7.1"), " (BSD-3-Clause): lazy-loaded 3D city map on the dispatcher view."),
          el("li", {}, el("strong", {}, "Leaflet 1.9.4"), " (BSD-2-Clause): 2D map on caller, crew, and dispatcher fallback views."),
          el("li", {}, el("strong", {}, "OpenFreeMap and OpenMapTiles"), ": keyless vector tiles and map glyphs."),
          el("li", {}, el("strong", {}, "OpenStreetMap contributors"), " (ODbL): base map geometry, road network, and 2D tiles."),
          el("li", {}, el("strong", {}, "AWS Open Data / Mapzen Terrain Tiles"), ": Terrarium elevation DEM tiles for Margalla Hills and Twin Cities relief.")
        ),
        el("h2", { className: "display-title", style: "margin:8px 0 0;font-size:1.15rem;" }, "Typography (SIL OFL 1.1)"),
        el(
          "ul",
          { style: "margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:14px;" },
          el("li", {}, el("strong", {}, "Barlow Condensed"), ": display headings."),
          el("li", {}, el("strong", {}, "IBM Plex Sans"), ": UI labels and body copy."),
          el("li", {}, el("strong", {}, "IBM Plex Mono"), ": tabular IDs, timestamps, coordinates, and numerals."),
          el("li", {}, el("strong", {}, "Noto Nastaliq Urdu"), ": Urdu RTL caller reports and live transcript.")
        ),
        el("h2", { className: "display-title", style: "margin:8px 0 0;font-size:1.15rem;" }, "Original Artwork and Training Data"),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "All Nida-Grid incident, unit, resource, status, and map control SVG pictograms are original vector artwork created for this project. The local Twin Cities gazetteer (web/data/gazetteer.json) contains OpenStreetMap-verified training coordinates.")
      );
    } else if (route === "privacy") {
      panel.append(
        el("h1", { className: "display-title", style: "margin:0;font-size:1.8rem;" }, t("navPrivacy")),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "Nida-Grid is a demonstration and training prototype. Do not enter real personal phone numbers, medical records, or real-life emergency reports."),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "Microphone audio is streamed only while push-to-talk is actively held on an open case session, and all microphone tracks are stopped immediately on release, tab hide, or navigation. Session tokens, language choice, reduced-motion preference, and pane sizes are stored locally in your browser."),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "Scoped tracking links expose only public case status, scene pin, and assigned unit progress. Transcripts, internal events, and witness coordinates are omitted from tracking links by the server.")
      );
    } else {
      panel.append(
        el("h1", { className: "display-title", style: "margin:0;font-size:1.8rem;" }, t("navTerms")),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "Nida-Grid is not connected to Punjab Rescue 1122, Islamabad emergency services, WhatsApp, or Meta. All dispatch rosters, dispatch receipts, and WhatsApp previews are simulated for training and hackathon evaluation."),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "If you are experiencing a real life-threatening emergency in Pakistan, dial 1122 immediately."),
        el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, "AI-generated incident assessments require explicit human dispatcher review and approval before any demo unit is assigned.")
      );
    }

    const main = el("main", { className: "page-shell page-shell-narrow", id: "main-content", tabindex: "-1" }, panel);
    container.append(renderSharedHeader(route, draw), main, renderSharedFooter());
  }

  draw();
  return { destroy() {} };
}
