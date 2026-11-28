/**
 * Original inline SVG pictograms crafted for Nida-Grid.
 * Uniform 1.75px stroke weight matching the Nida-Grid grid-mark emblem.
 * No stock icon packs, no emojis.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_DEFS = {
  // Nida-Grid brand mark: architectural 4-quadrant dispatch reticle
  logo: [
    ["rect", { x: 3, y: 3, width: 18, height: 18 }],
    ["line", { x1: 12, y1: 3, x2: 12, y2: 21 }],
    ["line", { x1: 3, y1: 12, x2: 21, y2: 12 }],
    ["rect", { x: 9, y: 9, width: 6, height: 6, fill: "currentColor", stroke: "none" }],
  ],
  // Incident types
  crash: [
    ["path", { d: "M3 14h6l2-4h2l2 4h6" }],
    ["circle", { cx: 6.5, cy: 16.5, r: 1.5 }],
    ["circle", { cx: 17.5, cy: 16.5, r: 1.5 }],
    ["path", { d: "M12 4v3M9 6l1.5 1.5M15 6l-1.5 1.5" }],
  ],
  fire: [
    ["path", { d: "M12 3c2 3.2 5 5.4 5 9.2a5 5 0 1 1-10 0c0-2.2 1-4 2.4-5.4.3 1.4 1.1 2.2 2.1 2.6-.2-2.2.1-4.5.5-6.4z" }],
    ["path", { d: "M12 13.5c1 1.1 1.6 2 1.6 3.1a1.6 1.6 0 0 1-3.2 0c0-1.1.6-2 1.6-3.1z" }],
  ],
  medical: [
    ["rect", { x: 4, y: 4, width: 16, height: 16 }],
    ["line", { x1: 12, y1: 8, x2: 12, y2: 16 }],
    ["line", { x1: 8, y1: 12, x2: 16, y2: 12 }],
  ],
  other: [
    ["polygon", { points: "12,3 21,19 3,19" }],
    ["line", { x1: 12, y1: 9, x2: 12, y2: 14 }],
    ["circle", { cx: 12, cy: 16.6, r: 0.8, fill: "currentColor", stroke: "none" }],
  ],
  // Unit / resource types
  ambulance: [
    ["path", { d: "M2 15V7h12v8H2z" }],
    ["path", { d: "M14 10h4.5L21 13v2h-7" }],
    ["line", { x1: 8, y1: 9, x2: 8, y2: 13 }],
    ["line", { x1: 6, y1: 11, x2: 10, y2: 11 }],
    ["circle", { cx: 6.5, cy: 16.5, r: 1.5 }],
    ["circle", { cx: 17.5, cy: 16.5, r: 1.5 }],
  ],
  rescue: [
    ["path", { d: "M12 3l8 4v5c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V7l8-4z" }],
    ["line", { x1: 12, y1: 8, x2: 12, y2: 16 }],
    ["line", { x1: 8, y1: 12, x2: 16, y2: 12 }],
  ],
  // Voice & audio
  mic: [
    ["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ["path", { d: "M6 11a6 6 0 0 0 12 0" }],
    ["line", { x1: 12, y1: 17, x2: 12, y2: 21 }],
    ["line", { x1: 8.5, y1: 21, x2: 15.5, y2: 21 }],
  ],
  micOff: [
    ["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ["path", { d: "M6 11a6 6 0 0 0 10.6 3.8" }],
    ["line", { x1: 12, y1: 17, x2: 12, y2: 21 }],
    ["line", { x1: 3, y1: 3, x2: 21, y2: 21 }],
  ],
  speaker: [
    ["polygon", { points: "4,9 9,9 14,5 14,19 9,15 4,15" }],
    ["path", { d: "M17.5 8.5a5 5 0 0 1 0 7" }],
    ["path", { d: "M20 6a8.5 8.5 0 0 1 0 12" }],
  ],
  // Map & location controls
  pin: [
    ["path", { d: "M12 21s6-5.8 6-10.5a6 6 0 1 0-12 0C6 15.2 12 21 12 21z" }],
    ["circle", { cx: 12, cy: 10.5, r: 2 }],
  ],
  witness: [
    ["circle", { cx: 12, cy: 12, r: 7 }],
    ["circle", { cx: 12, cy: 12, r: 2.2, fill: "currentColor", stroke: "none" }],
    ["line", { x1: 12, y1: 2, x2: 12, y2: 5 }],
    ["line", { x1: 12, y1: 19, x2: 12, y2: 22 }],
    ["line", { x1: 2, y1: 12, x2: 5, y2: 12 }],
    ["line", { x1: 19, y1: 12, x2: 22, y2: 12 }],
  ],
  reticle: [
    ["path", { d: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" }],
    ["line", { x1: 12, y1: 9, x2: 12, y2: 15 }],
    ["line", { x1: 9, y1: 12, x2: 15, y2: 12 }],
  ],
  plus: [
    ["line", { x1: 12, y1: 5, x2: 12, y2: 19 }],
    ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
  ],
  minus: [
    ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
  ],
  compass: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["polygon", { points: "12,5 14.5,12 12,11 9.5,12", fill: "currentColor", stroke: "none" }],
    ["polygon", { points: "12,19 14.5,12 12,13 9.5,12" }],
  ],
  layers3d: [
    ["polygon", { points: "12,4 21,8.5 12,13 3,8.5" }],
    ["polyline", { points: "3,12.5 12,17 21,12.5" }],
    ["polyline", { points: "3,16.5 12,21 21,16.5" }],
  ],
  fitBounds: [
    ["path", { d: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" }],
    ["circle", { cx: 9, cy: 9, r: 1.5, fill: "currentColor", stroke: "none" }],
    ["circle", { cx: 15, cy: 15, r: 1.5, fill: "currentColor", stroke: "none" }],
  ],
  // UI & status controls
  phone: [
    ["path", { d: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z" }],
  ],
  check: [
    ["polyline", { points: "4,12.5 9.5,18 20,6.5" }],
  ],
  close: [
    ["line", { x1: 5, y1: 5, x2: 19, y2: 19 }],
    ["line", { x1: 19, y1: 5, x2: 5, y2: 19 }],
  ],
  chevronLeft: [
    ["polyline", { points: "15,5 8,12 15,19" }],
  ],
  chevronRight: [
    ["polyline", { points: "9,5 16,12 9,19" }],
  ],
  refresh: [
    ["path", { d: "M19 12a7 7 0 1 1-2.1-5" }],
    ["polyline", { points: "19,4 19,8 15,8" }],
  ],
  play: [
    ["polygon", { points: "6,4 19,12 6,20" }],
  ],
  stop: [
    ["rect", { x: 6, y: 6, width: 12, height: 12 }],
  ],
  command: [
    ["rect", { x: 3, y: 4, width: 18, height: 16 }],
    ["polyline", { points: "7,10 10,12.5 7,15" }],
    ["line", { x1: 12, y1: 15, x2: 17, y2: 15 }],
  ],
  alert: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["line", { x1: 12, y1: 7.5, x2: 12, y2: 13 }],
    ["circle", { cx: 12, cy: 16.2, r: 0.9, fill: "currentColor", stroke: "none" }],
  ],
  route: [
    ["circle", { cx: 6, cy: 18, r: 2.5 }],
    ["circle", { cx: 18, cy: 6, r: 2.5 }],
    ["path", { d: "M6 15.5V10a3 3 0 0 1 3-3h6.5" }],
  ],
  menu: [
    ["line", { x1: 4, y1: 7, x2: 20, y2: 7 }],
    ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }],
    ["line", { x1: 4, y1: 17, x2: 20, y2: 17 }],
  ],
};

/**
 * Create an inline SVG element using DOM APIs (zero innerHTML).
 * @param {string} name
 * @param {{size?: number, className?: string, label?: string}} opts
 */
export function icon(name, { size = 18, className = "icon", label = "" } = {}) {
  const shapes = ICON_DEFS[name] || ICON_DEFS.other;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "square");
  svg.setAttribute("stroke-linejoin", "miter");
  svg.setAttribute("class", className);
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  for (const [tag, attrs] of shapes) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      child.setAttribute(k, String(v));
    }
    svg.appendChild(child);
  }
  return svg;
}

export function iconForIncident(tags) {
  if (!Array.isArray(tags) || !tags.length) return "other";
  if (tags.includes("fire")) return "fire";
  if (tags.includes("crash")) return "crash";
  if (tags.includes("medical")) return "medical";
  return "other";
}

export function iconForCapability(cap) {
  if (cap === "fire") return "fire";
  if (cap === "rescue") return "rescue";
  return "ambulance";
}
