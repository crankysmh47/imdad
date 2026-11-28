import { api } from "../core/api.js";
import { el, formatCoord, formatTimestamp } from "../core/utils.js";
import { tStatus } from "../core/i18n.js";

export function createRoster(token) {
  const rows = el("ul", { className: "roster-rows" });
  const status = el("p", { role: "status", className: "field-hint" });
  const id = el("input", { className: "input", required: true, maxlength: 24 });
  const name = el("input", { className: "input", required: true, maxlength: 80 });
  const point = el("input", { className: "input", required: true, placeholder: "73.0755, 33.6420" });
  const options = (values) => el("select", { className: "input" },
    ...values.map((v) => el("option", { value: v }, v.replaceAll("_", " "))));
  const capability = options(["ambulance", "fire", "rescue"]);
  const state = options(["available", "busy", "off_duty", "retired"]);
  const form = el("form", { className: "field", onSubmit: async (event) => {
    event.preventDefault();
    try {
      await api.saveUnit(token, { unit_id: id.value, name: name.value, capability: capability.value,
        state: state.value, start: point.value.split(",").map(Number) });
      status.textContent = "Unit saved.";
      await refresh(true);
    } catch (error) { status.textContent = error.detail || error.message; }
  } }, ...[["Unit ID", id], ["Display name", name], ["Service", capability], ["Availability", state],
    ["Base longitude, latitude", point]].map(([label, input]) => el("label", {}, el("span", { className: "field-label" }, label), input)),
  el("button", { type: "submit", className: "btn btn-amber" }, "Save unit"));
  const element = el("details", { className: "desk-roster", onToggle: () => { if (element.open) void refresh(); } },
    el("summary", {}, "Unit roster"), el("div", { className: "roster-body" }, status, rows, form));
  let pending = false;
  let previous = "";
  async function refresh(force = false) {
    if (pending || (!force && rows.contains(document.activeElement))) return;
    pending = true;
    try {
      const { data } = await api.listUnits(token);
      const key = JSON.stringify(data.units);
      if (previous === key) return;
      previous = key;
      rows.replaceChildren(...data.units.map((unit) => el("li", {},
        el("button", { type: "button", className: "underlined-action", onClick: () => {
          id.value = unit.unit_id; name.value = unit.name; capability.value = unit.capability;
          state.value = unit.state; point.value = unit.start.join(", "); name.focus();
        } }, unit.name === unit.unit_id ? unit.name : unit.name + " · " + unit.unit_id),
        el("span", {}, " · " + unit.capability + " · " + (unit.status ? tStatus(unit.status) : unit.state.replaceAll("_", " "))),
        unit.crew_gps ? el("small", {}, formatCoord(unit.crew_gps.point) + " · " + formatTimestamp(unit.crew_gps.at) +
          (unit.crew_gps.accuracy == null ? "" : " · ±" + Math.round(unit.crew_gps.accuracy) + " m")) : null,
        unit.status ? el("small", {}, (unit.crew_gps ? "Live location · " : "No live fix · ") + "Assignment updated " + formatTimestamp(unit.updated_at)) : null
      )));
    } catch (error) {
      status.textContent = error.detail || error.message;
    } finally { pending = false; }
  }
  return { element, refresh };
}
