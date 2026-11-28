import { translate } from "./language.js";
export const $ = (selector) => document.querySelector(selector);
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );
export const label = (value) =>
  String(value ?? "")
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
export const display = (value) => esc(translate(label(value)));
export const badge = (value) =>
  '<span class="status" data-state="' +
  esc(value) +
  '">' +
  display(value) +
  "</span>";
export const time = (date) =>
  date
    ? new Date(date).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Karachi",
        hour: "2-digit",
        minute: "2-digit",
      }) + " PKT"
    : "";
export const eta = (assignment) =>
  assignment.eta_seconds == null
    ? translate("ETA unavailable")
    : Math.ceil(assignment.eta_seconds / 60) + " " + translate("min drive");
export function caseReference(id, desk) {
  const found = /^NG-([a-f\d]{12})$/i.exec(id ?? "");
  if (!found) return id ?? "";
  const code = BigInt("0x" + found[1])
    .toString(36)
    .padStart(10, "0")
    .toUpperCase();
  return (
    (desk === "rawalpindi" ? "RWP" : desk === "islamabad" ? "ISB" : "NG") +
    " " +
    code.slice(0, 4) +
    " " +
    code.slice(4, 7) +
    " " +
    code.slice(7)
  );
}
export function routeDistance(geometry, map) {
  const points = geometry?.coordinates;
  if (
    geometry?.type !== "LineString" ||
    !Array.isArray(points) ||
    points.length < 2
  )
    return null;
  let distance = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points.slice(i - 1, i + 1);
    const rad = (x) => (x * Math.PI) / 180;
    const x = rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2));
    const y = rad(b[1] - a[1]);
    distance += 6371 * Math.hypot(x, y);
  }
  return distance.toFixed(1) + " km";
}

export const panel = (title, html) =>
  '<section class="panel"><h2>' + title + "</h2>" + html + "</section>";
export const button = (name, act, style = "") =>
  '<button type="button" class="' +
  style +
  '" data-act="' +
  esc(act) +
  '">' +
  esc(name) +
  "</button>";
export const choices = (name, items, selected) =>
  '<div class="choices">' +
  items
    .map(
      (item) =>
        '<label><input type="radio" name="' +
        name +
        '" value="' +
        item +
        '" ' +
        (item === selected ? "checked" : "") +
        "><span>" +
        display(item) +
        "</span></label>",
    )
    .join("") +
  "</div>";
export const mapBox = (title = "Incident map") =>
  '<section class="mapframe"><div class="sectionbar"><h2>' +
  title +
  '</h2><span class="meta" id="mapdesk">Twin Cities</span></div><div id="map" class="maparea" aria-label="' +
  title +
  '"></div><div class="legend"><span><i class="square"></i>Incident location</span><span id="map-foot">Awaiting scene pin</span></div></section>';

export function coord(p) {
  return p
    ? "\u2066" + p[1].toFixed(4) + "° N, " + p[0].toFixed(4) + "° E\u2069"
    : "Awaiting scene pin";
}

export function assignments(rows) {
  return rows.length
    ? rows
        .map(
          (a) =>
            '<div class="detail"><div class="split"><strong>' +
            esc(a.unit_id) +
            " · " +
            display(a.capability) +
            "</strong>" +
            badge(a.status) +
            "</div><p>" +
            eta(a) +
            " · " +
            display(a.source) +
            " · " +
            time(a.updated_at) +
            "</p></div>",
        )
        .join("")
    : '<p class="empty">Awaiting a unit assignment.</p>';
}

export function facts(obj) {
  return (
    '<dl class="facts">' +
    Object.entries(obj)
      .map(
        ([k, v]) =>
          "<dt>" +
          display(k) +
          "</dt><dd>" +
          esc(
            typeof v === "string" &&
              ["reported", "denied", "unknown"].includes(v)
              ? translate(label(v))
              : (v ?? "Unknown"),
          ) +
          "</dd>",
      )
      .join("") +
    "</dl>"
  );
}
