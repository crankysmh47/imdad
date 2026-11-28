/**
 * 3D MapLibre GL JS map for the Nida-Grid dispatcher workstation (Section E5).
 * Lazy-loaded ONLY when dispatcher view opens. Uses local /data/map-style-ops.json
 * (OpenFreeMap OpenMapTiles vector tiles + glyphs), 3D fill-extrusion buildings,
 * AWS/Mapzen Terrarium raster-dem + hillshade with graceful flat fallback, and
 * automatic 2D Leaflet fallback when WebGL is missing, context is lost, style fails,
 * or device hardware is constrained.
 */

import { buildSimulatedRoute, bearingDeg } from "../core/utils.js";
import { t } from "../core/i18n.js";
import { DESK_CENTERS, createMarkerNode } from "./map-fallback-2d.js";

const TWIN_CITIES_MAX_BOUNDS = [
  [72.78, 33.44],
  [73.36, 33.86],
];

const TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

let maplibreLoadPromise = null;

export function detectWebGLSupport() {
  try {
    if (typeof navigator !== "undefined" && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) {
      return { supported: false, reason: "low_cpu" };
    }
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return { supported: false, reason: "no_webgl" };
    const loseExt = gl.getExtension("WEBGL_lose_context");
    if (loseExt) loseExt.loseContext();
    return { supported: true, reason: "ok" };
  } catch {
    return { supported: false, reason: "error" };
  }
}

export function loadMapLibreAssets() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (maplibreLoadPromise) return maplibreLoadPromise;

  maplibreLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-vendor="maplibre"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/vendor/maplibre/maplibre-gl.css";
      link.dataset.vendor = "maplibre";
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = "/vendor/maplibre/maplibre-gl.js";
    script.async = true;
    script.onload = () => {
      if (window.maplibregl) resolve(window.maplibregl);
      else reject(new Error("MapLibre global missing after load"));
    };
    script.onerror = () => reject(new Error("Failed to load local MapLibre bundle"));
    document.head.appendChild(script);
  });

  return maplibreLoadPromise;
}

export async function createMap3D({
  containerEl,
  chrome,
  initialPitch3d = true,
  getReducedMotion = () => false,
  onSelectUnit = () => {},
  onMapClick = () => {},
  onFallback = () => {},
} = {}) {
  const maplibregl = await loadMapLibreAssets();
  const styleRes = await fetch("/data/map-style-brand-3d.json");
  if (!styleRes.ok) throw new Error("Failed to load local brand 3D map style");
  const styleJson = await styleRes.json();

  let pitch3d = Boolean(initialPitch3d);
  let destroyed = false;
  let loaded = false;
  let markers = [];
  let pendingData = null;
  let lastIncidentPin = null;
  let lastUnitPin = null;
  let routeAnimRaf = null;
  let movingMarker = null;
  let demAttached = false;
  let tileErrorCount = 0;
  let resizeObs = null;

  const map = new maplibregl.Map({
    container: containerEl,
    style: styleJson,
    center: DESK_CENTERS.rawalpindi.center,
    zoom: 12.2,
    minZoom: 9.5,
    maxZoom: 18,
    maxPitch: 70,
    pitch: pitch3d ? 55 : 0,
    bearing: pitch3d ? -14 : 0,
    maxBounds: TWIN_CITIES_MAX_BOUNDS,
    attributionControl: { compact: true },
  });

  if (chrome) {
    chrome.set3dButtonState(pitch3d, false);
    chrome.setNotice("");
  }

  function emitBounds() {
    if (!chrome || destroyed) return;
    const b = map.getBounds();
    chrome.updateBounds({
      west: b.getWest(),
      east: b.getEast(),
      south: b.getSouth(),
      north: b.getNorth(),
      zoom: map.getZoom(),
    });
  }

  function attachTerrainAndRouteLayers() {
    if (destroyed) return;

    // 1. Optional Terrarium DEM for Margalla Hills relief (non-fatal if tile host fails)
    try {
      if (!map.getSource("nida-dem")) {
        map.addSource("nida-dem", {
          type: "raster-dem",
          tiles: [TERRARIUM_URL],
          encoding: "terrarium",
          tileSize: 256,
          maxzoom: 14,
          attribution: "Terrain tiles: AWS Open Data / Mapzen",
        });
        map.addLayer(
          {
            id: "nida-hillshade",
            type: "hillshade",
            source: "nida-dem",
            paint: {
              "hillshade-shadow-color": "#A3AC9A",
              "hillshade-highlight-color": "#FBFBF3",
              "hillshade-accent-color": "#C7D1B6",
              "hillshade-exaggeration": 0.24,
            },
          },
          "water"
        );
        if (pitch3d) {
          map.setTerrain({ source: "nida-dem", exaggeration: 1.2 });
        }
        demAttached = true;
      }
    } catch {
      disableTerrainGracefully();
    }

    // 2. Route GeoJSON sources & layers (dark green casing + safe green + travelled amber)
    if (!map.getSource("nida-route")) {
      map.addSource("nida-route", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addSource("nida-route-done", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "nida-route-casing",
        type: "line",
        source: "nida-route",
        layout: { "line-cap": "butt", "line-join": "miter" },
        paint: { "line-color": "#163632", "line-width": 7, "line-opacity": 0.92 },
      });
      map.addLayer({
        id: "nida-route-line",
        type: "line",
        source: "nida-route",
        layout: { "line-cap": "butt", "line-join": "miter" },
        paint: { "line-color": "#215E46", "line-width": 3.5, "line-opacity": 0.96 },
      });
      map.addLayer({
        id: "nida-route-done-line",
        type: "line",
        source: "nida-route-done",
        layout: { "line-cap": "butt", "line-join": "miter" },
        paint: { "line-color": "#E9B748", "line-width": 3.8, "line-opacity": 0.95 },
      });
    }
  }

  function disableTerrainGracefully() {
    if (destroyed) return;
    demAttached = false;
    try {
      map.setTerrain(null);
      if (map.getLayer("nida-hillshade")) map.removeLayer("nida-hillshade");
      if (map.getSource("nida-dem")) map.removeSource("nida-dem");
    } catch {
      // ignore
    }
    if (chrome) chrome.setNotice(t("mapDemFailedNotice"));
  }

  map.on("load", () => {
    if (destroyed) return;
    loaded = true;
    attachTerrainAndRouteLayers();
    emitBounds();
    if (pendingData) {
      const d = pendingData;
      pendingData = null;
      renderData(d);
    }
  });

  map.on("error", (evt) => {
    if (destroyed) return;
    const srcId = evt?.sourceId || "";
    const msg = String(evt?.error?.message || "");
    if (srcId === "nida-dem" || msg.includes("terrarium") || msg.includes("elevation-tiles")) {
      disableTerrainGracefully();
      return;
    }
    if (srcId === "openmaptiles" || msg.includes("openfreemap")) {
      tileErrorCount += 1;
      if (tileErrorCount >= 4) {
        onFallback("tile_error", t("mapTileFailedNotice"));
      }
    }
  });

  const canvasEl = map.getCanvas();
  const onContextLost = (evt) => {
    evt.preventDefault();
    if (!destroyed) {
      onFallback("webglcontextlost", t("mapFallbackNotice"));
    }
  };
  canvasEl.addEventListener("webglcontextlost", onContextLost);

  map.on("move", emitBounds);
  map.on("zoom", emitBounds);
  map.on("mousemove", (evt) => {
    if (chrome && evt.lngLat) {
      chrome.updateReadout([evt.lngLat.lng, evt.lngLat.lat]);
    }
  });
  map.on("click", (evt) => {
    if (evt.lngLat) {
      onMapClick([Number(evt.lngLat.lng.toFixed(5)), Number(evt.lngLat.lat.toFixed(5))]);
    }
  });

  if (typeof ResizeObserver !== "undefined") {
    resizeObs = new ResizeObserver(() => {
      if (!destroyed) {
        map.resize();
        emitBounds();
      }
    });
    resizeObs.observe(containerEl);
  }

  function clearMarkers() {
    for (const m of markers) {
      try {
        m.remove();
      } catch {
        // ignore
      }
    }
    markers = [];
  }

  function stopRouteAnim() {
    if (routeAnimRaf !== null) {
      cancelAnimationFrame(routeAnimRaf);
      routeAnimRaf = null;
    }
    if (movingMarker) {
      try {
        movingMarker.remove();
      } catch {
        // ignore
      }
      movingMarker = null;
    }
  }

  function setRouteSource(sourceId, coords) {
    if (!loaded || destroyed) return;
    const src = map.getSource(sourceId);
    if (!src) return;
    const features =
      Array.isArray(coords) && coords.length >= 2
        ? [{ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} }]
        : [];
    src.setData({ type: "FeatureCollection", features });
  }

  function renderData(payload) {
    if (destroyed) return;
    if (!loaded) {
      pendingData = payload;
      return;
    }

    const { incident = null, witnessPin = null, localPin = null, units = [], route = null, ripple = false } = payload || {};
    clearMarkers();
    stopRouteAnim();

    lastIncidentPin = incident?.coords || localPin || null;
    lastUnitPin = null;

    if (route && Array.isArray(route.coords) && route.coords.length >= 2) {
      const pts = route.coords.length === 2 ? buildSimulatedRoute(route.coords[0], route.coords[1], 36) : route.coords;
      setRouteSource("nida-route", pts);
      setRouteSource("nida-route-done", []);
      if (map.getLayer("nida-route-line")) {
        map.setPaintProperty("nida-route-line", "line-dasharray", route.simulated ? [3, 2] : [1, 0]);
      }
      if (route.animateUnit && !getReducedMotion()) {
        animateUnitAlong(pts, route.unit);
      }
    } else {
      setRouteSource("nida-route", []);
      setRouteSource("nida-route-done", []);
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
      markers.push(new maplibregl.Marker({ element: node, anchor: "center" }).setLngLat(u.start).addTo(map));
    }

    if (Array.isArray(witnessPin)) {
      markers.push(new maplibregl.Marker({ element: createMarkerNode({ kind: "witness" }), anchor: "center" }).setLngLat(witnessPin).addTo(map));
    }

    if (Array.isArray(localPin)) {
      markers.push(new maplibregl.Marker({ element: createMarkerNode({ kind: "localPin" }), anchor: "center" }).setLngLat(localPin).addTo(map));
    }

    if (incident && Array.isArray(incident.coords)) {
      const node = createMarkerNode({
        kind: "incident",
        callout: incident,
        ripple: ripple && !getReducedMotion(),
      });
      markers.push(new maplibregl.Marker({ element: node, anchor: "center" }).setLngLat(incident.coords).addTo(map));
    }
  }

  function animateUnitAlong(pts, unit) {
    if (!pts || pts.length < 2 || destroyed) return;
    const node = createMarkerNode({
      kind: "unit",
      unitId: unit?.unit_id || "",
      capability: unit?.capability || "ambulance",
      eta: unit?.eta_seconds,
      selected: true,
    });
    movingMarker = new maplibregl.Marker({ element: node, anchor: "center" }).setLngLat(pts[0]).addTo(map);
    const durationMs = 7000;
    const startTs = performance.now();

    function step(ts) {
      if (destroyed || !movingMarker) return;
      const tNorm = Math.min(1, (ts - startTs) / durationMs);
      const eased = tNorm < 0.5 ? 2 * tNorm * tNorm : 1 - Math.pow(-2 * tNorm + 2, 2) / 2;
      const fIdx = eased * (pts.length - 1);
      const idx = Math.min(pts.length - 2, Math.floor(fIdx));
      const frac = fIdx - idx;
      const a = pts[idx];
      const b = pts[idx + 1];
      const cur = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
      movingMarker.setLngLat(cur);

      const badge = node.querySelector(".ng-unit-badge");
      if (badge) {
        badge.style.transform = `rotate(${Math.round(bearingDeg(a, b) - 90)}deg)`;
      }

      setRouteSource("nida-route-done", [...pts.slice(0, idx + 1), cur]);

      if (tNorm < 1) {
        routeAnimRaf = requestAnimationFrame(step);
      } else {
        routeAnimRaf = null;
      }
    }

    routeAnimRaf = requestAnimationFrame(step);
  }

  return {
    mode: "3d",
    renderData,
    stopMotion: () => map.stop(),
    flyToDesk(desk) {
      const cfg = DESK_CENTERS[desk] || DESK_CENTERS.rawalpindi;
      const opts = {
        center: cfg.center,
        zoom: cfg.zoom,
        pitch: pitch3d ? 55 : 0,
        bearing: pitch3d ? -14 : 0,
        duration: getReducedMotion() ? 0 : 900,
      };
      if (getReducedMotion()) map.jumpTo(opts);
      else map.flyTo(opts);
    },
    flyOverview() {
      const cfg = DESK_CENTERS.overview;
      const opts = {
        center: cfg.center,
        zoom: 10.6,
        pitch: pitch3d ? 45 : 0,
        bearing: pitch3d ? -8 : 0,
        duration: getReducedMotion() ? 0 : 750,
      };
      if (getReducedMotion()) map.jumpTo(opts);
      else map.easeTo(opts);
    },
    flyLock(coords) {
      if (!Array.isArray(coords)) return;
      const opts = {
        center: coords,
        zoom: 15.5,
        pitch: pitch3d ? 60 : 0,
        bearing: pitch3d ? 16 : 0,
        duration: getReducedMotion() ? 0 : 980,
      };
      if (getReducedMotion()) map.jumpTo(opts);
      else map.flyTo(opts);
    },
    fitIncidentAndUnit() {
      if (lastIncidentPin && lastUnitPin) {
        const minLng = Math.min(lastIncidentPin[0], lastUnitPin[0]);
        const maxLng = Math.max(lastIncidentPin[0], lastUnitPin[0]);
        const minLat = Math.min(lastIncidentPin[1], lastUnitPin[1]);
        const maxLat = Math.max(lastIncidentPin[1], lastUnitPin[1]);
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          {
            padding: 84,
            maxZoom: 15.4,
            pitch: pitch3d ? 55 : 0,
            duration: getReducedMotion() ? 0 : 800,
          }
        );
      } else if (lastIncidentPin) {
        const opts = { center: lastIncidentPin, zoom: 15.2, pitch: pitch3d ? 55 : 0, duration: getReducedMotion() ? 0 : 750 };
        if (getReducedMotion()) map.jumpTo(opts);
        else map.flyTo(opts);
      }
    },
    zoomIn: () => map.zoomIn({ duration: getReducedMotion() ? 0 : 200 }),
    zoomOut: () => map.zoomOut({ duration: getReducedMotion() ? 0 : 200 }),
    resetNorth: () => map.easeTo({ bearing: 0, duration: getReducedMotion() ? 0 : 320 }),
    togglePitch() {
      pitch3d = !pitch3d;
      if (chrome) chrome.set3dButtonState(pitch3d, false);
      if (demAttached) {
        try {
          map.setTerrain(pitch3d ? { source: "nida-dem", exaggeration: 1.2 } : null);
        } catch {
          // ignore
        }
      }
      map.easeTo({
        pitch: pitch3d ? 55 : 0,
        bearing: pitch3d ? -14 : 0,
        duration: getReducedMotion() ? 0 : 320,
      });
      return pitch3d;
    },
    project(coords) {
      if (!Array.isArray(coords) || destroyed) return null;
      const pt = map.project(coords);
      return { x: pt.x, y: pt.y };
    },
    resize() {
      if (!destroyed) {
        map.resize();
        emitBounds();
      }
    },
    destroy() {
      destroyed = true;
      stopRouteAnim();
      clearMarkers();
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      canvasEl.removeEventListener("webglcontextlost", onContextLost);
      try {
        map.remove();
      } catch {
        // ignore
      }
    },
  };
}
