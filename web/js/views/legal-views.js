/**
 * Credits (#credits), Privacy (#privacy), and Demo Terms (#terms) pages
 * rendered inside the restored Nida-Grid shell with sentence-case headings and 2px dark rule.
 */

import { el, clearNode } from "../core/utils.js";
import { t } from "../core/i18n.js";
import { renderShell } from "./shell.js";

export function mountLegalView(container, route) {
  let shellHandle = null;

  function draw() {
    if (shellHandle) shellHandle.destroy();
    clearNode(container);

    const breadcrumb = route === "credits" ? t("bcCredits") : route === "privacy" ? t("bcPrivacy") : t("bcTerms");
    shellHandle = renderShell({
      activeTab: "",
      breadcrumb,
      onLangChange: draw,
      onMotionChange: draw,
    });

    const headingText = route === "credits" ? t("navCredits") : route === "privacy" ? t("navPrivacy") : t("navTerms");
    const panel = el("article", { className: "prose-panel" });

    if (route === "credits") {
      panel.append(
        el("p", {}, "Nida-Grid is a training prototype for Rawalpindi and Islamabad dispatch desks. All third-party libraries and fonts are vendored locally under web/vendor/."),
        el("h2", {}, "Mapping and terrain"),
        el(
          "ul",
          { style: "margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;" },
          el("li", {}, el("strong", {}, "MapLibre GL JS 4.7.1"), " (BSD-3-Clause): 3D city map on the dispatcher view and vector rendering."),
          el("li", {}, el("strong", {}, "Leaflet 1.9.4"), " (BSD-2-Clause): 2D map engine across Landing, Civilian, Crew, and Dispatcher fallback views."),
          el("li", {}, el("strong", {}, "@maplibre/maplibre-gl-leaflet 0.0.22"), " (ISC): renders the muted brand OpenFreeMap vector style inside Leaflet."),
          el("li", {}, el("strong", {}, "OpenFreeMap and OpenMapTiles"), ": keyless vector tiles and map fonts."),
          el("li", {}, el("strong", {}, "OpenStreetMap contributors"), " (ODbL): road network, parks, waterways, and landmarks."),
          el("li", {}, el("strong", {}, "CARTO Basemaps"), ": muted raster fallback tiles when WebGL is disabled."),
          el("li", {}, el("strong", {}, "AWS Open Data / Mapzen Terrain Tiles"), ": Terrarium elevation DEM tiles for Margalla Hills relief.")
        ),
        el("h2", {}, "Typography (SIL OFL 1.1)"),
        el(
          "ul",
          { style: "margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;" },
          el("li", {}, el("strong", {}, "Barlow Condensed"), ": sentence-case display headings and wordmark."),
          el("li", {}, el("strong", {}, "Barlow"), ": UI labels, form controls, and body copy."),
          el("li", {}, el("strong", {}, "Courier Prime"), ": PKT clock, case tickets, coordinates, and map legend tags."),
          el("li", {}, el("strong", {}, "Noto Nastaliq Urdu"), ": Urdu RTL intake and live transcript.")
        ),
        el("h2", {}, "Original artwork and training data"),
        el("p", {}, "The Nida-Grid square cross/node emblem and all minimal map/unit SVG glyphs are original vector artwork created for this project. Local landmark coordinates in web/data/gazetteer.json are verified against OpenStreetMap for training demonstration.")
      );
    } else if (route === "privacy") {
      panel.append(
        el("p", {}, "Nida-Grid is a demonstration and training prototype. Do not enter real personal phone numbers, medical records, or real-life emergency reports."),
        el("p", {}, "In-app calls stream audio while you hold to speak. Voice reports are recorded in your browser for preview and sent when you submit them. Your language, motion, and view preferences are stored in this browser."),
        el("p", {}, "Live device location is optional. The assigned desk can see the caller and crew positions while they are shared, and the original caller can see the assigned crew. The last position expires after updates stop."),
        el("p", {}, "Scoped tracking links show case status, the scene pin, and assigned unit progress. The server omits transcripts, audit events, and live GPS coordinates from those links.")
      );
    } else {
      panel.append(
        el("p", {}, "Training demo only. Fictional rosters and simulated notifications. Not an operational emergency line."),
        el("p", {}, "Nida-Grid is not connected to Punjab Rescue 1122, Islamabad emergency services, WhatsApp, or Meta. All dispatch rosters, dispatch receipts, and WhatsApp previews are simulated for training and hackathon evaluation."),
        el("p", {}, "If you are experiencing a real life-threatening emergency in Pakistan, dial 1122 immediately."),
        el("p", {}, "AI-extracted incident facts and suggested units require explicit human dispatcher review and approval before any demo unit is assigned.")
      );
    }

    const head = el("div", { style: "margin-bottom:18px;" }, el("h1", { className: "page-title" }, headingText));
    const main = el("main", { className: "page-container page-container-narrow", id: "main-content", tabindex: "-1" }, head, panel);
    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);
  }

  draw();
  return {
    destroy() {
      if (shellHandle) shellHandle.destroy();
    },
  };
}
