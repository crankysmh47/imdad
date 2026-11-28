/**
 * 2D Leaflet fallback map for the Nida-Grid dispatcher workstation (Section E5 / D.3c).
 * Uses initBrandLeafletMap so the 2D fallback matches the exact muted cream/sage/water/tan
 * visual style of the original maps, along with shared coordinate rulers, SVG markers,
 * callout, route rendering, and animated unit motion.
 */

import { el, buildSimulatedRoute, formatCoord, formatEta, bearingDeg } from "../core/utils.js";
import { icon, iconForCapability } from "../core/icons.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";

export const DESK_CENTERS = {
  rawalpindi: { center: [73.067, 33.6247], zoom: 12.2 },
  islamabad: { center: [73.0695, 33.6991], zoom: 12.2 },
  overview: { center: [73.072, 33.664], zoom: 10.6 },
};

const TWIN_CITIES_BOUNDS = [
  [33.44, 72.78],
  [33.86, 73.36],
];

export function createMarkerNode({ kind, unitId = "", capability = "ambulance", eta = null, status = "available", selected = false, recommended = false, callout = null, onClick = null, ripple = false }) {
  const wrap = el("button", {
    type: "button",
    className: `ng-marker-btn ${selected || recommended ? "is-active-unit" : ""}`.trim(),
    "aria-label": kind === "incident" ? `Incident ${callout?.place || ""}` : kind === "witness" ? "Witness location" : `Unit ${unitId}`,
    onClick: (evt) => {
      evt.stopPropagation();
      if (onClick) onClick();
    },
  });

  if (kind === "incident") {
    wrap.append(
      el("span", { className: `ng-pin-ripple r1 ${ripple ? "is-running" : ""}` }),
      el("span", { className: `ng-pin-ripple r2 ${ripple ? "is-running" : ""}` }),
      el("span", { className: `ng-pin-ripple r3 ${ripple ? "is-running" : ""}` }),
      el("span", { className: "ng-pin-core" })
    );
    if (callout) {
      const card = el(
        "div",
        { className: "ng-callout" },
        el("div", { className: "ng-callout-type" }, callout.typeLabel || "Incident"),
        el("div", { className: "ng-callout-place" }, callout.place || formatCoord(callout.coords)),
        el(
          "div",
          { className: "ng-callout-meta mono" },
          el("span", {}, formatCoord(callout.coords, 4)),
          callout.confidence != null ? el("span", {}, `${Math.round(callout.confidence * 100)}%`) : el("span", {}, callout.sourceLabel || "")
        )
      );
      wrap.appendChild(card);
    }
  } else if (kind === "witness") {
    const badge = el("span", { className: "ng-unit-badge", style: "border-color:#163632;color:#163632;border-radius:50%;width:22px;height:22px;" }, icon("witness", { size: 13 }));
    wrap.appendChild(badge);
  } else if (kind === "localPin") {
    const badge = el("span", { className: "ng-unit-badge", style: "border-color:#CFA036;color:#132824;background:#F7EBCC;" }, icon("reticle", { size: 14 }));
    wrap.appendChild(badge);
  } else {
    const cls = ["ng-unit-badge"];
    if (status === "busy") cls.push("is-busy");
    if (recommended) cls.push("is-recommended");
    if (selected) cls.push("is-selected");
    const etaStr = formatEta(eta);
    if (etaStr) {
      wrap.appendChild(el("span", { className: "ng-unit-eta-tag" }, `${unitId} ${etaStr}`));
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
    useVector: false,
    localAtlas: true,
  });
  const map = brandHandle.map;
  const hasSize = () => containerEl.clientWidth > 0 && containerEl.clientHeight > 0;
  const canAnimate = () => hasSize() && !getReducedMotion();

  const markerLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  let movingMarker = null;
  let routeAnimRaf = null;
  let lastIncidentPin = null;
  let lastUnitPin = null;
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

  function stopRouteAnim() {
    if (routeAnimRaf !== null) {
      cancelAnimationFrame(routeAnimRaf);
      routeAnimRaf = null;
    }
    if (movingMarker) {
      routeLayer.removeLayer(movingMarker);
      movingMarker = null;
    }
  }

  function addDomMarker(coords, node) {
    const divIcon = L.divIcon({
      className: "",
      html: "",
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });
    const m = L.marker([coords[1], coords[0]], { icon: divIcon }).addTo(markerLayer);
    const elRoot = m.getElement();
    if (elRoot) {
      elRoot.appendChild(node);
    }
    return m;
  }

  function renderData({ incident = null, witnessPin = null, localPin = null, units = [], route = null, ripple = false }) {
    markerLayer.clearLayers();
    routeLayer.clearLayers();
    stopRouteAnim();

    lastIncidentPin = incident?.coords || localPin || null;
    lastUnitPin = null;

    if (route && Array.isArray(route.coords) && route.coords.length >= 2) {
      const latlngs = route.coords.map(([lng, lat]) => [lat, lng]);
      L.polyline(latlngs, { color: "#163632", weight: 6.5, opacity: 0.9 }).addTo(routeLayer);
      L.polyline(latlngs, {
        color: "#215E46",
        weight: 3.5,
        opacity: 0.95,
        dashArray: route.simulated ? "6 4" : undefined,
      }).addTo(routeLayer);

      const mid = latlngs[Math.floor(latlngs.length / 2)];
      if (mid && route.label) {
        L.tooltip({ permanent: true, direction: "top" })
          .setLatLng(mid)
          .setContent(route.label)
          .addTo(routeLayer);
      }

      if (route.animateUnit && !getReducedMotion()) {
        animateUnitAlong(route.coords, route.unit);
      }
    }

    for (const u of units) {
      if (!Array.isArray(u.start)) continue;
      if (u.selected || u.recommended) lastUnitPin = u.start;
      const node = createMarkerNode({
        kind: "unit",
        unitId: u.unit_id,
        capability: u.capability,
        eta: u.eta_seconds,
        status: u.busy ? "busy" : "available",
        selected: u.selected,
        recommended: u.recommended,
        onClick: () => onSelectUnit(u.unit_id),
      });
      addDomMarker(u.start, node);
    }

    if (Array.isArray(witnessPin)) {
      addDomMarker(witnessPin, createMarkerNode({ kind: "witness" }));
    }

    if (Array.isArray(localPin)) {
      addDomMarker(localPin, createMarkerNode({ kind: "localPin" }));
    }

    if (incident && Array.isArray(incident.coords)) {
      addDomMarker(
        incident.coords,
        createMarkerNode({
          kind: "incident",
          callout: incident,
          ripple: ripple && !getReducedMotion(),
        })
      );
    }
  }

  function animateUnitAlong(coords, unit) {
    if (!coords || coords.length < 2) return;
    const pts = coords.length === 2 ? buildSimulatedRoute(coords[0], coords[1], 36) : coords;
    const node = createMarkerNode({
      kind: "unit",
      unitId: unit?.unit_id || "",
      capability: unit?.capability || "ambulance",
      eta: unit?.eta_seconds,
      selected: true,
    });
    const divIcon = L.divIcon({ className: "", html: "", iconSize: [44, 44], iconAnchor: [22, 22] });
    movingMarker = L.marker([pts[0][1], pts[0][0]], { icon: divIcon }).addTo(routeLayer);
    const elRoot = movingMarker.getElement();
    if (elRoot) elRoot.appendChild(node);

    const durationMs = 7000;
    const startTs = performance.now();
    const travelledLine = L.polyline([[pts[0][1], pts[0][0]]], { color: "#E9B748", weight: 3.5, opacity: 0.95 }).addTo(routeLayer);

    function step(ts) {
      if (!movingMarker) return;
      const tNorm = Math.min(1, (ts - startTs) / durationMs);
      const eased = tNorm < 0.5 ? 2 * tNorm * tNorm : 1 - Math.pow(-2 * tNorm + 2, 2) / 2;
      const fIdx = eased * (pts.length - 1);
      const idx = Math.min(pts.length - 2, Math.floor(fIdx));
      const frac = fIdx - idx;
      const a = pts[idx];
      const b = pts[idx + 1];
      const curLng = a[0] + (b[0] - a[0]) * frac;
      const curLat = a[1] + (b[1] - a[1]) * frac;
      movingMarker.setLatLng([curLat, curLng]);

      const badge = node.querySelector(".ng-unit-badge");
      if (badge) {
        const ang = bearingDeg(a, b);
        badge.style.transform = `rotate(${Math.round(ang - 90)}deg)`;
      }

      const doneLatLngs = pts.slice(0, idx + 1).map(([lng, lat]) => [lat, lng]);
      doneLatLngs.push([curLat, curLng]);
      travelledLine.setLatLngs(doneLatLngs);

      if (tNorm < 1) {
        routeAnimRaf = requestAnimationFrame(step);
      } else {
        routeAnimRaf = null;
      }
    }

    routeAnimRaf = requestAnimationFrame(step);
  }

  return {
    mode: "2d",
    renderData,
    stopMotion: () => map.stop(),
    flyToDesk(desk) {
      const cfg = DESK_CENTERS[desk] || DESK_CENTERS.rawalpindi;
      if (!canAnimate()) {
        map.setView([cfg.center[1], cfg.center[0]], Math.round(cfg.zoom), { animate: false });
      } else {
        map.flyTo([cfg.center[1], cfg.center[0]], Math.round(cfg.zoom), { duration: 0.7 });
      }
    },
    flyOverview() {
      const cfg = DESK_CENTERS.overview;
      if (!canAnimate()) map.setView([cfg.center[1], cfg.center[0]], 11, { animate: false });
      else map.flyTo([cfg.center[1], cfg.center[0]], 11, { duration: 0.7 });
    },
    flyLock(coords) {
      if (!Array.isArray(coords)) return;
      if (!canAnimate()) {
        map.setView([coords[1], coords[0]], 15, { animate: false });
      } else {
        map.flyTo([coords[1], coords[0]], 15, { duration: 0.9 });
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
      stopRouteAnim();
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      brandHandle.destroy();
    },
  };
}
