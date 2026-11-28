import { getState, subscribe } from "./store.js";

export function createMapMotion(map) {
  const L = window.L;
  const routes = new Map();
  const markers = new Map();
  const routeLayer = L.layerGroup().addTo(map);
  const markerLayer = L.layerGroup().addTo(map);
  const canAnimate = () => !getState().reducedMotion && !document.hidden;

  function removeRoute(entry) {
    entry.layers.forEach((layer) => routeLayer.removeLayer(layer));
  }

  function syncRoutes(items) {
    const ids = new Set(items.map((item) => item.id));
    for (const [id, entry] of routes) {
      if (!ids.has(id)) {
        removeRoute(entry);
        routes.delete(id);
      }
    }
    for (const item of items) {
      const { id, coords, simulated, label, outline = false } = item;
      if (!coords || coords.length < 2) continue;
      const key = JSON.stringify([coords, simulated, label, outline]);
      const previous = routes.get(id);
      if (previous?.key === key) continue;
      if (previous) removeRoute(previous);
      const latLngs = coords.map(([lng, lat]) => [lat, lng]);
      const layers = [];
      const draw = (options) => {
        const layer = L.polyline(latLngs, { interactive: false, ...options }).addTo(routeLayer);
        layers.push(layer);
        return layer;
      };
      const animate = canAnimate();
      if (outline) draw({ className: "route-backdrop", weight: 8, opacity: 0.22 });
      const ink = draw({
        className: animate ? "route-ink route-ink-enter" : "route-ink",
        weight: outline ? 4 : 3.5,
        opacity: 0.95,
        dashArray: simulated ? "6 5" : undefined,
      });
      if (label) {
        layers.push(L.tooltip({ permanent: true, direction: "top", className: "map-route-label" })
          .setLatLng(latLngs[Math.floor(latLngs.length / 2)]).setContent(document.createTextNode(label))
          .addTo(routeLayer));
      }
      let trace = null;
      if (animate) {
        trace = draw({ className: "route-trace", weight: 4.5 });
        const path = trace.getElement();
        if (path) {
          path.setAttribute("pathLength", "1");
          path.addEventListener("animationend", () => routeLayer.removeLayer(trace), { once: true });
        } else routeLayer.removeLayer(trace);
      }
      routes.set(id, { key, layers, ink, trace });
    }
  }

  function stopMarker(entry) {
    if (entry.frame != null) cancelAnimationFrame(entry.frame);
    entry.frame = null;
  }

  function syncMarkers(items) {
    const ids = new Set(items.map((item) => item.id));
    for (const [id, entry] of markers) {
      if (!ids.has(id)) {
        stopMarker(entry);
        markerLayer.removeLayer(entry.layer);
        markers.delete(id);
      }
    }
    for (const { id, point, style, create, live = false } of items) {
      const target = L.latLng(point[1], point[0]);
      let entry = markers.get(id);
      if (!entry || entry.style !== style) {
        if (entry) {
          stopMarker(entry);
          markerLayer.removeLayer(entry.layer);
        }
        const layer = create(target, entry?.style);
        if (!markerLayer.hasLayer(layer)) markerLayer.addLayer(layer);
        // Attach UI to an icon after Leaflet puts the icon in the document.
        entry = { layer, style, live, target, frame: null };
        markers.set(id, entry);
        continue;
      }
      if (entry.target.equals(target)) {
        entry.live = live;
        continue;
      }
      const from = entry.layer.getLatLng();
      const interpolate = live && entry.live && canAnimate() && map.distance(from, target) < 3000;
      stopMarker(entry);
      entry.target = target;
      entry.live = live;
      if (!interpolate) {
        entry.layer.setLatLng(target);
        continue;
      }
      const start = performance.now();
      const step = (now) => {
        const progress = Math.min(1, (now - start) / 340);
        if (progress >= 1 || !canAnimate()) {
          entry.layer.setLatLng(target);
          entry.frame = null;
          return;
        }
        const eased = 1 - (1 - progress) ** 3;
        entry.layer.setLatLng([
          from.lat + (target.lat - from.lat) * eased,
          from.lng + (target.lng - from.lng) * eased,
        ]);
        entry.frame = requestAnimationFrame(step);
      };
      entry.frame = requestAnimationFrame(step);
    }
  }

  function stop() {
    for (const entry of markers.values()) {
      if (entry.frame == null) continue;
      stopMarker(entry);
      entry.layer.setLatLng(entry.target);
    }
    for (const route of routes.values()) {
      if (route.trace) routeLayer.removeLayer(route.trace);
      route.ink.getElement()?.classList.remove("route-ink-enter");
    }
  }

  const unsubscribe = subscribe((state, topic) => {
    if (topic === "prefs" && state.reducedMotion) stop();
  });

  return {
    syncRoutes,
    syncMarkers,
    stop,
    destroy() {
      unsubscribe();
      markers.forEach(stopMarker);
      markers.clear();
      routes.clear();
      map.removeLayer(markerLayer);
      map.removeLayer(routeLayer);
    },
  };
}
