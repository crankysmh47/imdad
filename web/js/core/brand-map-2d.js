/**
 * Shared muted brand Leaflet 2D map initializer for Landing, Civilian, Crew, and 2D Fallback.
 * Renders the cream/sage/blue-grey/tan OpenFreeMap vector look via @maplibre/maplibre-gl-leaflet
 * when WebGL is available, with the bundled Twin Cities atlas as a fallback.
 * Guards teardown and pending timers strictly so fast route transitions produce zero Leaflet errors.
 */

import { t } from "./i18n.js";
import { icon } from "./icons.js";

export function showTwinCities(map) {
  map.stop();
  map.setView([33.675, 73.067], 12, { animate: false });
}

let leafletVectorLoadPromise = null;
let brand2dStylePromise = null;

function getBrand2dStyle() {
  if (!brand2dStylePromise) {
    brand2dStylePromise = fetch("/data/map-style-brand-2d.json").then((r) => (r.ok ? r.json() : null));
  }
  return brand2dStylePromise;
}

function canUseWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_lose_context");
    if (ext) ext.loseContext();
    return true;
  } catch {
    return false;
  }
}

function loadScriptOnce(src, isReady) {
  if (isReady()) return Promise.resolve();
  const existing = document.querySelector(`script[src="${src}"]`);
  if (existing) {
    return new Promise((resolve, reject) => {
      if (isReady()) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function ensureLeafletMapLibrePlugin() {
  if (window.L && typeof window.L.maplibreGL === "function" && window.maplibregl) {
    return true;
  }
  if (leafletVectorLoadPromise) return leafletVectorLoadPromise;

  leafletVectorLoadPromise = (async () => {
    if (!document.querySelector('link[data-vendor="maplibre"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/vendor/maplibre/maplibre-gl.css";
      link.dataset.vendor = "maplibre";
      document.head.appendChild(link);
    }
    await loadScriptOnce("/vendor/maplibre/maplibre-gl.js", () => Boolean(window.maplibregl));
    await loadScriptOnce(
      "/vendor/maplibre-gl-leaflet/leaflet-maplibre-gl.js",
      () => Boolean(window.L && typeof window.L.maplibreGL === "function")
    );
    return Boolean(window.L && typeof window.L.maplibreGL === "function" && window.maplibregl);
  })();

  return leafletVectorLoadPromise;
}

export function initBrandLeafletMap(
  containerEl,
  {
    center = [33.66444, 73.08694],
    zoom = 13,
    minZoom = 10,
    maxZoom = 18,
    zoomControl = true,
    scaleControl = true,
    attributionControl = true,
    interactive = true,
    maxBounds = null,
  } = {}
) {
  const L = window.L;
  if (!L) throw new Error("Leaflet not loaded");

  let destroyed = false;
  let resizeTimer = null;
  let baseLayer = null;
  let glMap = null;
  let fetchedStyleJson = null;

  containerEl.classList.add("brand-leaflet-host");

  const map = L.map(containerEl, {
    center,
    zoom,
    minZoom,
    maxZoom,
    zoomControl,
    attributionControl,
    zoomAnimation: false,
    fadeAnimation: false,
    dragging: interactive,
    scrollWheelZoom: interactive,
    doubleClickZoom: interactive,
    boxZoom: interactive,
    keyboard: interactive,
    ...(maxBounds ? { maxBounds } : {}),
  });

  if (attributionControl && map.attributionControl) {
    map.attributionControl.setPrefix(false);
  }

  if (scaleControl) {
    L.control.scale({ imperial: false, metric: true, position: "bottomleft" }).addTo(map);
  }

  if (interactive && zoomControl) {
    const home = new L.Control({ position: "topleft" });
    home.onAdd = () => {
      const box = L.DomUtil.create("div", "leaflet-bar map-home-control");
      const button = L.DomUtil.create("button", "", box);
      button.type = "button";
      button.title = t("mapReturnArea");
      button.setAttribute("aria-label", t("mapReturnArea"));
      button.append(icon("fitBounds", { size: 16 }));
      button.addEventListener("click", () => showTwinCities(map));
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
      return box;
    };
    home.addTo(map);
  }

  map.createPane("localAtlas").style.zIndex = "350";
  const atlas = L.imageOverlay("/maps/twincities-low.webp", [
    [33.54139, 72.90527], [33.79741, 73.25684],
  ], {
    interactive: false,
    pane: "localAtlas",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> &middot; <a href="/maps/CREDITS.md">Bundled atlas</a>',
  }).addTo(map);
  const showAtlas = (show) => {
    if (destroyed || show === map.hasLayer(atlas)) return;
    if (show) atlas.addTo(map);
    else map.removeLayer(atlas);
  };

  const restoreAtlas = () => {
    if (destroyed) return;
    if (baseLayer && map.hasLayer(baseLayer)) map.removeLayer(baseLayer);
    baseLayer = null;
    glMap = null;
    showAtlas(true);
  };

  if (canUseWebGL()) {
    Promise.all([
      ensureLeafletMapLibrePlugin(),
      getBrand2dStyle(),
    ])
      .then(([ok, styleObj]) => {
        if (destroyed || !map._container || !containerEl.isConnected) return;
        if (!ok || !styleObj) {
          restoreAtlas();
          return;
        }
        fetchedStyleJson = styleObj;
        try {
          const glLayer = L.maplibreGL({
            style: fetchedStyleJson,
            interactive: false,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> &middot; <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>',
          });
          // Guard leaflet-maplibre-gl _update against detached map panes during route transitions
          const origUpdate = glLayer._update?.bind(glLayer);
          if (origUpdate) {
            glLayer._update = (...args) => {
              if (destroyed || !map._mapPane || !map._container?.isConnected) return;
              try {
                return origUpdate(...args);
              } catch {
                // ignore detached pane frame
              }
            };
          }
          glLayer.addTo(map);
          baseLayer = glLayer;
          glMap = glLayer.getMaplibreMap?.() || null;
          if (glMap) {
            let errCount = 0;
            glMap.once("idle", () => {
              if (!errCount && baseLayer === glLayer) showAtlas(false);
            });
            glMap.on("error", () => {
              errCount += 1;
              if (baseLayer !== glLayer || destroyed) return;
              showAtlas(true);
              if (errCount >= 3) restoreAtlas();
            });
          }
          resizeTimer = setTimeout(() => {
            if (!destroyed && map._mapPane && containerEl.isConnected) {
              map.invalidateSize(false);
            }
          }, 60);
        } catch {
          restoreAtlas();
        }
      })
      .catch(() => {
        if (!destroyed) restoreAtlas();
      });
  }

  return {
    map,
    destroy() {
      destroyed = true;
      if (resizeTimer) {
        clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (baseLayer && map.hasLayer(baseLayer)) {
        try {
          map.removeLayer(baseLayer);
        } catch {
          // ignore
        }
      }
      baseLayer = null;
      glMap = null;
      try {
        map.off();
        map.remove();
      } catch {
        // ignore
      }
    },
  };
}
