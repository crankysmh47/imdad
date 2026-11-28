/**
 * Original inline SVG pictograms for Nida-Grid.
 * Restraint principle: text-first UI; square cross/node emblem in topbar;
 * minimal uniform-stroke hairline SVG glyphs only where genuinely needed.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_DEFS = {
  check: [["polyline", { points: "5,12 10,17 19,8" }]],
  phone: [["path", { d: "M8 3H4c-1 0-1 2-1 3 0 8 7 15 15 15 1 0 3 0 3-1v-4l-5-2-2 2a13 13 0 0 1-6-6l2-2z" }]],
  // Minimal hairline pictograms (uniform 1.65px stroke)
  crash: [
    ["path", { d: "M3 14h6l2-4h2l2 4h6" }],
    ["circle", { cx: 6.5, cy: 16.5, r: 1.5 }],
    ["circle", { cx: 17.5, cy: 16.5, r: 1.5 }],
  ],
  fire: [
    ["path", { d: "M12 3c2 3.2 5 5.4 5 9.2a5 5 0 1 1-10 0c0-2.2 1-4 2.4-5.4.3 1.4 1.1 2.2 2.1 2.6-.2-2.2.1-4.5.5-6.4z" }],
  ],
  medical: [
    ["rect", { x: 4, y: 4, width: 16, height: 16 }],
    ["line", { x1: 12, y1: 8, x2: 12, y2: 16 }],
    ["line", { x1: 8, y1: 12, x2: 16, y2: 12 }],
  ],
  other: [
    ["circle", { cx: 12, cy: 12, r: 7 }],
    ["line", { x1: 12, y1: 8.5, x2: 12, y2: 13 }],
    ["circle", { cx: 12, cy: 16, r: 0.7, fill: "currentColor", stroke: "none" }],
  ],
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
  mic: [
    ["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ["path", { d: "M6 11a6 6 0 0 0 12 0" }],
    ["line", { x1: 12, y1: 17, x2: 12, y2: 21 }],
    ["line", { x1: 8.5, y1: 21, x2: 15.5, y2: 21 }],
  ],
  micOff: [
    ["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ["line", { x1: 4, y1: 4, x2: 20, y2: 20 }],
  ],
  pin: [
    ["path", { d: "M12 21s6-5.8 6-10.5a6 6 0 1 0-12 0C6 15.2 12 21 12 21z" }],
    ["circle", { cx: 12, cy: 10.5, r: 2 }],
  ],
  witness: [
    ["circle", { cx: 12, cy: 12, r: 6.5 }],
    ["circle", { cx: 12, cy: 12, r: 2, fill: "currentColor", stroke: "none" }],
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
    ["circle", { cx: 12, cy: 12, r: 8.5 }],
    ["polygon", { points: "12,5.5 14,12 12,11 10,12", fill: "currentColor", stroke: "none" }],
    ["polygon", { points: "12,18.5 14,12 12,13 10,12" }],
  ],
  fitBounds: [
    ["path", { d: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" }],
    ["circle", { cx: 12, cy: 12, r: 1.6, fill: "currentColor", stroke: "none" }],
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
  stop: [
    ["rect", { x: 6, y: 6, width: 12, height: 12 }],
  ],
  alert: [
    ["circle", { cx: 12, cy: 12, r: 8 }],
    ["line", { x1: 12, y1: 8, x2: 12, y2: 13 }],
    ["circle", { cx: 12, cy: 16, r: 0.7, fill: "currentColor", stroke: "none" }],
  ],
};

/**
 * Exact original Nida-Grid square cross/node emblem (26x26).
 */
export function logoMark({ size = 26 } = {}) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 28 28");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "brand-mark-svg");

  const nodes = [
    ["rect", { x: 0.5, y: 0.5, width: 27, height: 27, fill: "#112A27", stroke: "#2B4E49", "stroke-width": 1 }],
    // Cross hairlines
    ["line", { x1: 14, y1: 5.5, x2: 14, y2: 10.5, stroke: "#F4F3EA", "stroke-width": 1.6 }],
    ["line", { x1: 14, y1: 17.5, x2: 14, y2: 22.5, stroke: "#F4F3EA", "stroke-width": 1.6 }],
    ["line", { x1: 5.5, y1: 14, x2: 10.5, y2: 14, stroke: "#F4F3EA", "stroke-width": 1.6 }],
    ["line", { x1: 17.5, y1: 14, x2: 22.5, y2: 14, stroke: "#F4F3EA", "stroke-width": 1.6 }],
    // Four square outer nodes
    ["rect", { x: 12.25, y: 3.5, width: 3.5, height: 3.5, fill: "#F4F3EA", stroke: "none" }],
    ["rect", { x: 12.25, y: 21, width: 3.5, height: 3.5, fill: "#F4F3EA", stroke: "none" }],
    ["rect", { x: 3.5, y: 12.25, width: 3.5, height: 3.5, fill: "#F4F3EA", stroke: "none" }],
    ["rect", { x: 21, y: 12.25, width: 3.5, height: 3.5, fill: "#F4F3EA", stroke: "none" }],
    // Center open ring
    ["circle", { cx: 14, cy: 14, r: 3.2, fill: "#112A27", stroke: "#F4F3EA", "stroke-width": 1.8 }],
  ];
  for (const [tag, attrs] of nodes) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, String(v));
    svg.appendChild(child);
  }
  return svg;
}

export function icon(name, { size = 16, className = "icon", label = "" } = {}) {
  if (name === "logo") return logoMark({ size });
  const shapes = ICON_DEFS[name] || ICON_DEFS.other;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.65");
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
