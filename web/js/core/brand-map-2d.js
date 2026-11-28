/**
 * Shared muted brand Leaflet 2D map initializer for Landing, Civilian, Crew, and 2D Fallback.
 * Renders the cream/sage/blue-grey/tan OpenFreeMap vector look via @maplibre/maplibre-gl-leaflet
 * when WebGL is available, falling back automatically to warm-muted Carto/OSM raster tiles
 * so every 2D and 3D map matches the original screenshots without external API keys.
 */

let leafletVectorLoadPromise = null;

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

function loadScriptOnce(src, selector) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(selector);
    if (existing && existing.dataset.loaded === "true") {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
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
    if (!window.maplibregl) {
      await loadScriptOnce("/vendor/maplibre/maplibre-gl.js", 'script[src="/vendor/maplibre/maplibre-gl.js"]');
    }
    if (!window.L || typeof window.L.maplibreGL !== "function") {
      await loadScriptOnce(
        "/vendor/maplibre-gl-leaflet/leaflet-maplibre-gl.js",
        'script[src="/vendor/maplibre-gl-leaflet/leaflet-maplibre-gl.js"]'
      );
    }
    return Boolean(window.L && typeof window.L.maplibreGL === "function" && window.maplibregl);
  })();

  return leafletVectorLoadPromise;
}

/**
 * Create a Leaflet 2D map styled identically to the original Nida-Grid screenshots.
 * @returns {{ map: any, destroy: () => void }}
 */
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
  containerEl.classList.add("brand-leaflet-host");

  const map = L.map(containerEl, {
    center,
    zoom,
    minZoom,
    maxZoom,
    zoomControl,
    attributionControl,
    dragging: interactive,
    scrollWheelZoom: interactive,
    doubleClickZoom: interactive,
    boxZoom: interactive,
    keyboard: interactive,
    ...(maxBounds ? { maxBounds } : {}),
  });

  if (scaleControl) {
    L.control.scale({ imperial: false, metric: true, position: "bottomleft" }).addTo(map);
  }

  let baseLayer = null;

  const attachRasterFallback = () => {
    if (destroyed) return;
    if (baseLayer && map.hasLayer(baseLayer)) {
      map.removeLayer(baseLayer);
    }
    containerEl.classList.add("brand-raster-muted");
    baseLayer = L.tileLayer("https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> &middot; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    }).addTo(map);
  };

  if (canUseWebGL()) {
    ensureLeafletMapLibrePlugin()
      .then((ok) => {
        if (destroyed) return;
        if (!ok) {
          attachRasterFallback();
          return;
        }
        try {
          const glLayer = L.maplibreGL({
            style: "/data/map-style-brand-2d.json",
            interactive: false,
          }).addTo(map);
          baseLayer = glLayer;
          const glMap = glLayer.getMaplibreMap?.();
          if (glMap) {
            let errCount = 0;
            glMap.on("error", () => {
              errCount += 1;
              if (errCount >= 3) attachRasterFallback();
            });
          }
          // Ensure proper sizing after vector canvas mounts
          setTimeout(() => !destroyed && map.invalidateSize(false), 60);
        } catch {
          attachRasterFallback();
        }
      })
      .catch(() => attachRasterFallback());
  } else {
    attachRasterFallback();
  }

  return {
    map,
    destroy() {
      destroyed = true;
      try {
        map.off();
        map.remove();
      } catch {
        // ignore
      }
    },
  };
}
