/**
 * Shared muted brand Leaflet 2D map initializer for Landing, Civilian, Crew, and 2D Fallback.
 * Renders the cream/sage/blue-grey/tan OpenFreeMap vector look via @maplibre/maplibre-gl-leaflet
 * when WebGL is available, falling back automatically to warm-muted Carto/OSM raster tiles.
 * Guards teardown and pending timers strictly so fast route transitions produce zero Leaflet errors.
 */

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
    localAtlas = false,
    useVector = true,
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

  if (localAtlas) map.createPane("localAtlas").style.zIndex = "350";
  const atlas = localAtlas ? L.imageOverlay("/maps/twincities-low.webp", [
    [33.54139, 72.90527], [33.79741, 73.25684],
  ], {
    interactive: false,
    pane: "localAtlas",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> &middot; <a href="/maps/CREDITS.md">Bundled atlas</a>',
  }).addTo(map) : null;
  const showAtlas = (show) => {
    if (!atlas || destroyed || show === map.hasLayer(atlas)) return;
    if (show) atlas.addTo(map);
    else map.removeLayer(atlas);
  };

  const attachRasterFallback = () => {
    if (destroyed || !map._container) return;
    if (baseLayer && map.hasLayer(baseLayer)) {
      try {
        map.removeLayer(baseLayer);
      } catch {
        // ignore
      }
    }
    containerEl.classList.add("brand-raster-muted");
    const raster = L.tileLayer("https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> &middot; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    });
    if (atlas) {
      let failedTile = false;
      raster.on("loading", () => { failedTile = false; });
      raster.on("tileerror", () => { failedTile = true; showAtlas(true); });
      raster.on("load", () => { if (!failedTile) showAtlas(false); });
    }
    baseLayer = raster.addTo(map);
  };

  if (useVector && canUseWebGL()) {
    Promise.all([
      ensureLeafletMapLibrePlugin(),
      getBrand2dStyle(),
    ])
      .then(([ok, styleObj]) => {
        if (destroyed || !map._container || !containerEl.isConnected) return;
        if (!ok || !styleObj) {
          attachRasterFallback();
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
              if (errCount >= 3) attachRasterFallback();
            });
          }
          resizeTimer = setTimeout(() => {
            if (!destroyed && map._mapPane && containerEl.isConnected) {
              map.invalidateSize(false);
            }
          }, 60);
        } catch {
          attachRasterFallback();
        }
      })
      .catch(() => {
        if (!destroyed) attachRasterFallback();
      });
  } else {
    attachRasterFallback();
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
