/**
 * Mobile Crew Assignment View (#crew, Section C Milestone 3).
 * Login by crew ID, busy-unit state, assignment card with Leaflet 2D route map,
 * hazards, dispatch receipt, acknowledge/decline/depart/arrive/clear progression,
 * conflict/409 handling, and 1-second polling with full cleanup.
 */

import {
  el,
  clearNode,
  bdiMono,
  formatHumanCaseId,
  formatCoord,
  formatEta,
  formatTimestamp,
  buildSimulatedRoute,
  uuid,
} from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t, tStatus, tHazardKey, tHazardVal } from "../core/i18n.js";
import { api } from "../core/api.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { renderSharedHeader, renderSharedFooter } from "./landing-view.js";

const BUSY_FIXTURE_UNITS = new Set(["RWP-A3", "ISB-A3"]);

export function mountCrewView(container) {
  let destroyed = false;
  let pollTimer = null;
  let map = null;
  let routeGroup = null;
  let assignments = [];
  let actionBusy = false;
  let conflictMsg = "";
  let listMountEl = null;

  function cleanupMap() {
    if (map) {
      map.off();
      map.remove();
      map = null;
    }
    routeGroup = null;
  }

  function cleanupPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function renderLogin(errorMsg = "") {
    cleanupPoll();
    cleanupMap();
    clearNode(container);

    const st = getState();
    let unitId = "RWP-A2";
    let passcode = st.health.mode === "fixture" ? "fixture" : "";

    const unitInput = el("input", {
      className: "input mono",
      id: "crew-unit-input",
      value: unitId,
      onInput: (e) => {
        unitId = e.target.value.trim();
      },
    });
    const passInput = el("input", {
      className: "input",
      id: "crew-pass-input",
      type: "password",
      value: passcode,
      onInput: (e) => {
        passcode = e.target.value;
      },
    });
    const errBox = el("div", { className: `notice notice-rust ${errorMsg ? "" : "hidden"}`, role: "alert" }, errorMsg);
    const submitBtn = el("button", { type: "submit", className: "btn btn-primary", style: "width:100%;" }, t("signInBtn"));

    const form = el(
      "form",
      {
        className: "surface-panel",
        style: "display:flex;flex-direction:column;gap:14px;",
        onSubmit: async (evt) => {
          evt.preventDefault();
          errBox.classList.add("hidden");
          submitBtn.disabled = true;
          try {
            const { data } = await api.signIn({ role: "crew", id: unitId, passcode });
            setSession("crew", data);
            renderInboxShell();
          } catch (err) {
            errBox.textContent = err.detail || err.message;
            errBox.classList.remove("hidden");
          } finally {
            submitBtn.disabled = false;
          }
        },
      },
      el("h1", { className: "display-title", style: "margin:0;font-size:1.6rem;" }, t("crewTitle")),
      el("p", { style: "margin:0;font-size:13px;color:var(--ink-1);" }, t("crewLoginSub")),
      errBox,
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("crewIdLabel")), unitInput),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("passcodeLabel")), passInput),
      submitBtn,
      el("div", { className: "field-hint" }, t("fixtureHintCrew"))
    );

    const main = el("main", { className: "page-shell page-shell-narrow", id: "main-content", tabindex: "-1" }, form);
    container.append(renderSharedHeader("crew", () => renderCurrent()), main, renderSharedFooter());
  }

  function renderInboxShell() {
    clearNode(container);
    const sess = getState().sessions.crew;
    if (!sess || !sess.token) {
      renderLogin();
      return;
    }

    const mapBox = el("div", { className: "caller-map-box", style: "height:280px;" });
    listMountEl = el("div", { style: "display:flex;flex-direction:column;gap:14px;" });

    const topCard = el(
      "div",
      { className: "surface-panel", style: "display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;" },
      el(
        "div",
        {},
        el("h1", { className: "display-title", style: "margin:0;font-size:1.5rem;" }, bdiMono(sess.unit_id)),
        el("div", { style: "font-size:12px;color:var(--ink-2);" }, `Desk: ${sess.desk}`)
      ),
      el(
        "div",
        { style: "display:flex;gap:8px;" },
        el("button", { type: "button", className: "btn btn-compact", onClick: pollInbox }, icon("refresh", { size: 14 }), t("refreshStatus")),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              setSession("crew", null);
              assignments = [];
              renderLogin();
            },
          },
          t("signOutBtn")
        )
      )
    );

    const busyBanner =
      getState().health.mode === "fixture" && BUSY_FIXTURE_UNITS.has(sess.unit_id)
        ? el("div", { className: "notice notice-amber", role: "status" }, t("crewBusyNotice"))
        : null;

    const main = el(
      "main",
      { className: "page-shell page-shell-narrow", id: "main-content", tabindex: "-1", style: "display:flex;flex-direction:column;gap:14px;" },
      topCard,
      busyBanner,
      listMountEl,
      el("div", { className: "surface-panel" }, mapBox)
    );

    container.append(renderSharedHeader("crew", () => renderCurrent()), main, renderSharedFooter());

    if (window.L) {
      cleanupMap();
      map = window.L.map(mapBox, { center: [33.66444, 73.08694], zoom: 12, minZoom: 10, maxZoom: 18 });
      window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
      }).addTo(map);
      routeGroup = window.L.layerGroup().addTo(map);
      setTimeout(() => map && map.invalidateSize(false), 60);
    }

    pollInbox();
    cleanupPoll();
    pollTimer = setInterval(pollInbox, 1500);
  }

  async function pollInbox() {
    const sess = getState().sessions.crew;
    if (!sess || !sess.token || destroyed) return;
    try {
      const { data } = await api.listCrewAssignments(sess.token);
      if (destroyed) return;
      assignments = data.assignments || [];
      renderAssignmentCards();
      updateCrewMap();
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      if (err?.status === 401) {
        setSession("crew", null);
        renderLogin(t("sessionExpired"));
      }
    }
  }

  async function sendCrewAction(assignmentId, action) {
    const sess = getState().sessions.crew;
    if (!sess || !sess.token || actionBusy) return;
    actionBusy = true;
    conflictMsg = "";
    renderAssignmentCards();
    try {
      await api.crewAction(assignmentId, sess.token, { action, action_id: uuid() });
      pushToast({ message: `Assignment ${action} recorded.`, tone: action === "decline" ? "amber" : "safe" });
      await pollInbox();
    } catch (err) {
      conflictMsg = err.detail || err.message;
      pushToast({ message: conflictMsg, tone: "rust" });
      await pollInbox();
    } finally {
      actionBusy = false;
      if (!destroyed) renderAssignmentCards();
    }
  }

  function renderAssignmentCards() {
    if (!listMountEl || destroyed) return;
    clearNode(listMountEl);
    const sess = getState().sessions.crew;

    if (conflictMsg) {
      listMountEl.appendChild(
        el(
          "div",
          { className: "notice notice-rust", role: "alert" },
          el("span", {}, conflictMsg),
          el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: pollInbox }, t("conflictRefreshBtn"))
        )
      );
    }

    if (!assignments.length) {
      listMountEl.appendChild(el("div", { className: "surface-panel", style: "color:var(--ink-2);" }, t("crewNoAssignment")));
      return;
    }

    for (const a of [...assignments].reverse()) {
      const humanId = formatHumanCaseId(a.case_id, sess?.desk);
      const hazards = a.hazards || {};

      const actionButtons = [];
      if (a.status === "assigned") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-primary", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "acknowledge") }, t("crewAcknowledge")),
          el("button", { type: "button", className: "btn btn-danger", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "decline") }, t("crewDecline"))
        );
      } else if (a.status === "acknowledged") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-primary", style: "grid-column:span 2;", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "depart") }, t("crewDepart"))
        );
      } else if (a.status === "en_route") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-safe", style: "grid-column:span 2;", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "arrive") }, t("crewArrive"))
        );
      } else if (a.status === "arrived") {
        actionButtons.push(
          el("button", { type: "button", className: "btn", style: "grid-column:span 2;", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "clear") }, t("crewClear"))
        );
      }

      listMountEl.appendChild(
        el(
          "article",
          { className: "crew-card" },
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
            el("strong", { className: "display-title", style: "font-size:1.35rem;" }, `${t("caseNumber")} `, bdiMono(humanId)),
            el("span", { className: a.status === "declined" ? "chip chip-rust" : a.status === "cleared" ? "chip chip-neutral" : "chip chip-safe" }, tStatus(a.status))
          ),
          el(
            "div",
            { style: "display:flex;flex-wrap:wrap;gap:12px;font-size:13px;color:var(--ink-1);" },
            el("span", {}, "ETA: ", el("strong", { className: "mono" }, formatEta(a.eta_seconds) || t("etaUnavailable"))),
            el("span", {}, "Pin: ", bdiMono(formatCoord(a.pin, 5))),
            el("span", {}, "Updated: ", bdiMono(formatTimestamp(a.updated_at)))
          ),
          el(
            "div",
            { style: "display:flex;flex-wrap:wrap;gap:6px;" },
            ...["injury", "fire", "trapped"].map((hk) => {
              const v = hazards[hk] || "unknown";
              const cls = v === "reported" ? "chip chip-rust" : v === "denied" ? "chip chip-safe" : "chip chip-neutral";
              return el("span", { className: cls }, `${tHazardKey(hk)}: ${tHazardVal(v)}`);
            })
          ),
          a.dispatch_receipt_id
            ? el("div", { style: "font-size:11px;color:var(--ink-2);" }, `${t("crewReceipt")}: `, bdiMono(a.dispatch_receipt_id))
            : null,
          actionButtons.length ? el("div", { className: "crew-actions" }, ...actionButtons) : null
        )
      );
    }
  }

  function updateCrewMap() {
    if (!map || !routeGroup || !window.L) return;
    routeGroup.clearLayers();
    const active = [...assignments].reverse().find((a) => a.status !== "cleared" && a.status !== "declined") || assignments[assignments.length - 1];
    if (!active) return;

    const pts = [];
    if (Array.isArray(active.start)) {
      window.L.circleMarker([active.start[1], active.start[0]], { radius: 8, color: "#1C6B4B", fillColor: "#1C6B4B", fillOpacity: 0.9 }).addTo(routeGroup);
      pts.push([active.start[1], active.start[0]]);
    }
    if (Array.isArray(active.pin)) {
      window.L.circleMarker([active.pin[1], active.pin[0]], { radius: 9, color: "#B53827", fillColor: "#B53827", fillOpacity: 0.95 }).addTo(routeGroup);
      pts.push([active.pin[1], active.pin[0]]);
    }
    const rawCoords = active.route?.coordinates || (active.start && active.pin ? [active.start, active.pin] : null);
    if (rawCoords && rawCoords.length >= 2) {
      const coords = rawCoords.length <= 2 ? buildSimulatedRoute(rawCoords[0], rawCoords[rawCoords.length - 1], 24) : rawCoords;
      window.L.polyline(
        coords.map(([lng, lat]) => [lat, lng]),
        { color: "#1C6B4B", weight: 4, dashArray: active.source === "fixture" || rawCoords.length <= 2 ? "6 4" : undefined }
      ).addTo(routeGroup);
    }
    if (pts.length >= 2) map.fitBounds(pts, { padding: [44, 44], maxZoom: 15 });
    else if (pts.length === 1) map.setView(pts[0], 14);
  }

  function renderCurrent() {
    const sess = getState().sessions.crew;
    if (sess && sess.token) renderInboxShell();
    else renderLogin();
  }

  renderCurrent();

  return {
    destroy() {
      destroyed = true;
      cleanupPoll();
      cleanupMap();
    },
  };
}
