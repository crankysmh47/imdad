/**
 * 2D Leaflet fallback map for the Imdad dispatcher workstation (Section E5 / D.3c).
 * Uses initBrandLeafletMap so the 2D fallback matches the exact muted cream/sage/water/tan
 * visual style of the original maps, with coordinate rulers, map markers and route rendering.
 */

import { el, formatCoord, formatEta } from "../core/utils.js";
import { icon, iconForCapability } from "../core/icons.js";
import { createMapMotion } from "../core/map-motion.js";
import { initBrandLeafletMap, showTwinCities } from "../core/brand-map-2d.js";

export const DESK_CENTERS = {
  rawalpindi: { center: [73.067, 33.6247], zoom: 12.2 },
  islamabad: { center: [73.0695, 33.6991], zoom: 12.2 },
  overview: { center: [73.072, 33.664], zoom: 10.6 },
};

const TWIN_CITIES_BOUNDS = [
  [33.44, 72.78],
  [33.86, 73.36],
];

export function createMarkerNode({ kind, unitId = "", capability = "ambulance", eta = null, status = "available", selected = false, recommended = false, callout = null, onClick = null, ripple = false, live = false }) {
  const wrap = el("button", {
    type: "button",
    className: `imdad-marker-btn ${selected || recommended ? "is-active-unit" : ""}`.trim(),
    "aria-label": kind === "incident" ? `Incident ${callout?.place || ""}` : kind === "witness" ? "Witness location" : `Unit ${unitId}`,
    onClick: (evt) => {
      evt.stopPropagation();
      if (onClick) onClick();
    },
  });

  if (kind === "incident") {
    wrap.append(
      el("span", { className: `imdad-pin-ripple r1 ${ripple ? "is-running" : ""}` }),
      el("span", { className: ripple ? "imdad-pin-core motion-pin-drop" : "imdad-pin-core" })
    );
    if (callout) {
      const card = el(
        "div",
        { className: "imdad-callout" },
        el("div", { className: "imdad-callout-type" }, callout.typeLabel || "Incident"),
        el("div", { className: "imdad-callout-place" }, callout.place || formatCoord(callout.coords)),
        el(
          "div",
          { className: "imdad-callout-meta mono" },
          el("span", {}, formatCoord(callout.coords, 4)),
          callout.confidence != null ? el("span", {}, `${Math.round(callout.confidence * 100)}%`) : el("span", {}, callout.sourceLabel || "")
        )
      );
      wrap.appendChild(card);
    }
  } else if (kind === "witness") {
    const badge = el("span", { className: "imdad-unit-badge", style: "border-color:#163632;color:#163632;border-radius:50%;width:22px;height:22px;" }, icon("witness", { size: 13 }));
    wrap.appendChild(badge);
  } else if (kind === "localPin") {
    const badge = el("span", { className: "imdad-unit-badge", style: "border-color:#CFA036;color:#132824;background:#F7EBCC;" }, icon("reticle", { size: 14 }));
    wrap.appendChild(badge);
  } else {
    const cls = ["imdad-unit-badge"];
    if (live) cls.push("is-live");
    else if (status === "busy") cls.push("is-busy");
    if (recommended) cls.push("is-recommended");
    if (selected) cls.push("is-selected");
    const etaStr = formatEta(eta);
    if (etaStr) {
      wrap.appendChild(el("span", { className: "imdad-unit-eta-tag" }, `${unitId} ${etaStr}`));
    }
    wrap.appendChild(el("span", { className: cls.join(" ") }, icon(iconForCapability(capability), { size: 14 })));
  }

  return wrap;
}

export function createMapFallback2D({
  containerEl,
  chrome,
  getReducedMotion = () => false,
  onSelectUnit = () => {},
  onMapClick = () => {},
  noticeMessage = "",
} = {}) {
  const L = window.L;
  if (!L) {
    throw new Error("Leaflet library not loaded");
  }

  const brandHandle = initBrandLeafletMap(containerEl, {
    center: [33.664, 73.072],
    zoom: 12,
    minZoom: 10,
    maxZoom: 18,
    maxBounds: TWIN_CITIES_BOUNDS,
    zoomControl: false,
    scaleControl: false,
    attributionControl: true,
    interactive: true,
  });
  const map = brandHandle.map;
  const hasSize = () => containerEl.clientWidth > 0 && containerEl.clientHeight > 0;
  const canAnimate = () => hasSize() && !getReducedMotion();

  const motion = createMapMotion(map);
  let lastIncidentPin = null;
  let lastUnitPin = null;
  let sceneKey = "";
  let resizeObs = null;

  if (chrome) {
    if (noticeMessage) chrome.setNotice(noticeMessage);
  }

  function emitBounds() {
    if (!chrome) return;
    const b = map.getBounds();
    chrome.updateBounds({
      west: b.getWest(),
      east: b.getEast(),
      south: b.getSouth(),
      north: b.getNorth(),
      zoom: map.getZoom(),
    });
  }

  map.on("move zoom resize", emitBounds);
  map.on("mousemove", (evt) => {
    if (chrome && evt.latlng) {
      chrome.updateReadout([evt.latlng.lng, evt.latlng.lat]);
    }
  });
  map.on("click", (evt) => {
    if (evt.latlng) {
      onMapClick([Number(evt.latlng.lng.toFixed(5)), Number(evt.latlng.lat.toFixed(5))]);
    }
  });

  if (typeof ResizeObserver !== "undefined") {
    resizeObs = new ResizeObserver(() => {
      if (!containerEl.clientWidth || !containerEl.clientHeight) return;
      map.invalidateSize({ pan: false, debounceMoveend: true });
      emitBounds();
    });
    resizeObs.observe(containerEl);
  }

  emitBounds();

  function mapMarker(id, point, design, options, live = false) {
    return {
      id, point, style: JSON.stringify(design), live,
      create(position) {
        const marker = L.marker(position, { zIndexOffset: options.kind === "incident" ? 1000 : 0, icon: L.divIcon({ className: "", html: "", iconSize: [44, 44], iconAnchor: [22, 22] }) });
        marker.once("add", () => marker.getElement()?.appendChild(createMarkerNode(options)));
        return marker;
      },
    };
  }

  function renderData({ incident = null, witnessPin = null, localPin = null, units = [], route = null }) {
    lastIncidentPin = incident?.coords || localPin || null;
    lastUnitPin = route?.coords?.[0] || null;
    motion.syncRoutes(route ? [{ ...route, id: "selected", outline: true }] : []);

    const items = [];
    for (const unit of units) {
      if (!Array.isArray(unit.start)) continue;
      if (unit.selected || unit.recommended) lastUnitPin = unit.start;
      const live = unit.source === "gps";
      const options = {
        kind: "unit", unitId: unit.unit_id, capability: unit.capability, eta: unit.eta_seconds,
        status: unit.busy ? "busy" : "available", selected: Boolean(unit.selected), recommended: Boolean(unit.recommended),
        onClick: () => onSelectUnit(unit.unit_id), live,
      };
      items.push(mapMarker("unit:" + unit.unit_id, unit.start, options, options, live));
    }
    if (witnessPin) items.push(mapMarker("witness", witnessPin, "witness", { kind: "witness" }));
    if (localPin) items.push(mapMarker("draft", localPin, "draft", { kind: "localPin" }));
    if (incident) {
      const key = JSON.stringify([incident.caseId, incident.coords, incident.confirmed]);
      const pulse = key !== sceneKey && !getReducedMotion();
      sceneKey = key;
      items.push(mapMarker("scene", incident.coords, incident,
        { kind: "incident", callout: incident, ripple: pulse }));
    } else sceneKey = "";
    motion.syncMarkers(items);
  }

  return {
    mode: "2d",
    renderData,
    returnToArea: () => showTwinCities(map),
    stopMotion() { motion.stop(); map.stop(); },
    flyToDesk(desk) {
      const cfg = DESK_CENTERS[desk] || DESK_CENTERS.rawalpindi;
      if (!canAnimate()) {
        map.setView([cfg.center[1], cfg.center[0]], Math.round(cfg.zoom), { animate: false });
      } else {
        map.flyTo([cfg.center[1], cfg.center[0]], Math.round(cfg.zoom), { duration: 0.24 });
      }
    },
    flyOverview() {
      const cfg = DESK_CENTERS.overview;
      if (!canAnimate()) map.setView([cfg.center[1], cfg.center[0]], 11, { animate: false });
      else map.flyTo([cfg.center[1], cfg.center[0]], 11, { duration: 0.24 });
    },
    flyLock(coords) {
      if (!Array.isArray(coords)) return;
      if (!canAnimate()) {
        map.setView([coords[1], coords[0]], 15, { animate: false });
      } else {
        map.flyTo([coords[1], coords[0]], 15, { duration: 0.22 });
      }
    },
    fitIncidentAndUnit() {
      if (!hasSize()) return;
      const pts = [];
      if (lastIncidentPin) pts.push([lastIncidentPin[1], lastIncidentPin[0]]);
      if (lastUnitPin) pts.push([lastUnitPin[1], lastUnitPin[0]]);
      if (pts.length >= 2) {
        map.fitBounds(pts, { padding: [64, 64], maxZoom: 15, animate: !getReducedMotion() });
      } else if (pts.length === 1) {
        map.setView(pts[0], 15, { animate: !getReducedMotion() });
      }
    },
    zoomIn: () => map.zoomIn(),
    zoomOut: () => map.zoomOut(),
    resetNorth: () => {},
    project(coords) {
      if (!Array.isArray(coords)) return null;
      const pt = map.latLngToContainerPoint([coords[1], coords[0]]);
      return { x: pt.x, y: pt.y };
    },
    resize() {
      if (!containerEl.clientWidth || !containerEl.clientHeight) return;
      map.invalidateSize({ pan: false, debounceMoveend: true });
      emitBounds();
    },
    destroy() {
      motion.destroy();
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      brandHandle.destroy();
    },
  };
}
