import "./vendor/leaflet/leaflet.js";

const L = window.L;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const centers = {
  rawalpindi: [33.6597, 73.0813],
  islamabad: [33.7067, 73.0744],
};
const atlasBounds = L.latLngBounds([
  [33.54139, 72.90527],
  [33.79741, 73.25684],
]);
const credit =
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a>';
const gloss = {
  en: {
    map: "Twin Cities street map",
    low: "Low data",
    detail: "Full detail",
    loading: "Loading street map",
    error: "Street map unavailable",
    retry: "Retry map",
    coverage: "Street detail covers the Twin Cities demo area.",
    scene: "Incident location",
    witness: "Witness location",
    liveCaller: "Live caller location",
    liveCrew: "Live crew location",
    suggestion: "Suggested scene",
    start: "Illustrative start",
    destination: "Arrival reported",
    fleet: "Available units",
    drive: "min estimated drive",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
  },
  ur: {
    map: "جڑواں شہروں کا نقشہ",
    low: "کم ڈیٹا",
    detail: "مکمل نقشہ",
    loading: "نقشہ لوڈ ہو رہا ہے",
    error: "نقشہ دستیاب نہیں",
    retry: "نقشہ دوبارہ کھولیں",
    coverage:
      "نقشے کی تفصیل راولپنڈی اور اسلام آباد کے تربیتی علاقے تک محدود ہے۔",
    scene: "جائے حادثہ",
    witness: "عینی شاہد کا مقام",
    liveCaller: "کال کرنے والے کا موجودہ مقام",
    liveCrew: "عملے کا موجودہ مقام",
    suggestion: "تجویز کردہ مقام",
    start: "نمونہ ابتدائی مقام",
    destination: "آمد کی اطلاع",
    fleet: "دستیاب یونٹ",
    drive: "منٹ تخمینی سفر",
    zoomIn: "قریب کریں",
    zoomOut: "دور کریں",
  },
};
for (const href of ["/vendor/leaflet/leaflet.css", "/maps/map.css"]) {
  if (document.querySelector('link[href="' + href + '"]')) continue;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
}

let placesPromise;
let buildingsPromise;
function loadMapData(path) {
  return fetch(path)
    .then((response) => {
      if (!response.ok) return [];
      return response.json();
    })
    .catch(() => []);
}

export function validPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 180 &&
    Math.abs(point[1]) <= 90
  );
}

const latLng = (point) => [point[1], point[0]];
const same = (a, b) =>
  validPoint(a) &&
  validPoint(b) &&
  Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.0004;
const glyphs = {
  scene:
    '<rect x="3.5" y="3.5" width="13" height="13"/><path d="M10 6v8M6 10h8"/>',
  witness: '<path d="M10 3l7 7-7 7-7-7z"/><circle cx="10" cy="10" r="2"/>',
  suggestion:
    '<circle cx="10" cy="10" r="7" stroke-dasharray="2 2"/><circle cx="10" cy="10" r="2"/>',
  ambulance:
    '<rect x="3.5" y="3.5" width="13" height="13"/><path d="M10 6v8m-4-4h8"/>',
  fire: '<path d="M10 3c0 4-4 5-4 9a4 4 0 008 0c0-3-2-4-2-6l-1 3z"/>',
  rescue:
    '<path d="M7 4H4v3m9-3h3v3m0 6v3h-3m-9-3v3h3"/><circle cx="10" cy="10" r="2"/>',
};
function markerIcon(kind, capability) {
  return L.divIcon({
    className: "ng-map-marker " + kind,
    html:
      '<svg class="ng-marker-glyph" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">' +
      (glyphs[kind] || glyphs[capability] || glyphs.rescue) +
      "</svg>",
    iconSize: [44, 44],
    iconAnchor: kind === "arrival" ? [4, 34] : [22, 22],
  });
}
function plainText(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

export function mountMap(el, initial = {}) {
  const map = L.map(el, {
    zoomControl: false,
    scrollWheelZoom: false,
    zoomAnimation: !reducedMotion.matches,
    fadeAnimation: false,
    minZoom: 11,
    maxZoom: 17,
    attributionControl: true,
    preferCanvas: true,
    maxBounds: atlasBounds.pad(0.25),
    maxBoundsViscosity: 0.75,
  });
  el.classList.add("ng-map");
  el.insertAdjacentHTML(
    "beforeend",
    '<div class="ng-map-rulers" aria-hidden="true" dir="ltr"><div class="ng-x-ruler"></div><div class="ng-y-ruler"></div><i></i><i></i><i></i><i></i></div><div class="ng-map-loading"><span role="status"></span><button type="button" hidden></button></div><div class="ng-map-coverage" role="status" hidden></div>',
  );
  const loading = el.querySelector(".ng-map-loading");
  const retry = loading.querySelector("button");
  const coverage = el.querySelector(".ng-map-coverage");
  const xRuler = el.querySelector(".ng-x-ruler");
  const yRuler = el.querySelector(".ng-y-ruler");
  map.createPane("atlasLabels").style.zIndex = 450;
  map.getPane("atlasLabels").style.pointerEvents = "none";
  map.attributionControl.setPrefix(false).addAttribution(credit);
  const zoomControl = L.control.zoom({ position: "topleft" }).addTo(map);
  L.control
    .scale({ imperial: false, position: "bottomleft", maxWidth: 80 })
    .addTo(map);
  const modeControl = L.control({ position: "topright" });
  modeControl.onAdd = () => {
    const button = L.DomUtil.create("button", "ng-map-mode");
    button.type = "button";
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener("click", () => {
      const lowData = !state.lowData;
      update({ lowData });
      state.onLowDataChange?.(lowData);
    });
    return button;
  };
  modeControl.addTo(map);
  const modeButton = modeControl.getContainer();
  const labels = L.layerGroup().addTo(map);
  const outlines = L.layerGroup().addTo(map);
  const overlays = L.layerGroup().addTo(map);
  const fleet = L.layerGroup().addTo(map);
  let atlas,
    entries = [];
  let state = { lowData: navigator.connection?.saveData === true };
  let overlayKey = "",
    cameraKey = "",
    baseKey = "",
    footprintVisible = false,
    dead = false;
  let observedAssignments = new Set();
  let atlasGeneration = 0;
  let words = gloss.en;
  const pulses = new Set();

  function labelAt(text, left, top) {
    const span = plainText(text);
    span.style.left = left;
    span.style.top = top;
    return span;
  }

  function drawRulers() {
    const size = map.getSize();
    const xLabels = [],
      yLabels = [];
    for (
      let x = 80;
      x < size.x - 25;
      x += Math.max(85, Math.floor((size.x - 120) / 3))
    ) {
      const longitude = map.containerPointToLatLng([x, 0]).lng;
      xLabels.push(labelAt(longitude.toFixed(3) + "°E", x + "px", "0"));
    }
    for (
      let y = 100;
      y < size.y - 60;
      y += Math.max(70, Math.floor((size.y - 160) / 3))
    ) {
      const latitude = map.containerPointToLatLng([0, y]).lat;
      yLabels.push(labelAt(latitude.toFixed(3) + "°N", "0", y + "px"));
    }
    xRuler.replaceChildren(...xLabels);
    yRuler.replaceChildren(...yLabels);
  }

  function drawBase() {
    if (dead || !map.getSize().x) return;
    const zoom = map.getZoom();
    const size = map.getSize();
    const local = atlasBounds.intersects(map.getBounds());
    coverage.hidden = local || !state.loaded;
    coverage.textContent = words.coverage;
    const key = JSON.stringify([
      map.getCenter(),
      zoom,
      size,
      entries.length,
      state.lowData,
    ]);
    if (key === baseKey) return;
    baseKey = key;
    drawRulers();
    labels.clearLayers();
    if (!local) return;
    const boxes = [];
    for (const [name, kind, lng, lat, angle = 0] of entries) {
      const p = map.latLngToContainerPoint([lat, lng]);
      if (p.x < 35 || p.y < 18 || p.x > size.x - 22 || p.y > size.y - 28)
        continue;
      if ((zoom < 13 || state.lowData) && !["city", "town"].includes(kind))
        continue;
      const width = name.length * (kind === "city" ? 9 : 6.4) + 16;
      const rad = (angle * Math.PI) / 180;
      const dx = (Math.abs(Math.cos(rad)) * width) / 2 + 8;
      const dy = (Math.abs(Math.sin(rad)) * width) / 2 + 10;
      const box = [p.x - dx, p.y - dy, p.x + dx, p.y + dy];
      if (
        boxes.some(
          (b) =>
            b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1],
        )
      )
        continue;
      const label = plainText(name);
      label.className = "ng-place-text " + kind;
      if (kind === "road") label.style.rotate = angle + "deg";
      const icon = L.divIcon({
        className: "ng-map-place",
        html: label,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([lat, lng], {
        icon,
        pane: "atlasLabels",
        interactive: false,
        keyboard: false,
      }).addTo(labels);
      boxes.push(box);
      if (boxes.length >= 45) break;
    }

    const showFootprints = !state.lowData && zoom >= 16;
    if (showFootprints === footprintVisible) return;
    footprintVisible = showFootprints;
    outlines.clearLayers();
    if (!showFootprints) return;
    buildingsPromise ??= loadMapData("/maps/buildings.json");
    buildingsPromise.then((polygons) => {
      if (dead || !footprintVisible || outlines.getLayers().length) return;
      for (const polygon of polygons) {
        L.polygon(polygon.map(latLng), {
          fillColor: "#968b70",
          fillOpacity: 0.55,
          color: "#75694f",
          opacity: 0.65,
          weight: 1,
          interactive: false,
        }).addTo(outlines);
      }
    });
  }

  function attachAtlas() {
    const attempt = ++atlasGeneration;
    atlas?.remove();
    state.loaded = false;
    loading.hidden = false;
    retry.hidden = true;
    loading.querySelector("span").textContent = words.loading;
    atlas = L.imageOverlay(
      state.lowData ? "/maps/twincities-low.webp" : "/maps/twincities.webp",
      atlasBounds,
      {
        interactive: false,
        pane: "tilePane",
        alt: "",
      },
    );
    atlas.on("load", () => {
      if (dead || attempt !== atlasGeneration) return;
      state.loaded = true;
      loading.hidden = true;
      drawBase();
    });
    atlas.on("error", () => {
      if (dead || attempt !== atlasGeneration) return;
      loading.querySelector("span").textContent = words.error;
      retry.textContent = words.retry;
      retry.hidden = false;
    });
    atlas.addTo(map);
    if (!state.lowData) {
      placesPromise ??= loadMapData("/maps/places.json");
      placesPromise.then((rows) => {
        if (dead) return;
        entries = rows;
        drawBase();
      });
    } else if (!entries.length) {
      entries = [
        ["Rawalpindi", "city", 73.05376, 33.59153],
        ["Islamabad", "city", 73.06518, 33.69378],
      ];
    }
  }

  function mark(point, kind, title, capability, target = overlays, eta) {
    if (!validPoint(point)) return;
    const marker = L.marker(latLng(point), {
      icon: markerIcon(kind, capability),
      title,
      alt: title,
      zIndexOffset: ["scene", "suggestion"].includes(kind) ? 200 : 0,
    })
      .bindTooltip(plainText(title), { direction: "top", offset: [0, -13] })
      .on("tooltipopen", (event) =>
        event.tooltip.getElement()?.setAttribute("aria-label", title),
      )
      .addTo(target);
    marker.on("click", () => marker.openTooltip());
    if (eta) {
      const tag = plainText(eta);
      // A small persistent label stays on the route start or the reported arrival.
      L.tooltip({
        permanent: true,
        direction: "bottom",
        className: "ng-unit-eta",
        offset: [0, 12],
        opacity: 1,
        interactive: false,
      })
        .setLatLng(latLng(point))
        .setContent(tag)
        .addTo(target)
        .getElement()
        ?.setAttribute("aria-label", eta);
    }
  }

  function drawFleet() {
    fleet.clearLayers();
    const groups = [];
    const assignments = state.assignments || [];
    const assignedIds = new Set(assignments.map((a) => a.unit_id));
    const occupied = [
      state.pin,
      state.witness,
      ...assignments.map((a) =>
        a.crew_gps?.point || (["arrived", "cleared"].includes(a.status) ? a.pin : a.start),
      ),
    ]
      .filter(validPoint)
      .map((point) => map.latLngToContainerPoint(latLng(point)));
    for (const candidate of state.candidates || []) {
      if (!validPoint(candidate.start) || assignedIds.has(candidate.unit_id))
        continue;
      const pixel = map.latLngToContainerPoint(latLng(candidate.start));
      if (occupied.some((used) => used.distanceTo(pixel) < 44)) continue;
      const nearby = groups.find((g) => g.pixel.distanceTo(pixel) < 34);
      if (nearby) nearby.units.push(candidate);
      else groups.push({ pixel, units: [candidate] });
    }
    for (const { units } of groups) {
      const unit = units[0];
      const name = words.fleet + " · " + units.map((a) => a.unit_id).join(", ");
      mark(
        unit.start,
        "candidate",
        name,
        units.length === 1 ? unit.capability : "rescue",
        fleet,
      );
    }
  }

  function ripple(point, kind) {
    if (reducedMotion.matches || !validPoint(point)) return;
    const icon = L.divIcon({
      className: "ng-ripple " + kind,
      html: "<i></i><i></i>",
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });
    const layer = L.marker(latLng(point), {
      icon,
      interactive: false,
      keyboard: false,
      zIndexOffset: -1,
    }).addTo(map);
    const timer = setTimeout(() => {
      pulses.delete(timer);
      if (!dead) layer.remove();
    }, 800);
    pulses.add(timer);
  }

  function update(next = {}) {
    if (dead) return;
    const lastPin = state.pin;
    const lastLowData = state.lowData;
    const lastArrival = state.arrival?.id;
    state = { ...state, ...next };
    state.lowData ??= navigator.connection?.saveData === true;
    words =
      gloss[state.locale || document.documentElement.lang?.split("-")[0]] ||
      gloss.en;
    el.setAttribute("aria-label", words.map);
    zoomControl._zoomInButton.setAttribute("aria-label", words.zoomIn);
    zoomControl._zoomOutButton.setAttribute("aria-label", words.zoomOut);
    modeButton.textContent = state.lowData ? words.detail : words.low;
    el.classList.toggle("ng-map-editable", Boolean(state.editable));
    const assignments = state.assignments || [];
    const suggested = !same(state.pin, state.suggested?.point)
      ? state.suggested
      : null;
    const signature = JSON.stringify([
      state.desk,
      state.pin,
      state.witness,
      state.callerLive,
      suggested,
      assignments,
      state.candidates,
      state.locale,
      state.arrival?.id,
    ]);
    const focusKey = JSON.stringify([
      state.desk,
      state.pin,
      suggested?.point,
      state.callerLive,
      assignments.map((a) => [a.assignment_id, a.route, a.start, Boolean(a.crew_gps)]),
    ]);
    if (overlayKey !== signature) {
      overlayKey = signature;
      overlays.clearLayers();
      const points = [];
      for (const a of assignments) {
        const coords =
          a.route?.type === "LineString"
            ? a.route.coordinates.filter(validPoint).map(latLng)
            : [];
        const arrived = ["arrived", "cleared"].includes(a.status);
        if (coords.length > 1) {
          L.polyline(coords, {
            weight: 6,
            color: "#f7f2df",
            interactive: false,
          }).addTo(overlays);
          L.polyline(coords, {
            weight: 3,
            color: arrived ? "#5b795f" : "#26513e",
            dashArray: arrived ? null : "8 5",
            interactive: false,
          }).addTo(overlays);
          points.push(...coords);
        }
        const end = a.pin || state.pin;
        const live = validPoint(a.crew_gps?.point);
        const point = live ? a.crew_gps.point : arrived && validPoint(end) ? end : a.start;
        if (validPoint(a.start)) points.push(latLng(a.start));
        if (live) points.push(latLng(point));
        if (validPoint(point)) {
          const eta =
            live || a.eta_seconds == null || arrived || a.status === "declined"
              ? null
              : Math.ceil(a.eta_seconds / 60) + " " + words.drive;
          const title =
            a.unit_id + " · " + (live ? words.liveCrew : arrived ? words.destination : words.start);
          // Offset the arrival marker so both it and the incident stay keyboard accessible.
          mark(
            point,
            (arrived || live) && same(point, state.pin) ? "arrival" : "unit",
            title,
            a.capability,
            overlays,
            eta,
          );
        }
      }
      mark(state.witness, "witness", state.callerLive ? words.liveCaller : words.witness);
      if (state.callerLive && validPoint(state.witness)) points.push(latLng(state.witness));
      mark(state.pin, "scene", words.scene);
      if (validPoint(state.pin)) points.push(latLng(state.pin));
      if (suggested && validPoint(suggested.point)) {
        mark(
          suggested.point,
          "suggestion",
          suggested.name + " · " + words.suggestion,
        );
        if (!validPoint(state.pin)) points.push(latLng(suggested.point));
      }
      if (cameraKey !== focusKey) {
        const first = !cameraKey;
        cameraKey = focusKey;
        const animate = !first && !reducedMotion.matches;
        if (points.length > 1) {
          const fit = {
            padding: [44, 44],
            maxZoom: 15,
            animate,
            duration: 0.32,
          };
          if (animate) map.flyToBounds(points, fit);
          else map.fitBounds(points, fit);
        } else {
          const point = points[0] || centers[state.desk] || centers.rawalpindi;
          if (animate) map.flyTo(point, 14, { duration: 0.32 });
          else map.setView(point, 14, { animate: false });
        }
      }
      drawFleet();
      if (!same(lastPin, state.pin) && validPoint(state.pin))
        ripple(state.pin, "scene");
      const incoming = state.arrival;
      if (incoming?.id !== lastArrival && validPoint(incoming?.pin))
        ripple(incoming.pin, "incoming");
      for (const assignment of assignments) {
        if (!observedAssignments.has(assignment.assignment_id))
          ripple(assignment.start, "assignment");
      }
      observedAssignments = new Set(assignments.map((a) => a.assignment_id));
    }
    if (!atlas || lastLowData !== state.lowData) attachAtlas();
    drawBase();
  }

  function pick(latlng) {
    if (state.editable && state.onPick)
      state.onPick([+latlng.lng.toFixed(6), +latlng.lat.toFixed(6)]);
  }
  function keyPick(event) {
    if (event.target === el && event.key === "Enter" && state.editable) {
      event.preventDefault();
      pick(map.getCenter());
    }
  }
  retry.onclick = attachAtlas;
  map.on("click", (event) => pick(event.latlng));
  el.addEventListener("keydown", keyPick);
  map.on("moveend resize", () => {
    drawBase();
    drawFleet();
  });
  update(initial);
  const observer = new ResizeObserver(() => {
    if (!dead) map.invalidateSize({ pan: false });
  });
  observer.observe(el);
  return {
    update,
    destroy() {
      dead = true;
      observer.disconnect();
      pulses.forEach(clearTimeout);
      el.removeEventListener("keydown", keyPick);
      map.remove();
      el.replaceChildren();
    },
  };
}
