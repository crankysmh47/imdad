/**
 * Shared pure utilities for Nida-Grid frontend.
 * Zero innerHTML with server or user strings; DOM construction uses textContent exclusively.
 */

export function uuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Safe DOM element builder. Never uses innerHTML.
 * @param {string} tag
 * @param {Record<string, any>} attrs
 * @param {...(Node|string|number|null|undefined|false)} children
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === "className") {
        node.className = String(val);
      } else if (key === "dataset" && typeof val === "object") {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === "value" && ("value" in node)) {
        node.value = String(val);
      } else if (key === "checked" && ("checked" in node)) {
        node.checked = Boolean(val);
      } else if (val === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clearNode(node) {
  while (node && node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function appendNodes(parent, ...children) {
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
  return parent;
}

/**
 * Isolate IDs, coordinates, timestamps, and numbers inside <bdi class="mono"> for RTL safety.
 */
export function bdiMono(value, extraClass = "") {
  return el("bdi", { className: `mono ${extraClass}`.trim() }, value ?? "");
}

/**
 * Deterministic human-readable case number derived from opaque case_id and desk.
 * Example: NG-RWP-0412 (always retains raw case_id internally for API requests).
 */
export function formatHumanCaseId(caseId, desk) {
  if (!caseId) return "NG-0000";
  const prefix = desk === "islamabad" ? "ISB" : desk === "rawalpindi" ? "RWP" : "GEN";
  let hash = 0;
  for (let i = 0; i < caseId.length; i++) {
    hash = ((hash << 5) - hash + caseId.charCodeAt(i)) | 0;
  }
  const num = String(Math.abs(hash) % 10000).padStart(4, "0");
  return `NG-${prefix}-${num}`;
}

export function formatCoord(pin, digits = 5) {
  if (!Array.isArray(pin) || pin.length !== 2) return "--";
  const [lng, lat] = pin;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return "--";
  return `${lat.toFixed(digits)}N, ${lng.toFixed(digits)}E`;
}

export function formatEta(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return null;
  }
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  const mins = Math.round(seconds / 60);
  return `${mins} min`;
}

export function formatElapsed(isoString, nowMs = Date.now()) {
  if (!isoString) return "00:00";
  const t = Date.parse(isoString);
  if (!Number.isFinite(t)) return "00:00";
  const diffSec = Math.max(0, Math.floor((nowMs - t) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${String(hrs).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatClockUtcOrLocal(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatPktClock(date = new Date()) {
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Karachi",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${fmt.format(date)} PKT`;
  } catch {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${hh}:${mm} PKT`;
  }
}

export function formatTimestamp(isoString) {
  if (!isoString) return "--:--:--";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return formatClockUtcOrLocal(d);
}

/**
 * Haversine distance in kilometers between two [lng, lat] points.
 */
export function haversineKm(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return null;
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Bearing in degrees (0-360, clockwise from North) from [lng, lat] a to b.
 */
export function bearingDeg(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x =
    Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) -
    Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Generate a gentle quadratic Bezier curve (GeoJSON [lng, lat][] array) between start and end
 * for clearly labeled "Simulated route (training demo)" when the API provides no geometry.
 */
export function buildSimulatedRoute(start, end, steps = 32) {
  if (!Array.isArray(start) || !Array.isArray(end)) return [];
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const midX = (start[0] + end[0]) / 2 - dy * 0.14;
  const midY = (start[1] + end[1]) / 2 + dx * 0.14;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lng = inv * inv * start[0] + 2 * inv * t * midX + t * t * end[0];
    const lat = inv * inv * start[1] + 2 * inv * t * midY + t * t * end[1];
    pts.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return pts;
}

/**
 * Suggest desk (rawalpindi vs islamabad) from a [lng, lat] pin based on Twin Cities geography.
 * Faizabad interchange sits near lat ~33.664; north of 33.667 trends Islamabad, south trends Rawalpindi.
 */
export function suggestDeskFromPin(pin) {
  if (!Array.isArray(pin) || pin.length !== 2) return "rawalpindi";
  const [lng, lat] = pin;
  // Simple boundary line running ENE along IJP Road / Srinagar Hwy south edge (~33.666 near Faizabad)
  const boundaryLat = 33.666 + (lng - 73.085) * 0.12;
  return lat >= boundaryLat ? "islamabad" : "rawalpindi";
}

export function assignmentRoute(assignment) {
  const coords = assignment.route?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const simulated = assignment.source === "fixture";
  return {
    coords: simulated ? buildSimulatedRoute(coords[0], coords.at(-1), 24) : coords,
    simulated,
  };
}

export function suggestedDispatchUnit(caseView) {
  const covered = new Set((caseView.assignments || [])
    .filter(({ status }) => status !== "declined" && status !== "cleared")
    .map(({ capability }) => capability));
  for (const capability of caseView.assessment?.resources || []) {
    if (covered.has(capability)) continue;
    const unit = caseView.candidates?.find((candidate) => candidate.capability === capability);
    if (unit) return unit;
  }
  return null;
}

export function trackingUrl(path, origin = location.origin) {
  if (typeof path !== "string" || !path.startsWith("/?")) return null;
  const url = new URL(path, origin);
  return url.origin === origin && url.pathname === "/" && url.hash === "#caller" &&
    url.searchParams.get("track") && url.searchParams.get("case") ? url : null;
}

export function safeStorageGet(key, fallback = null, storage = "localStorage") {
  try {
    const v = window[storage].getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

export function safeStorageSet(key, value, storage = "localStorage") {
  try {
    if (value === null || value === undefined) {
      window[storage].removeItem(key);
    } else {
      window[storage].setItem(key, String(value));
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function safeJsonGet(key, fallback = null, storage = "localStorage") {
  const raw = safeStorageGet(key, null, storage);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function safeJsonSet(key, value, storage = "localStorage") {
  try {
    safeStorageSet(key, value === null ? null : JSON.stringify(value), storage);
  } catch {
    // Ignore serialization errors
  }
}
