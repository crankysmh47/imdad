import { mountMap, validPoint } from "./map.js";
import { incidentGlyph } from "./glyphs.js";

const centers = {
  rawalpindi: [73.067, 33.6247],
  islamabad: [73.0744, 33.7067],
};
const copy = {
  en: {
    fallback: "2D map · 3D view unavailable",
    loading: "Loading 3D street map",
    terrain: "Terrain unavailable · flat map",
    start: "Illustrative start",
    arrival: "Arrival reported",
    fit: "Fit incident and unit",
    north: "Reset north",
    in: "Zoom in",
    out: "Zoom out",
    scene: "Incident location",
    witness: "Witness location",
    liveCaller: "Live caller location",
    liveCrew: "Live crew location",
    suggestion: "Suggested scene",
    simulated: "Simulated route (training demo)",
    drive: "min estimated drive",
    reduce: "Reduce motion",
    flat: "2D",
    tilt: "3D",
  },
  ur: {
    fallback: "دو بعدی نقشہ · سہ بعدی منظر دستیاب نہیں",
    loading: "سہ بعدی نقشہ لوڈ ہو رہا ہے",
    terrain: "زمین کی بلندی دستیاب نہیں",
    start: "نمونہ ابتدائی مقام",
    arrival: "آمد کی اطلاع",
    fit: "واقعہ اور عملہ دکھائیں",
    north: "شمال کی سمت",
    in: "قریب کریں",
    out: "دور کریں",
    scene: "جائے وقوعہ",
    witness: "گواہ کا مقام",
    liveCaller: "کال کرنے والے کا موجودہ مقام",
    liveCrew: "عملے کا موجودہ مقام",
    suggestion: "مجوزہ مقام",
    simulated: "فرضی راستہ (تربیتی مظاہرہ)",
    drive: "منٹ تخمینی سفر",
    reduce: "حرکت کم کریں",
    flat: "دو بعدی",
    tilt: "سہ بعدی",
  },
};
const credit =
  '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> · <a href="https://maplibre.org/">MapLibre</a> · <a href="https://registry.opendata.aws/terrain-tiles/">Terrain: Mapzen / USGS / NOAA</a>';
let library;
function loadCss(href) {
  if (document.querySelector('link[href="' + href + '"]')) return;
  const node = document.createElement("link");
  node.rel = "stylesheet";
  node.href = href;
  document.head.append(node);
}
function loadLibrary() {
  library ||= new Promise((resolve, reject) => {
    if (window.maplibregl) return resolve(window.maplibregl);
    const script = document.createElement("script");
    script.src = "/vendor/maplibre/maplibre-gl.js";
    script.onload = () => resolve(window.maplibregl);
    script.onerror = () => {
      library = null;
      script.remove();
      reject(new Error("Map library unavailable"));
    };
    document.head.append(script);
  });
  return library;
}
function preference(key, fallback) {
  try {
    return localStorage.getItem("nida.dispatcher." + key) ?? fallback;
  } catch {
    return fallback;
  }
}
function remember(key, value) {
  try {
    localStorage.setItem("nida.dispatcher." + key, String(value));
  } catch {}
}
function same(a, b) {
  return (
    validPoint(a) &&
    validPoint(b) &&
    Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.0001
  );
}
function curved(start, end) {
  if (!validPoint(start) || !validPoint(end)) return [];
  const dx = end[0] - start[0],
    dy = end[1] - start[1];
  return Array.from({ length: 32 }, (_, index) => {
    const t = index / 31,
      arc = Math.sin(t * Math.PI) * 0.11;
    return [start[0] + dx * t - dy * arc, start[1] + dy * t + dx * arc];
  });
}
function lineFeature(coords, properties = {}) {
  return {
    type: "Feature",
    properties,
    geometry: { type: "LineString", coordinates: coords },
  };
}

/**
 * Dispatcher-only WebGL wrapper. The persistent Leaflet map remains available
 * beneath the 3D map and becomes visible on a renderer, vector or device failure.
 * All positions are supplied by the contract or explicit training suggestions.
 */
export function mountDispatcherMap(el, initial = {}) {
  loadCss("/vendor/maplibre/maplibre-gl.css");
  loadCss("/dispatcher-map.css");
  const backdrop = document.createElement("div");
  const viewport = document.createElement("div");
  const notice = document.createElement("div");
  const rulers = document.createElement("div");
  const controls = document.createElement("div");
  const callout = document.createElement("div");
  const cursor = document.createElement("output");
  backdrop.className = "dispatch-map-fallback";
  viewport.className = "dispatch-map-webgl";
  notice.className = "dispatch-map-notice";
  notice.setAttribute("role", "status");
  rulers.className = "dispatch-map-rulers";
  rulers.setAttribute("aria-hidden", "true");
  controls.className = "dispatch-map-controls";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Map controls");
  callout.className = "dispatch-map-callout";
  callout.hidden = true;
  cursor.className = "dispatch-map-coordinates";
  cursor.dir = "ltr";
  el.classList.add("dispatch-map-shell");
  el.append(backdrop, viewport, notice, rulers, controls, callout, cursor);
  const fallback = mountMap(backdrop, { ...initial, editable: false });
  let state = { ...initial };
  let words = copy[state.locale] || copy.en;
  let gl,
    ML,
    dead = false,
    ready = false,
    failed = false,
    terrainOff = false;
  let pendingLocate = null,
    locating = false;
  let markers = [],
    reticles = [],
    animation = 0,
    rulerFrame = 0,
    deadline,
    renderLast = 0;
  let cameraKey = "",
    dataKey = "",
    knownAssignments = new Set();
  let pitch = preference("pitch", "3d") === "2d" ? 0 : 55;
  const reduced = () =>
    Boolean(state.reducedMotion) ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const metrics = { frames: 0, duration: 0, slowFrames: 0, fps: 0 };
  const events = new AbortController();
  const listen = (node, event, fn) =>
    node.addEventListener(event, fn, { signal: events.signal });
  notice.textContent = words.loading;

  const buttons = {};
  for (const action of ["in", "out", "north", "pitch", "fit"]) {
    const node = document.createElement("button");
    node.type = "button";
    node.dataset.mapAction = action;
    buttons[action] = node;
    controls.append(node);
  }
  function labels() {
    words = copy[state.locale] || copy.en;
    buttons.in.textContent = "+";
    buttons.out.textContent = "−";
    buttons.north.textContent = "N";
    buttons.pitch.textContent = pitch ? words.flat : words.tilt;
    buttons.fit.textContent = "⌖";
    for (const name of ["in", "out", "north", "fit"])
      buttons[name].setAttribute("aria-label", words[name]);
    buttons.pitch.setAttribute("aria-label", pitch ? words.flat : words.tilt);
    el.setAttribute(
      "aria-label",
      state.locale === "ur"
        ? "راولپنڈی اور اسلام آباد کا سہ بعدی نقشہ"
        : "3D Rawalpindi and Islamabad map",
    );
  }
  labels();
  controls.onclick = (e) => {
    const action = e.target.closest("[data-map-action]")?.dataset.mapAction;
    if (!gl || !ready) return;
    const duration = reduced() ? 0 : 320;
    if (action === "in") gl.zoomIn({ duration });
    if (action === "out") gl.zoomOut({ duration });
    if (action === "north") gl.easeTo({ bearing: 0, duration });
    if (action === "pitch") {
      pitch = pitch ? 0 : 55;
      remember("pitch", pitch ? "3d" : "2d");
      gl.easeTo({ pitch, duration });
      labels();
    }
    if (action === "fit") fit();
  };
  function removeMarkers(list) {
    list.splice(0).forEach((marker) => marker.remove());
  }
  function stopAnimation() {
    cancelAnimationFrame(animation);
    animation = 0;
  }
  function switchToFallback(message) {
    if (dead) return;
    failed = true;
    ready = false;
    clearTimeout(deadline);
    stopAnimation();
    removeMarkers(markers);
    removeMarkers(reticles);
    const map = gl;
    gl = null;
    try {
      map?.remove();
    } catch {}
    viewport.hidden = true;
    controls.hidden = true;
    rulers.hidden = true;
    cursor.hidden = true;
    callout.hidden = true;
    backdrop.style.visibility = "visible";
    backdrop.removeAttribute("aria-hidden");
    notice.textContent = message || words.fallback;
    notice.hidden = false;
    el.dataset.renderer = "leaflet";
    fallback.update({ ...state, editable: false });
  }
  function drawRulers() {
    if (!gl || !ready || dead) return;
    const width = viewport.clientWidth,
      height = viewport.clientHeight;
    const nodes = [];
    for (let x = 90; x < width - 40; x += Math.max(90, (width - 120) / 3)) {
      const ll = gl.unproject([x, 20]);
      const span = document.createElement("span");
      span.textContent = ll.lng.toFixed(3) + "°E";
      span.style.insetInlineStart = x + "px";
      span.className = "dispatch-ruler-x";
      nodes.push(span);
    }
    for (let y = 110; y < height - 75; y += Math.max(90, (height - 160) / 3)) {
      const ll = gl.unproject([24, y]);
      const span = document.createElement("span");
      span.textContent = ll.lat.toFixed(3) + "°N";
      span.style.insetBlockStart = y + "px";
      span.className = "dispatch-ruler-y";
      nodes.push(span);
    }
    for (let i = 0; i < 4; i++) {
      const corner = document.createElement("i");
      corner.className = "dispatch-map-corner corner-" + i;
      nodes.push(corner);
    }
    rulers.replaceChildren(...nodes);
    const center = gl.getCenter();
    cursor.textContent =
      center.lat.toFixed(4) + "°N " + center.lng.toFixed(4) + "°E";
    positionCallout();
  }
  function requestRulers() {
    if (rulerFrame || dead) return;
    rulerFrame = requestAnimationFrame(() => {
      rulerFrame = 0;
      drawRulers();
    });
  }
  function positionCallout() {
    if (!gl || !ready) return;
    const point = state.pin || state.suggested?.point;
    if (!validPoint(point)) {
      callout.hidden = true;
      return;
    }
    const pos = gl.project(point),
      w = viewport.clientWidth,
      h = viewport.clientHeight;
    callout.hidden = pos.x < 0 || pos.y < 0 || pos.x > w || pos.y > h;
    const left = Math.max(52, Math.min(w - 190, pos.x + 22));
    const top = Math.max(55, Math.min(h - 105, pos.y - 75));
    callout.style.transform = "translate(" + left + "px," + top + "px)";
  }
  function pointMarker(
    point,
    kind,
    title,
    capability = "Other",
    eta = null,
    target = markers,
  ) {
    if (!ML || !gl || !validPoint(point)) return;
    const node = document.createElement("button");
    node.type = "button";
    node.className = "dispatch-3d-marker " + kind;
    node.setAttribute("aria-label", title);
    node.title = title;
    const family =
      capability === "ambulance"
        ? "Ambulance"
        : capability === "fire"
          ? "Fire"
          : capability === "rescue"
            ? "Rescue"
            : capability;
    node.innerHTML = incidentGlyph(family);
    if (eta) {
      const tag = document.createElement("span");
      tag.className = "dispatch-unit-eta";
      tag.textContent = eta;
      node.append(tag);
    }
    const marker = new ML.Marker({ element: node, anchor: "center" })
      .setLngLat(point)
      .addTo(gl);
    node.onclick = () => {
      if (kind === "scene") {
        callout.hidden = !callout.hidden;
        positionCallout();
      } else state.onSelectUnit?.(title.split(" · ")[0]);
    };
    target.push(marker);
    return marker;
  }
  function ripple(point, kind = "incident") {
    if (!gl || !ready || reduced() || !validPoint(point)) return;
    const node = document.createElement("div");
    node.className = "dispatch-3d-ripple " + kind;
    node.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) node.append(document.createElement("i"));
    const marker = new ML.Marker({ element: node }).setLngLat(point).addTo(gl);
    reticles.push(marker);
    node.addEventListener(
      "animationend",
      () => {
        marker.remove();
        const index = reticles.indexOf(marker);
        if (index >= 0) reticles.splice(index, 1);
      },
      { once: true },
    );
  }
  function fit() {
    if (!gl || !ready) return;
    const points = [
      state.pin,
      state.suggested?.point,
      state.witness,
      ...(state.assignments || []).flatMap((a) => [a.crew_gps?.point || a.start, a.pin]),
      state.selectedUnit?.start,
    ].filter(validPoint);
    const opts = {
      padding: { top: 85, bottom: 65, left: 65, right: 65 },
      maxZoom: 15.5,
      pitch,
      duration: reduced() ? 0 : 620,
    };
    if (points.length > 1) {
      const bounds = new ML.LngLatBounds(points[0], points[0]);
      points.slice(1).forEach((point) => bounds.extend(point));
      gl.fitBounds(bounds, opts);
    } else {
      gl.easeTo({
        center: points[0] || centers[state.desk] || centers.rawalpindi,
        zoom: points.length ? 15.3 : 11.5,
        pitch,
        bearing: points.length ? 16 : 8,
        duration: opts.duration,
      });
    }
  }
  function sourceData(name, data) {
    gl?.getSource(name)?.setData(data);
  }
  function renderOverlay() {
    if (!gl || !ready) return;
    const key = JSON.stringify([
      state.pin,
      state.witness,
      state.callerLive,
      state.suggested,
      state.assignments,
      state.candidates,
      state.selectedUnit,
      state.incidentType,
      state.place,
      state.locale,
    ]);
    if (key === dataKey) return;
    dataKey = key;
    stopAnimation();
    removeMarkers(markers);
    const assignments = state.assignments || [];
    const lines = [],
      simulations = [];
    const assignedIds = new Set(assignments.map((a) => a.unit_id));
    const occupied = [state.pin, state.witness]
      .filter(validPoint)
      .map((point) => gl.project(point));
    if (validPoint(state.pin))
      pointMarker(
        state.pin,
        "scene",
        words.scene,
        state.incidentType || "Rescue",
      );
    if (validPoint(state.witness))
      pointMarker(state.witness, "witness", state.callerLive ? words.liveCaller : words.witness, "Other");
    if (
      validPoint(state.suggested?.point) &&
      !same(state.suggested.point, state.pin)
    )
      pointMarker(
        state.suggested.point,
        "suggestion",
        state.suggested.name + " · " + words.suggestion,
        "Other",
      );
    for (const assignment of assignments) {
      const coords =
        assignment.route?.type === "LineString"
          ? assignment.route.coordinates.filter(validPoint)
          : curved(assignment.start, assignment.pin || state.pin);
      const simulated = assignment.source === "fixture" || !assignment.route;
      if (coords.length > 1)
        lines.push(
          lineFeature(coords, {
            simulated,
            travelled: ["arrived", "cleared"].includes(assignment.status),
          }),
        );
      const arrived = ["arrived", "cleared"].includes(assignment.status);
      const live = validPoint(assignment.crew_gps?.point);
      const point = live ? assignment.crew_gps.point : arrived ? assignment.pin : assignment.start;
      const drive =
        live || assignment.eta_seconds == null || arrived
          ? null
          : Math.ceil(assignment.eta_seconds / 60) + " " + words.drive;
      const marker = pointMarker(
        point,
        arrived ? "unit arrived" : "unit",
        assignment.unit_id + " · " + (live ? words.liveCrew : arrived ? words.arrival : words.start),
        assignment.capability,
        drive,
      );
      if (validPoint(point)) occupied.push(gl.project(point));
      if (!knownAssignments.has(assignment.assignment_id))
        ripple(assignment.start, "assignment");
      if (
        !live && state.demoMotion &&
        assignment.status === "en_route" &&
        marker &&
        coords.length > 1
      ) {
        marker.getElement().title =
          assignment.unit_id + " · Training route simulation";
        simulations.push({ marker, coords });
      }
    }
    knownAssignments = new Set(assignments.map((a) => a.assignment_id));
    const candidateRows = state.selectedUnit
      ? [
          state.selectedUnit,
          ...(state.candidates || []).filter(
            (c) => c.unit_id !== state.selectedUnit.unit_id,
          ),
        ]
      : state.candidates || [];
    for (const candidate of candidateRows) {
      if (assignedIds.has(candidate.unit_id) || !validPoint(candidate.start))
        continue;
      const p = gl.project(candidate.start);
      if (occupied.some((other) => other.dist(p) < 44)) continue;
      occupied.push(p);
      pointMarker(
        candidate.start,
        candidate.unit_id === state.selectedUnit?.unit_id
          ? "candidate selected"
          : "candidate",
        candidate.unit_id + " · Available",
        candidate.capability,
      );
    }
    if (
      state.selectedUnit &&
      !assignedIds.has(state.selectedUnit.unit_id) &&
      validPoint(state.pin)
    ) {
      const route = curved(state.selectedUnit.start, state.pin);
      if (route.length > 1)
        lines.push(lineFeature(route, { simulated: true, travelled: false }));
    }
    sourceData("nida-routes", { type: "FeatureCollection", features: lines });
    const calloutTitle = document.createElement("strong");
    calloutTitle.textContent = state.incidentType || words.scene;
    const place = document.createElement("span");
    place.textContent = state.place || state.suggested?.name || "";
    const pin = state.pin || state.suggested?.point;
    const coordinates = document.createElement("bdi");
    coordinates.className = "mono";
    coordinates.textContent = validPoint(pin)
      ? pin[1].toFixed(4) + "°N " + pin[0].toFixed(4) + "°E"
      : "";
    callout.replaceChildren(calloutTitle, place, coordinates);
    const simulated = lines.some((line) => line.properties.simulated);
    notice.textContent = simulated
      ? words.simulated
      : terrainOff
        ? words.terrain
        : "";
    notice.hidden = !notice.textContent;
    positionCallout();
    if (simulations.length && !reduced()) {
      const start = performance.now();
      const animate = (now) => {
        if (dead || !gl || document.hidden) {
          stopAnimation();
          return;
        }
        const fraction = Math.min(1, (now - start) / 12000);
        for (const { marker, coords } of simulations) {
          const position = fraction * (coords.length - 1),
            index = Math.min(coords.length - 2, Math.floor(position)),
            t = position - index;
          const a = coords[index],
            b = coords[index + 1];
          marker.setLngLat([
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
          ]);
          marker.setRotation(
            (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI,
          );
        }
        if (fraction < 1) animation = requestAnimationFrame(animate);
      };
      animation = requestAnimationFrame(animate);
    }
  }
  function disableTerrain() {
    if (!gl || terrainOff) return;
    terrainOff = true;
    try {
      gl.setTerrain(null);
      if (gl.getLayer("nida-hillshade")) gl.removeLayer("nida-hillshade");
      if (gl.getSource("nida-dem")) gl.removeSource("nida-dem");
      if (gl.getSource("nida-hillshade-dem"))
        gl.removeSource("nida-hillshade-dem");
    } catch {}
    notice.textContent = words.terrain;
    notice.hidden = false;
  }
  function locate(target, { phase = "lock", reduced: still = false } = {}) {
    pendingLocate = { target, options: { phase, reduced: still } };
    if (dead) return;
    const point = target?.point || target?.pin || target?.coordinates;
    locating = !["lock", "locked", "complete", "idle", "unresolved"].includes(
      phase,
    );
    el.dataset.locating = locating ? phase : "";
    if (!gl || !ready) {
      if (validPoint(point) && !locating)
        fallback.update({
          ...state,
          suggested: {
            point,
            name: target.name || target.place || words.suggestion,
          },
        });
      return;
    }
    const duration =
      still || reduced()
        ? 0
        : phase === "overview" || phase === "searching"
          ? 800
          : 900;
    if (["overview", "searching", "scan"].includes(phase)) {
      gl.easeTo({
        center: [73.07, 33.665],
        zoom: 10.5,
        pitch: pitch ? 45 : 0,
        bearing: 8,
        duration,
      });
    } else if (
      validPoint(point) &&
      [
        "approach",
        "converge",
        "converging",
        "lock",
        "locked",
        "complete",
      ].includes(phase)
    ) {
      gl.easeTo({
        center: point,
        zoom: 15.5,
        pitch: pitch ? 60 : 0,
        bearing: 22,
        duration,
      });
      if (["lock", "locked", "complete"].includes(phase)) ripple(point);
    }
  }
  function update(next = {}) {
    if (dead) return;
    const oldDesk = state.desk,
      oldPin = state.pin;
    state = { ...state, ...next };
    labels();
    fallback.update({ ...state, editable: false });
    if (!ready) return;
    renderOverlay();
    const nextCamera = JSON.stringify([
      state.desk,
      state.pin,
      state.selectedUnit?.unit_id,
      (state.assignments || []).map((a) => a.assignment_id),
    ]);
    if (!locating && nextCamera !== cameraKey) {
      cameraKey = nextCamera;
      fit();
    }
    if (!same(oldPin, state.pin) && validPoint(state.pin)) ripple(state.pin);
    if (state.desk !== oldDesk && gl)
      gl.easeTo({
        center: centers[state.desk],
        zoom: 11.5,
        pitch,
        bearing: 8,
        duration: reduced() ? 0 : 620,
      });
    requestRulers();
  }
  const observer = new ResizeObserver(() => {
    if (dead) return;
    gl?.resize();
    requestRulers();
  });
  observer.observe(el);
  listen(document, "visibilitychange", () => {
    if (document.hidden) stopAnimation();
    else gl?.resize();
  });
  listen(viewport, "webglcontextlost", (event) => {
    event.preventDefault();
    switchToFallback(words.fallback);
  });
  async function start() {
    if ((navigator.hardwareConcurrency || 4) <= 2) return switchToFallback();
    try {
      ML = await loadLibrary();
      if (dead) return;
      if (!window.WebGLRenderingContext && !window.WebGL2RenderingContext)
        return switchToFallback();
      const response = await fetch("/dispatcher-3d-style.json", {
        signal: events.signal,
      });
      if (!response.ok) throw new Error("Style unavailable");
      const style = await response.json();
      if (dead) return;
      gl = new ML.Map({
        container: viewport,
        style,
        center: centers[state.desk] || centers.rawalpindi,
        zoom: 11.5,
        pitch,
        bearing: 8,
        minZoom: 9.5,
        maxZoom: 18,
        maxPitch: 70,
        maxBounds: [
          [72.8, 33.45],
          [73.35, 33.85],
        ],
        attributionControl: false,
        canvasContextAttributes: { antialias: false },
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        fadeDuration: reduced() ? 0 : 160,
      });
      viewport.hidden = false;
      gl.addControl(
        new ML.AttributionControl({
          compact: false,
          customAttribution: credit,
        }),
        "bottom-right",
      );
      gl.addControl(
        new ML.ScaleControl({ maxWidth: 90, unit: "metric" }),
        "bottom-left",
      );
      gl.on("error", (event) => {
        if (["nida-dem", "nida-hillshade-dem"].includes(event.sourceId))
          disableTerrain();
        else if (!ready) switchToFallback();
      });
      function activate() {
        if (dead || !gl || ready || !gl.getSource("nida-routes")) return;
        ready = true;
        clearTimeout(deadline);
        el.dataset.renderer = "maplibre";
        notice.hidden = true;
        backdrop.style.visibility = "hidden";
        backdrop.setAttribute("aria-hidden", "true");
        renderOverlay();
        fit();
        drawRulers();
        if (pendingLocate) locate(pendingLocate.target, pendingLocate.options);
      }
      gl.on("load", () => {
        if (dead || !gl) return;
        gl.addSource("nida-routes", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        gl.addLayer({
          id: "nida-route-casing",
          type: "line",
          source: "nida-routes",
          paint: { "line-color": "#1c392c", "line-width": 7 },
        });
        gl.addLayer({
          id: "nida-route-solid",
          type: "line",
          source: "nida-routes",
          filter: ["!", ["get", "simulated"]],
          paint: {
            "line-color": ["case", ["get", "travelled"], "#789578", "#446b50"],
            "line-width": 3,
          },
        });
        gl.addLayer({
          id: "nida-route-simulated",
          type: "line",
          source: "nida-routes",
          filter: ["get", "simulated"],
          paint: {
            "line-color": "#627c59",
            "line-width": 3,
            "line-dasharray": [3, 2],
          },
        });
        const dem = {
          type: "raster-dem",
          tiles: [
            "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png",
          ],
          tileSize: 256,
          encoding: "terrarium",
          maxzoom: 14,
          attribution: "Terrain: Mapzen / USGS / NOAA",
        };
        gl.addSource("nida-dem", dem);
        gl.addSource("nida-hillshade-dem", dem);
        gl.addLayer(
          {
            id: "nida-hillshade",
            type: "hillshade",
            source: "nida-hillshade-dem",
            paint: {
              "hillshade-exaggeration": 0.18,
              "hillshade-shadow-color": "#617665",
              "hillshade-highlight-color": "#b7c1a6",
            },
          },
          "water",
        );
        gl.setTerrain({ source: "nida-dem", exaggeration: 1.2 });
        activate();
      });
      gl.on("sourcedata", (event) => {
        if (event.sourceId === "openmaptiles" && event.isSourceLoaded)
          activate();
      });
      gl.on("move", requestRulers);
      gl.on("mousemove", (event) => {
        cursor.textContent =
          event.lngLat.lat.toFixed(4) +
          "°N " +
          event.lngLat.lng.toFixed(4) +
          "°E";
      });
      gl.on("click", (event) => {
        if (state.editable)
          state.onPick?.([event.lngLat.lng, event.lngLat.lat]);
      });
      gl.on("render", () => {
        const now = performance.now();
        if (renderLast && now - renderLast < 120) {
          metrics.frames++;
          metrics.duration += now - renderLast;
          if (now - renderLast > 45) metrics.slowFrames++;
        }
        renderLast = now;
        metrics.fps = metrics.duration
          ? (1000 * metrics.frames) / metrics.duration
          : 0;
        if (metrics.frames > 100 && metrics.fps < 22 && metrics.slowFrames > 80)
          switchToFallback();
      });
      deadline = setTimeout(() => {
        if (!ready) switchToFallback();
      }, 14000);
    } catch {
      if (!dead) switchToFallback();
    }
  }
  start();
  return {
    update,
    fit,
    locate,
    resize() {
      gl?.resize();
      requestRulers();
    },
    highlight(point) {
      if (gl && ready && validPoint(point)) ripple(point);
    },
    getMetrics: () => ({
      ...metrics,
      renderer: el.dataset.renderer || "loading",
      zoom:gl?.getZoom(),pitch:gl?.getPitch(),
      features:ready?gl?.queryRenderedFeatures().length:0,
      terrain:gl?.getTerrain(),
      renderedBuildings: ready && gl?.getLayer("buildings")
        ? gl.queryRenderedFeatures({layers:["buildings"]}).length : 0,
    }),
    destroy() {
      if (dead) return;
      dead = true;
      events.abort();
      observer.disconnect();
      clearTimeout(deadline);
      cancelAnimationFrame(rulerFrame);
      stopAnimation();
      removeMarkers(markers);
      removeMarkers(reticles);
      controls.onclick = null;
      try {
        gl?.remove();
      } catch {}
      gl = null;
      fallback.destroy();
      el.replaceChildren();
      el.classList.remove("dispatch-map-shell");
      delete el.dataset.renderer;
      delete el.dataset.locating;
    },
  };
}
