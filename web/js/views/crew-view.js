/**
 * Restored Rescue Team: Crew Workspace (#crew) inside the original visual system:
 * - Same Rescue Team shell (Civilian / Rescue Team topbar, Dispatcher | Crew segmented switcher)
 * - Sentence-case heading, 2px dark rule, #FBFBF3 assignment cards, bordered status/hazard chips
 * - Muted brand Incident map panel showing unit start, scene pin, and route geometry
 * - Full status progression: Acknowledge / Decline -> Depart -> Arrive -> Clear + busy-unit notice
 */

import {
  el,
  clearNode,
  bdiMono,
  formatHumanCaseId,
  formatCoord,
  formatEta,
  formatTimestamp,
  assignmentRoute,
  uuid,
} from "../core/utils.js";
import { t, tStatus, tHazardKey, tHazardVal } from "../core/i18n.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { createMapMotion } from "../core/map-motion.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";
import { renderShell } from "./shell.js";
import { liveLocation } from "../core/live-location.js";

const BUSY_FIXTURE_UNITS = new Set(["RWP-A3", "ISB-A3"]);

export function mountCrewView(container) {
  let destroyed = false;
  let shellHandle = null;
  let brandMapHandle = null;
  let mapMotion = null;
  const displayedStatus = new Map();
  let framedAssignment = null;
  let pollTimer = null;
  let assignments = [];
  let actionBusy = false;
  let conflictMsg = "";
  let listMountEl = null;
  let cardKey = "";
  let gpsAssignment, gpsStatus = "off";
  const gps = liveLocation({
    getTarget() {
      const token = getState().sessions.crew?.token;
      if (!gpsAssignment || !token) return null;
      return { path: "/crew/assignments/" + encodeURIComponent(gpsAssignment) + "/location", token };
    },
    onState(state) {
      gpsStatus = state;
      if (!destroyed) renderAssignmentCards();
    },
    onError: (message) => pushToast({ message, tone: "rust" }),
  });

  const onVisibility = () => { if (document.hidden) gps.stop(); };
  document.addEventListener("visibilitychange", onVisibility);

  function teardown() {
    mapMotion?.destroy();
    mapMotion = null;
    displayedStatus.clear();
    if (brandMapHandle) {
      brandMapHandle.destroy();
      brandMapHandle = null;
    }
    if (shellHandle) {
      shellHandle.destroy();
      shellHandle = null;
    }
    framedAssignment = null;
  }

  function cleanupPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function makeRoleSwitcher() {
    return el(
      "div",
      { className: "seg-group seg-group-compact", style: "width:auto;", role: "group", "aria-label": "Rescue Team workspace" },
      el("button", { type: "button", className: "seg-btn", "aria-pressed": "false", onClick: () => navigate("dispatcher") }, t("subViewDispatcher")),
      el("button", { type: "button", className: "seg-btn", "aria-pressed": "true", onClick: () => navigate("crew") }, t("subViewCrew"))
    );
  }

  function renderLogin(errorMsg = "") {
    cleanupPoll();
    teardown();
    clearNode(container);

    const st = getState();
    shellHandle = renderShell({
      activeTab: "rescue",
      breadcrumb: t("bcCrew"),
      onLangChange: () => renderCurrent(),
      onMotionChange: () => renderCurrent(),
    });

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
    const submitBtn = el("button", { type: "submit", className: "btn btn-amber", style: "width:100%;" }, t("signInBtn"));

    const form = el(
      "form",
      {
        className: "login-panel",
        onSubmit: async (evt) => {
          evt.preventDefault();
          errBox.classList.add("hidden");
          submitBtn.disabled = true;
          try {
            const { data } = await api.signIn({ role: "crew", id: unitInput.value.trim(), passcode: passInput.value });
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
      el("h2", { className: "section-heading" }, t("staffLoginTitle")),
      el("p", { className: "field-hint", style: "margin:0;" }, t("crewLoginSub")),
      errBox,
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("crewIdLabel")), unitInput),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("passcodeLabel")), passInput),
      submitBtn,
      getState().health.mode === "fixture" && getState().health.ready
        ? el("div", { className: "field-hint" }, t("fixtureHintCrew"))
        : null
    );

    const pageHead = el(
      "div",
      { className: "rescue-head-row" },
      el("div", {}, el("h1", { className: "page-title page-title-compact" }, t("crewTitle")), el("p", { className: "page-subtitle" }, t("crewSubtitle"))),
      makeRoleSwitcher()
    );

    const main = el("main", { className: "page-container", id: "main-content", tabindex: "-1" }, pageHead, form);
    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);
  }

  function renderInboxShell() {
    cardKey = "";
    teardown();
    clearNode(container);
    const sess = getState().sessions.crew;
    if (!sess || !sess.token) {
      renderLogin();
      return;
    }

    shellHandle = renderShell({
      activeTab: "rescue",
      breadcrumb: t("bcCrew"),
      onLangChange: () => renderCurrent(),
      onMotionChange: () => renderCurrent(),
    });

    const pageHead = el(
      "div",
      { className: "rescue-head-row" },
      el(
        "div",
        {},
        el("h1", { className: "page-title page-title-compact" }, `${t("crewTitle")}: `, bdiMono(sess.unit_id)),
        el("p", { className: "page-subtitle" }, `Desk: ${sess.desk} · ${t("crewSubtitle")}`)
      ),
      el(
        "div",
        { className: "rescue-head-actions" },
        makeRoleSwitcher(),
        el("button", { type: "button", className: "underlined-action", onClick: pollInbox }, t("refreshStatus")),
        el(
          "button",
          {
            type: "button",
            className: "underlined-action",
            onClick: () => {
              gps.stop();
              gpsAssignment = null;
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
        ? el("div", { className: "notice notice-amber", style: "margin-top:16px;", role: "status" }, t("crewBusyNotice"))
        : null;

    listMountEl = el("div", { style: "display:flex;flex-direction:column;gap:14px;" });

    const mapBox = el("div", { className: "intake-map-canvas", style: "height:320px;" });
    const mapPanel = el(
      "div",
      { className: "map-panel" },
      el("div", { className: "map-panel-header" }, el("span", { className: "map-panel-title" }, t("incidentMapTitle")), el("span", { className: "map-panel-city" }, sess.desk.toUpperCase())),
      mapBox,
      el(
        "div",
        { className: "map-panel-legend" },
        el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-rust" }), t("legendScene")),
        el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-green" }), t("legendAvailable"))
      )
    );

    const grid = el("div", { className: "crew-grid" }, listMountEl, mapPanel);
    const main = el("main", { className: "page-container", id: "main-content", tabindex: "-1" }, pageHead, busyBanner, grid);
    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);

    brandMapHandle = initBrandLeafletMap(mapBox, {
      center: [33.66444, 73.08694],
      zoom: 12.5,
      zoomControl: true,
      scaleControl: true,
      attributionControl: true,
      interactive: true,
    });
    mapMotion = createMapMotion(brandMapHandle.map);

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
      // A GPS heartbeat moves the marker without replacing assignment controls.
      const nextCardKey = JSON.stringify(assignments.map(({ crew_gps, ...assignment }) => assignment));
      if (gpsAssignment && !assignments.some((a) => a.assignment_id === gpsAssignment &&
        ["acknowledged", "en_route", "arrived"].includes(a.status))) {
        gps.stop(false);
        gpsAssignment = null;
      }
      if (nextCardKey !== cardKey) {
        cardKey = nextCardKey;
        if (!actionBusy) renderAssignmentCards();
      }
      updateCrewMap();
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      if (err?.status === 401) {
        gps.stop(false);
        gpsAssignment = null;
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
      pushToast({ message: `Assignment ${action} recorded.` });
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
          el("button", { type: "button", className: "underlined-action", onClick: pollInbox }, t("conflictRefreshBtn"))
        )
      );
    }

    if (!assignments.length) {
      listMountEl.appendChild(el("div", { className: "crew-card", style: "color:var(--ink-2);" }, t("crewNoAssignment")));
      return;
    }

    for (const a of [...assignments].reverse()) {
      const humanId = formatHumanCaseId(a.case_id, sess?.desk);
      const before = displayedStatus.get(a.assignment_id);
      const statusChanged = (before != null && before !== a.status) || (before == null && a.status === "assigned");
      displayedStatus.set(a.assignment_id, a.status);
      const hazards = a.hazards || {};

      const actionButtons = [];
      if (a.status === "assigned") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-amber", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "acknowledge") }, t("crewAcknowledge")),
          el("button", { type: "button", className: "btn btn-rust", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "decline") }, t("crewDecline"))
        );
      } else if (a.status === "acknowledged") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-amber", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "depart") }, t("crewDepart"))
        );
      } else if (a.status === "en_route") {
        actionButtons.push(
          el("button", { type: "button", className: "btn btn-green", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "arrive") }, t("crewArrive"))
        );
      } else if (a.status === "arrived") {
        actionButtons.push(
          el("button", { type: "button", className: "btn", disabled: actionBusy, onClick: () => sendCrewAction(a.assignment_id, "clear") }, t("crewClear"))
        );
      }
      const live = gpsAssignment === a.assignment_id && gpsStatus !== "off";
      const locationControl = ["acknowledged", "en_route", "arrived"].includes(a.status)
        ? el("div", { className: "live-gps-control" },
          el("button", {
            type: "button", className: "btn", "aria-pressed": String(live),
            onClick: () => {
              if (gps.enabled) gps.stop();
              if (!live) {
                gpsAssignment = a.assignment_id;
                gps.start();
              }
            },
          }, t(live ? "gpsStop" : "gpsShare")),
          live ? el("p", { className: "field-hint", role: "status" },
            t(({ waiting: "gpsWaiting", ready: "gpsWaiting", live: "gpsLive", paused: "gpsPaused" })[gpsStatus])) : null)
        : null;

      listMountEl.appendChild(
        el(
          "article",
          { className: statusChanged ? "crew-card motion-crew-update" : "crew-card" },
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
            el("h2", { className: "section-heading" }, `${t("caseNumber")} `, bdiMono(humanId)),
            el("span", { className: a.status === "declined" ? "status-chip status-chip-rust" : a.status === "cleared" ? "status-chip status-chip-neutral" : "status-chip" }, tStatus(a.status))
          ),
          el(
            "div",
            { style: "display:flex;flex-wrap:wrap;gap:12px;font-size:0.875rem;color:var(--ink-1);" },
            el("span", {}, "ETA: ", el("strong", { className: "mono" }, formatEta(a.eta_seconds) || t("etaUnavailable"))),
            el("span", {}, "Pin: ", bdiMono(formatCoord(a.pin, 5))),
            el("span", {}, "Updated: ", bdiMono(formatTimestamp(a.updated_at)))
          ),
          el(
            "div",
            { style: "display:flex;flex-wrap:wrap;gap:6px;" },
            ...["injury", "fire", "trapped"].map((hk) => {
              const v = hazards[hk] || "unknown";
              const cls = v === "reported" ? "status-chip status-chip-rust" : v === "denied" ? "status-chip" : "status-chip status-chip-neutral";
              return el("span", { className: cls }, `${tHazardKey(hk)}: ${tHazardVal(v)}`);
            })
          ),
          a.confirmed_corrections?.incident_detail ? el("p", {dir: "auto"}, a.confirmed_corrections.incident_detail) : null,
          a.confirmed_corrections?.place_text ? el("p", {dir: "auto"}, a.confirmed_corrections.place_text) : null,
          a.dispatch_receipt_id
            ? el("div", { className: "field-hint" }, `${t("crewReceipt")}: `, bdiMono(a.dispatch_receipt_id))
            : null,
          actionButtons.length ? el("div", { className: "crew-actions" }, ...actionButtons) : null,
          locationControl
        )
      );
    }
  }

  function updateCrewMap() {
    if (!brandMapHandle || !mapMotion) return;
    const active = [...assignments].reverse().find((a) => a.status !== "cleared" && a.status !== "declined") || assignments[assignments.length - 1];
    const markers = [];
    const routes = [];
    if (active) {
      const live = Boolean(active.crew_gps);
      const unitPoint = active.crew_gps?.point || active.start;
      if (unitPoint) markers.push({
        id: "crew:" + active.assignment_id, point: unitPoint, style: live, live,
        create: (position) => window.L.circleMarker(position, {
          radius: 8, color: "#163632", fillColor: "#215E46", fillOpacity: 0.95, className: live ? "map-unit-live" : "",
        }).bindTooltip(document.createTextNode(t(live ? "gpsCrewLive" : "gpsCrewStart"))),
      });
      if (active.pin) markers.push({
        id: "scene:" + active.assignment_id, point: active.pin, style: active.status === "arrived",
        create: (position) => window.L.circleMarker(position, {
          radius: 8, color: "#FBFBF3", weight: 2, fillColor: "#B84328", fillOpacity: 1,
          className: active.status === "arrived" ? "map-unit-arrived" : "",
        }),
      });
      const route = assignmentRoute(active);
      if (route) routes.push({ ...route, id: active.assignment_id });
    }
    mapMotion.syncRoutes(routes);
    mapMotion.syncMarkers(markers);
    if (!active) return;
    const pts = markers.map(({ point }) => [point[1], point[0]]);
    if (!pts.length || framedAssignment === active.assignment_id) return;
    framedAssignment = active.assignment_id;
    if (pts.length >= 2) brandMapHandle.map.fitBounds(pts, { padding: [44, 44], maxZoom: 15, animate: false });
    else brandMapHandle.map.setView(pts[0], 14, { animate: false });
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
      document.removeEventListener("visibilitychange", onVisibility);
      gps.stop();
      cleanupPoll();
      teardown();
    },
  };
}
