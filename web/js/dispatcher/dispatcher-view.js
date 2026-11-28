/**
 * Restored Dispatcher View (#dispatcher / "Rawalpindi dispatch desk") on light #F4F3EA ground:
 * - Global topbar + breadcrumb/PKT clock + footer via shell.js
 * - Compact sentence-case heading ("Rawalpindi dispatch desk") + Dispatcher/Crew switcher +
 *   Rawalpindi/Islamabad switcher + "Sign out" underlined link + 2px dark rule
 * - Deep-green voice strip (#163632) directly under page head
 * - Resizable 3-pane workspace: Incoming reports table (left), Incident map panel (center),
 *   thick-ruled Incident analysis & dispatch panel (right)
 */

import { el, clearNode, assignmentRoute, buildSimulatedRoute, formatHumanCaseId, suggestedDispatchUnit, uuid } from "../core/utils.js";
import { t, tStatus } from "../core/i18n.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import {
  getState,
  subscribe,
  setSession,
  patchDispatcher,
  setCaseDetail,
  getSavedPaneWidths,
  savePaneWidths,
  pushToast,
} from "../core/store.js";
import { createRoster } from "./roster.js";
import { renderShell } from "../views/shell.js";
import { loadGazetteer, matchLocations, nearestLandmark } from "./gazetteer.js";
import { createVoiceStrip } from "./voice-strip.js";
import { createMapChrome } from "./map-rulers.js";
import { createMapFallback2D } from "./map-fallback-2d.js";
import { createLocatingController } from "./locating-sequence.js";
import { createQueuePane, sortCasesByUrgency } from "./queue-pane.js";
import { createAnalysisPane } from "./analysis-pane.js";
import { runSixtySecondDemo, triggerScriptedCallerVoiceTurn } from "../demo/walkthrough.js";

const FIXTURE_BUSY_MAP_UNITS = {
  rawalpindi: [{ unit_id: "RWP-A3", capability: "ambulance", start: [73.069, 33.6247], eta_seconds: 180, busy: true }],
  islamabad: [{ unit_id: "ISB-A3", capability: "ambulance", start: [73.0715, 33.6991], eta_seconds: 180, busy: true }],
};

export function mountDispatcherView(container, { onOpenPalette = () => {}, onOpenShortcuts = () => {} } = {}) {
  let destroyed = false;
  let shellHandle = null;
  let pollTimer = null;
  let statusTimer = null;
  let gazetteerEntries = [];
  let mapEngine = null;
  let mapChrome = null;
  let voiceStrip = null;
  let queuePane = null;
  let analysisPane = null;
  let roster = null;
  let workspaceEl = null;
  let setMobileTabFn = null;
  let mobileTab = "queue";
  let drawerOpen = false;
  let userClosedCase = false;
  let lastLocatedKey = null;
  let lastLocatingTarget = null;
  let pendingDropLocalPin = false;
  let polling = false;
  let caseRequest = null;
  let loadingCaseId = null;

  const locatingCtrl = createLocatingController({
    onPhaseChange: (phase, run) => {
      if (destroyed || !mapEngine) return;
      if (phase === "converging" && run.target?.coords) {
        mapEngine.flyLock(run.target.coords);
      } else if (phase === "locked" && run.target?.coords) {
        lastLocatingTarget = run.target;
        if (run.reducedMotion || run.skipped) {
          mapEngine.flyLock(run.target.coords);
        }
        renderSelectedCaseOnMap();
        renderAnalysis();
      }
    },
    onFrame: (frame) => {
      if (destroyed || !mapChrome) return;
      mapChrome.renderLocatingFrame(frame, (coords) => (mapEngine ? mapEngine.project(coords) : null));
    },
    onComplete: () => {
      if (destroyed) return;
      renderAnalysis();
    },
  });

  function cleanupWorkbench() {
    locatingCtrl.cancel();
    caseRequest?.abort();
    caseRequest = null;
    loadingCaseId = null;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (statusTimer) {
      clearInterval(statusTimer);
      statusTimer = null;
    }
    if (voiceStrip) {
      voiceStrip.destroy();
      voiceStrip = null;
    }
    if (mapEngine) {
      mapEngine.destroy();
      mapEngine = null;
    }
    if (mapChrome) {
      mapChrome.destroy();
      mapChrome = null;
    }
    if (shellHandle) {
      shellHandle.destroy();
      shellHandle = null;
    }
    roster = null;
    queuePane = null;
    analysisPane = null;
    workspaceEl = null;
    setMobileTabFn = null;
  }

  function makeRoleSwitcher(activeRole = "dispatcher") {
    return el(
      "div",
      { className: "seg-group seg-group-compact", style: "width:auto;", role: "group", "aria-label": "Rescue Team workspace" },
      el(
        "button",
        {
          type: "button",
          className: "seg-btn",
          "aria-pressed": activeRole === "dispatcher" ? "true" : "false",
          onClick: () => navigate("dispatcher"),
        },
        t("subViewDispatcher")
      ),
      el(
        "button",
        {
          type: "button",
          className: "seg-btn",
          "aria-pressed": activeRole === "crew" ? "true" : "false",
          onClick: () => navigate("crew"),
        },
        t("subViewCrew")
      )
    );
  }

  function renderLoginScreen(errorMessage = "", initialDesk = "rawalpindi") {
    cleanupWorkbench();
    clearNode(container);

    const state = getState();
    shellHandle = renderShell({
      activeTab: "rescue",
      breadcrumb: t("bcDispatcher"),
      onLangChange: () => renderLoginScreen(errorMessage, deskVal),
      onMotionChange: () => renderLoginScreen(errorMessage, deskVal),
    });

    let deskVal = initialDesk;
    let passVal = state.health.mode === "fixture" ? "imdad" : "";

    const deskBtns = {};
    const deskSeg = el(
      "div",
      { className: "seg-group", role: "group", "aria-label": t("deskIdLabel") },
      ...["rawalpindi", "islamabad"].map((id) => {
        const b = el(
          "button",
          {
            type: "button",
            className: "seg-btn",
            "aria-pressed": deskVal === id ? "true" : "false",
            onClick: () => {
              deskVal = id;
              Object.entries(deskBtns).forEach(([k, btn]) => btn.setAttribute("aria-pressed", k === id ? "true" : "false"));
            },
          },
          id === "rawalpindi" ? t("deskRawalpindi") : t("deskIslamabad")
        );
        deskBtns[id] = b;
        return b;
      })
    );

    const passInput = el("input", {
      className: "input",
      id: "ops-login-pass",
      type: "password",
      value: passVal,
      autocomplete: "current-password",
      onInput: (e) => {
        passVal = e.target.value;
      },
    });
    const errBox = el("div", { className: `notice notice-rust ${errorMessage ? "" : "hidden"}`, role: "alert" }, errorMessage);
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
            const { data } = await api.signIn({ role: "dispatcher", id: deskVal, passcode: passInput.value });
            setSession("dispatcher", data);
            renderWorkbench();
          } catch (err) {
            errBox.textContent = err.detail || err.message;
            errBox.classList.remove("hidden");
          } finally {
            submitBtn.disabled = false;
          }
        },
      },
      el("h2", { className: "section-heading" }, t("staffLoginTitle")),
      el("p", { className: "field-hint", style: "margin:0;" }, t("dispatcherLoginSub")),
      errBox,
      el("div", { className: "field" }, el("span", { className: "field-label" }, t("deskLabel")), deskSeg),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("passcodeLabel")), passInput),
      submitBtn,
      getState().health.mode === "fixture" && getState().health.ready
        ? el("div", { className: "field-hint" }, t("fixtureHintDesk"))
        : null
    );

    const pageHead = el(
      "div",
      { className: "rescue-head-row" },
      el(
        "div",
        {},
        el("h1", { className: "page-title page-title-compact" }, t("deskTitleRwp")),
        el("p", { className: "page-subtitle" }, t("deskSubtitle"))
      ),
      makeRoleSwitcher("dispatcher")
    );

    const main = el("main", { className: "page-container", id: "main-content", tabindex: "-1" }, pageHead, form);
    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);
  }

  function getSelectedCase() {
    const st = getState().dispatcher;
    return st.selectedCaseId ? st.caseDetails[st.selectedCaseId] || null : null;
  }

  function renderSelectedCaseOnMap() {
    if (!mapEngine || destroyed) return;
    const st = getState();
    const caseView = getSelectedCase();
    const desk = st.sessions.dispatcher?.desk || "rawalpindi";

    if (!caseView) {
      const busyUnits = st.health.mode === "fixture" ? FIXTURE_BUSY_MAP_UNITS[desk] || [] : [];
      mapEngine.renderData({ units: busyUnits });
      return;
    }

    const candidates = caseView.candidates || [];
    const recUnit = suggestedDispatchUnit(caseView);
    const selUnitId = st.dispatcher.selectedUnitId || recUnit?.unit_id || null;

    const mapUnits = candidates.map((c) => ({
      ...c,
      busy: false,
      recommended: recUnit && c.unit_id === recUnit.unit_id,
      selected: c.unit_id === selUnitId,
    }));

    if (st.health.mode === "fixture") {
      for (const bu of FIXTURE_BUSY_MAP_UNITS[caseView.desk] || []) {
        if (!mapUnits.some((u) => u.unit_id === bu.unit_id)) mapUnits.push(bu);
      }
    }

    let route = null;
    for (const a of caseView.assignments || []) {
      if (!a.crew_gps?.point) continue;
      const idx = mapUnits.findIndex((unit) => unit.unit_id === a.unit_id);
      if (idx !== -1) mapUnits.splice(idx, 1);
      mapUnits.push({ ...a, start: a.crew_gps.point, busy: true, source: "gps" });
    }
    const latestActiveAssign = [...(caseView.assignments || [])].reverse().find((a) => a.status !== "declined" && a.status !== "cleared");
    const suggestion = caseView.location_suggestion;
    const suggestedPin = !caseView.pin_confirmed && suggestion?.name ? suggestion.reference : null;
    const draftPin = st.dispatcher.localPins[caseView.case_id];
    const targetPin = draftPin || caseView.pin || suggestedPin || lastLocatingTarget?.coords || null;
    const previewUnit = latestActiveAssign || candidates.find((unit) => unit.unit_id === selUnitId);
    const previewStart = previewUnit?.crew_gps?.point || previewUnit?.start;

    const assignedRoute = latestActiveAssign && assignmentRoute(latestActiveAssign);
    if (assignedRoute && !draftPin) {
      route = {
        ...assignedRoute,
        label: assignedRoute.simulated ? t("routeSimulatedLabel") : latestActiveAssign.source === "cached" ? t("routeCachedLabel") : t("routeOsrmLabel"),
        unit: latestActiveAssign,
      };
    } else if (caseView.pin_confirmed && !draftPin && targetPin && Array.isArray(previewStart)) {
      const fixture = st.health.mode === "fixture";
      route = {
        coords: fixture ? buildSimulatedRoute(previewStart, targetPin, 28) : [previewStart, targetPin],
        simulated: true,
        label: t(fixture ? "routeSimulatedLabel" : "routeDirectionLabel"),
        unit: previewUnit,
      };
    }

    const landmark = caseView.pin ? nearestLandmark(caseView.pin, gazetteerEntries) : null;
    const incident = targetPin
      ? {
          caseId: caseView.case_id,
          confirmed: caseView.pin_confirmed && !draftPin,
          coords: targetPin,
          typeLabel: (caseView.assessment?.tags || []).join(" / ") || tStatus(caseView.status),
          place: draftPin ? t("sourceLocalPin") : caseView.spoken_scene || caseView.assessment?.place_text || lastLocatingTarget?.name || landmark?.name || "Scene pin",
          sourceLabel: draftPin ? t("locationApproximate") : caseView.spoken_scene && !caseView.pin_confirmed
            ? t("sourceGazetteer") : caseView.pin ? t("sourceApi") : t("locationApproximate"),
        }
      : null;

    mapEngine.renderData({
      incident,
      witnessPin: caseView.caller_gps?.point || caseView.witness_pin || null,
      units: mapUnits,
      route,
    });
  }

  function triggerLocatingForCase(caseView, { force = false, phraseOverride = null, variant = "full" } = {}) {
    if (!caseView || !mapEngine || destroyed) return;
    const latestCallerTurn = [...(caseView.turns || [])].reverse().find((tr) => tr.role === "caller");
    const suggestion = caseView.location_suggestion;
    const textToScan = phraseOverride || suggestion?.evidence || caseView.assessment?.place_text || latestCallerTurn?.text || "";
    const locateKey = `${caseView.case_id}:${(caseView.pin || suggestion?.reference)?.join(",") || ""}:${textToScan}`;
    if (!force && locateKey === lastLocatedKey) return;
    lastLocatedKey = locateKey;

    const gazMatch = matchLocations(textToScan, gazetteerEntries, { preferredDesk: caseView.desk, limit: 4 });
    let target = null;
    const candidates = gazMatch.candidates.map((match) => ({
      name: match.entry.name, coords: match.reference, isTarget: match === gazMatch.best,
    }));

    if (Array.isArray(caseView.pin)) {
      const near = nearestLandmark(caseView.pin, gazetteerEntries);
      target = {
        name: caseView.spoken_scene || gazMatch.best?.entry?.name || near?.name || "Caller scene pin",
        coords: caseView.pin,
        source: "api",
        confirmed: caseView.pin_confirmed,
      };
    } else if (!phraseOverride && suggestion?.name && Array.isArray(suggestion.reference)) {
      target = { name: suggestion.name, coords: suggestion.reference, source: "gazetteer" };
    } else if ((!suggestion || phraseOverride) && gazMatch.best) {
      target = {
        name: [gazMatch.best.entry.name, gazMatch.best.qualifier].filter(Boolean).join(" · "),
        coords: gazMatch.best.reference,
        source: "gazetteer",
      };
    }

    mapChrome?.renderLocatingFrame(null);
    lastLocatingTarget = target;
    renderSelectedCaseOnMap();
    renderAnalysis();
    locatingCtrl.start({
      phrase: gazMatch.best?.matchedAlias || target?.name || textToScan.slice(0, 32),
      target,
      candidates,
      reducedMotion: getState().reducedMotion,
      variant,
    });
  }

  function renderQueue() {
    if (!queuePane || destroyed) return;
    const st = getState().dispatcher;
    queuePane.render({
      cases: st.cases,
      detailsMap: st.caseDetails,
      selectedCaseId: st.selectedCaseId,
      newCaseIds: st.newCaseIds,
    });
  }

  function syncWorkspaceCaseLayout() {
    if (!workspaceEl || destroyed) return;
    const hasCase = Boolean(getState().dispatcher.selectedCaseId);
    const prev = workspaceEl.classList.contains("has-active-case");
    workspaceEl.classList.toggle("has-active-case", hasCase);
    if (prev !== hasCase && mapEngine) {
      setTimeout(() => mapEngine && !destroyed && mapEngine.resize(), 40);
    }
  }

  function renderAnalysis() {
    if (!analysisPane || destroyed) return;
    const st = getState().dispatcher;
    const caseView = getSelectedCase();
    analysisPane.render({
      caseView,
      loading: loadingCaseId === st.selectedCaseId && Boolean(loadingCaseId),
      token: getState().sessions.dispatcher?.token,
      selectedUnitId: st.selectedUnitId,
      localPin: caseView ? st.localPins[caseView.case_id] || null : null,
      conflict: st.conflict,
      locatingTarget: lastLocatingTarget,
    });
    syncWorkspaceCaseLayout();
  }

  function bindVoiceToSelectedCase() {
    if (!voiceStrip || destroyed) return;
    const st = getState();
    const caseView = getSelectedCase();
    const token = st.sessions.dispatcher?.token || "";
    const latestCallerTurn = [...(caseView?.turns || [])].reverse().find((tr) => tr.role === "caller");
    const hasDemoCallerToken = Boolean(caseView?.case_id && st.dispatcher.demoCallerTokens?.[caseView.case_id]);
    voiceStrip.bindCase({
      caseId: caseView?.case_id || null,
      token,
      latestCallerTurnText: latestCallerTurn?.text || "",
      waiting: Boolean(caseView?.call_waiting),
      latestRecordingId: caseView?.media?.filter((item) => item.kind === "voice").at(-1)?.id || null,
      hasDemoCallerToken,
    });
  }

  async function selectCase(caseId, { focusMap = true, runLocating = false } = {}) {
    const st = getState();
    const session = st.sessions.dispatcher;
    if (!caseId || !session?.token || (st.dispatcher.selectedCaseId === caseId && caseRequest)) return;

    userClosedCase = false;
    const switching = st.dispatcher.selectedCaseId !== caseId;
    caseRequest?.abort();
    const request = new AbortController();
    caseRequest = request;
    loadingCaseId = caseId;
    const newSet = new Set(st.dispatcher.newCaseIds);
    newSet.delete(caseId);
    patchDispatcher({ selectedCaseId: caseId, selectedUnitId: null, conflict: null, newCaseIds: newSet });
    if (switching) {
      locatingCtrl.cancel();
      mapEngine?.stopMotion();
      lastLocatingTarget = null;
      pendingDropLocalPin = false;
    }
    drawerOpen = false;
    if (queuePane) queuePane.setDrawerOpen(false);
    renderQueue();
    if (switching) {
      bindVoiceToSelectedCase();
      renderAnalysis();
      renderSelectedCaseOnMap();
      if (focusMap && getSelectedCase()?.pin) mapEngine?.fitIncidentAndUnit();
    }

    try {
      const previous = st.dispatcher.caseDetails[caseId];
      const { data, latencyMs } = await api.getCase(caseId, session.token, { signal: request.signal, retries: 0 });
      if (destroyed || request.signal.aborted || getState().sessions.dispatcher !== session ||
          getState().dispatcher.selectedCaseId !== caseId) return;
      loadingCaseId = null;
      if (st.dispatcher.caseDetails[caseId] !== previous) return;
      const changed = JSON.stringify(data) !== JSON.stringify(previous);
      if (!changed) {
        if (runLocating && switching) triggerLocatingForCase(data);
        return;
      }
      setCaseDetail(data);
      patchDispatcher({ lastLatencyMs: latencyMs, connectionStatus: "connected" });
      bindVoiceToSelectedCase();
      renderQueue();
      renderAnalysis();
      renderSelectedCaseOnMap();
      if (runLocating) {
        triggerLocatingForCase(data, { force: false });
      } else if (focusMap && switching && !previous?.pin && data.pin && mapEngine) {
        mapEngine.fitIncidentAndUnit();
      }
    } catch (err) {
      if (!destroyed && !request.signal.aborted && getState().sessions.dispatcher === session &&
          getState().dispatcher.selectedCaseId === caseId) handleApiError(err);
    } finally {
      if (caseRequest === request) {
        caseRequest = null;
        if (loadingCaseId === caseId) {
          loadingCaseId = null;
          renderAnalysis();
        }
      }
    }
  }

  async function pollOnce() {
    const st = getState();
    const session = st.sessions.dispatcher;
    if (!session?.token || destroyed || polling) return;

    polling = true;
    try {
      const { data, latencyMs } = await api.listCases(session.token);
      if (destroyed || getState().sessions.dispatcher !== session) return;
      const cases = data.cases || [];
      if (roster?.element.open) void roster.refresh();
      const queueChanged = JSON.stringify(cases) !== JSON.stringify(st.dispatcher.cases);
      const seen = st.dispatcher.seenCaseIds;
      const newIds = new Set(st.dispatcher.newCaseIds);

      for (const c of cases) {
        if (!seen.has(c.case_id)) {
          if (seen.size > 0) {
            newIds.add(c.case_id);
          }
          seen.add(c.case_id);
        }
      }

      patchDispatcher({
        cases,
        newCaseIds: newIds,
        connectionStatus: "connected",
        lastLatencyMs: latencyMs,
        lastPollAt: Date.now(),
      });

      if (queueChanged) renderQueue();
      const selected = getState().dispatcher.selectedCaseId;
      if (!selected && cases.length && !userClosedCase) {
        const sorted = sortCasesByUrgency(cases, getState().dispatcher.caseDetails);
        void selectCase(sorted[0].case_id);
      } else if (selected && !caseRequest) {
        const previous = st.dispatcher.caseDetails[selected];
        const { data: detail } = await api.getCase(selected, session.token, { retries: 0 });
        if (destroyed || getState().sessions.dispatcher !== session || getState().dispatcher.selectedCaseId !== selected ||
            caseRequest || st.dispatcher.caseDetails[selected] !== previous ||
            JSON.stringify(detail) === JSON.stringify(previous)) return;
        setCaseDetail(detail);
        renderAnalysis();
        renderSelectedCaseOnMap();
        bindVoiceToSelectedCase();
        if (!pendingDropLocalPin && !getState().dispatcher.localPins[selected]) triggerLocatingForCase(detail);
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      polling = false;
    }
  }

  function handleApiError(err) {
    if (destroyed || err?.code === "ABORTED") return;
    if (err?.status === 401) {
      setSession("dispatcher", null);
      renderLoginScreen(t("sessionExpired"));
      return;
    }
    if (err?.status === 409) {
      patchDispatcher({ conflict: { message: err.detail || err.message, code: 409 } });
      renderAnalysis();
      pushToast({ message: err.detail || "State conflict", tone: "rust" });
      return;
    }
    if (err?.status === 0) {
      patchDispatcher({ connectionStatus: "disconnected" });
      return;
    }
    pushToast({ message: err?.detail || err?.message || "Action failed", tone: "rust" });
  }

  async function runCaseAction(action, extra = {}, { undoAction = null, targetCaseId = null } = {}) {
    const st = getState();
    const token = st.sessions.dispatcher?.token;
    const caseId = targetCaseId || st.dispatcher.selectedCaseId;
    if (!token || !caseId) return null;

    const actionId = uuid();
    const routingChrome = caseId === st.dispatcher.selectedCaseId && ["confirm_pin", "approve"].includes(action) ? mapChrome : null;
    if (routingChrome) routingChrome.setNotice(t(action === "confirm_pin" ? "routingUnits" : "routingAssignment"));
    try {
      const { data } = await api.caseAction(caseId, token, { action, action_id: actionId, ...extra });
      if (destroyed) return null;
      setCaseDetail(data);
      patchDispatcher({ conflict: null });
      renderQueue();
      renderAnalysis();
      renderSelectedCaseOnMap();
      if (undoAction) {
        pushToast({
          message: `Case ${action}d.`,
          actionLabel: t("undoBtn"),
          onAction: () => runCaseAction(undoAction.action, undoAction.extra, { targetCaseId: caseId }),
        });
      }
      return data;
    } catch (err) {
      handleApiError(err);
      return null;
    } finally {
      if (routingChrome === mapChrome) routingChrome?.setNotice("");
    }
  }

  function initMapEngine(mapCanvasEl) {
    mapEngine?.destroy();
    clearNode(mapCanvasEl);
    mapEngine = createMapFallback2D({
      containerEl: mapCanvasEl,
      chrome: mapChrome,
      getReducedMotion: () => getState().reducedMotion,
      onSelectUnit: handleUnitSelect,
      onMapClick: handleMapClick,
    });
    mapEngine.flyToDesk(getState().sessions.dispatcher?.desk || "rawalpindi");
    renderSelectedCaseOnMap();
  }

  function handleUnitSelect(unitId) {
    patchDispatcher({ selectedUnitId: unitId });
    renderAnalysis();
    renderSelectedCaseOnMap();
  }

  function handleMapClick(coords) {
    if (locatingCtrl.isActive()) {
      if (!pendingDropLocalPin) {
        locatingCtrl.skip();
        return;
      }
      locatingCtrl.cancel();
    }
    if (!pendingDropLocalPin) return;
    pendingDropLocalPin = false;
    const caseId = getState().dispatcher.selectedCaseId;
    if (!caseId) return;
    const nextLocal = { ...getState().dispatcher.localPins, [caseId]: coords };
    patchDispatcher({ localPins: nextLocal });
    renderSelectedCaseOnMap();
    renderAnalysis();
    if (window.innerWidth <= 767) setMobileTabFn?.("case");
    pushToast({ message: t("manualPinNote") });
  }

  async function renderWorkbench() {
    cleanupWorkbench();
    clearNode(container);

    const state = getState();
    const session = state.sessions.dispatcher;
    if (!session || !session.token) {
      renderLoginScreen();
      return;
    }

    shellHandle = renderShell({
      activeTab: "rescue",
      breadcrumb: t("bcDispatcher"),
      fluid: true,
      onLangChange: () => renderWorkbench(),
      onMotionChange: () => {
        if (voiceStrip) voiceStrip.refreshPrefs();
        renderWorkbench();
      },
    });

    if (!gazetteerEntries.length) {
      try {
        gazetteerEntries = await loadGazetteer();
      } catch {
        gazetteerEntries = [];
      }
    }
    if (destroyed) return;

    const connText = el("span", {}, t("connected"));
    const connLatency = el("span", { className: "mono" }, "");
    let lastConnection = "connected";
    let showRecoveryUntil = 0;
    const connPill = el(
      "span",
      { className: "disp-conn-pill hidden", dataset: { status: "connected" } },
      el("span", { className: "disp-conn-dot" }),
      connText,
      connLatency
    );

    const switchDesk = async (nextDesk) => {
      if (nextDesk === getState().sessions.dispatcher?.desk) return;
      locatingCtrl.cancel();
      userClosedCase = false;
      if (getState().health.mode === "fixture") {
        try {
          const { data } = await api.signIn({ role: "dispatcher", id: nextDesk, passcode: "imdad" });
          setSession("dispatcher", data);
          patchDispatcher({ cases: [], caseDetails: {}, selectedCaseId: null, selectedUnitId: null, conflict: null, seenCaseIds: new Set(), newCaseIds: new Set() });
          if (mapEngine) mapEngine.flyToDesk(nextDesk);
          renderWorkbench();
        } catch (err) {
          handleApiError(err);
        }
      } else {
        setSession("dispatcher", null);
        renderLoginScreen("", nextDesk);
      }
    };

    const deskSwitch = el(
      "div",
      { className: "seg-group seg-group-compact", style: "width:auto;", role: "group", "aria-label": t("deskLabel") },
      el(
        "button",
        { type: "button", className: "seg-btn", "aria-pressed": session.desk === "rawalpindi" ? "true" : "false", onClick: () => switchDesk("rawalpindi") },
        t("deskRawalpindi")
      ),
      el(
        "button",
        { type: "button", className: "seg-btn", "aria-pressed": session.desk === "islamabad" ? "true" : "false", onClick: () => switchDesk("islamabad") },
        t("deskIslamabad")
      )
    );

    const runDemoAction = async () => {
      try {
        await runSixtySecondDemo({
          onStepNotice: (msg) => pushToast({ message: msg, durationMs: 3200 }),
          onCaseReady: async (caseId) => {
            await pollOnce();
            await selectCase(caseId, { runLocating: true });
          },
        });
        await pollOnce();
      } catch (err) {
        handleApiError(err);
      }
    };

    const drawerBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-compact disp-drawer-toggle",
        onClick: () => {
          drawerOpen = !drawerOpen;
          if (queuePane) queuePane.setDrawerOpen(drawerOpen);
        },
      },
      t("queueTitle")
    );

    roster = createRoster(session.token);
    const handoverItems = el("div", { className: "field-hint" });
    const handover = state.health.mode === "live" ? el("details", {
      onToggle: async (event) => {
        if (!event.currentTarget.open) return;
        handoverItems.textContent = "Loading handover…";
        try {
          const { data } = await api.handover(session.token);
          if (destroyed || getState().sessions.dispatcher !== session) return;
          clearNode(handoverItems);
          for (const item of data.open_cases) {
            const info = [tStatus(item.status), item.last_action?.type,
              ...item.unresolved_questions, ...item.pending_resources].filter(Boolean).join(" · ");
            handoverItems.append(el("div", {},
              el("button", { type: "button", className: "underlined-action", onClick: () => selectCase(item.case_id) },
                formatHumanCaseId(item.case_id, data.desk)), ` ${info.replaceAll("_", " ")}`));
          }
          if (!data.open_cases.length) handoverItems.textContent = "No open cases.";
        } catch (error) {
          if (!destroyed) handoverItems.textContent = error.detail || error.message;
        }
      },
    }, el("summary", {}, "Shift handover"), handoverItems) : null;

    const pageHead = el(
      "div",
      { className: "disp-page-head" },
      el(
        "div",
        {},
        el("h1", { className: "page-title page-title-compact" }, session.desk === "islamabad" ? t("deskTitleIsb") : t("deskTitleRwp")),
        el("p", { className: "page-subtitle" }, t("deskSubtitle")),
        handover
      ),
      el(
        "div",
        { className: "disp-head-controls" },
        drawerBtn,
        connPill,
        roster.element,
        makeRoleSwitcher("dispatcher"),
        deskSwitch,
        el(
          "button",
          {
            type: "button",
            className: "underlined-action",
            style: "font-size:0.875rem;",
            onClick: () => {
              setSession("dispatcher", null);
              renderLoginScreen();
            },
          },
          t("signOutBtn")
        )
      )
    );

    // Passive Caller Audio & Voice Message Monitor strip
    voiceStrip = createVoiceStrip({
      getReducedMotion: () => getState().reducedMotion,
      getMode: () => getState().health.mode,
      getGazetteer: () => gazetteerEntries,
      onLocationHover: (entry) => {
        if (entry && mapChrome) mapChrome.updateReadout(entry.coords);
      },
      onLocationSelect: (entry) => {
        const cv = getSelectedCase();
        if (cv && entry) triggerLocatingForCase(cv, { force: true, phraseOverride: entry.name });
      },
      onFinalTurn: () => { void pollOnce(); },
      onSimulateCallerTurn: async () => {
        const st = getState();
        const caseId = st.dispatcher.selectedCaseId;
        if (!caseId) return;
        const callerToken = st.dispatcher.demoCallerTokens[caseId];
        if (!callerToken) return;
        try {
          await triggerScriptedCallerVoiceTurn({ caseId, callerToken });
          await pollOnce();
        } catch (err) {
          handleApiError(err);
        }
      },
    });

    // Queue pane
    queuePane = createQueuePane({
      onSelectCase: (cid) => {
        selectCase(cid);
        if (window.innerWidth <= 767 && setMobileTabFn) setMobileTabFn("case");
      },
      onToggleCollapse: () => {
        setTimeout(() => mapEngine && mapEngine.resize(), 60);
      },
      onCreateSample: state.health.mode === "fixture" ? runDemoAction : null,
    });

    // Center Incident map panel
    const mapCanvasEl = el("div", { className: "disp-map-canvas" });
    const mapStageEl = el("div", { className: "disp-map-stage" }, mapCanvasEl);
    const centerMapPanel = el(
      "section",
      { className: "disp-pane disp-pane-center disp-map-panel", "aria-label": t("incidentMapTitle") },
      el("div", { className: "map-panel-header" }, el("span", { className: "map-panel-title" }, t("incidentMapTitle")), el("span", { className: "map-panel-city" }, session.desk.toUpperCase())),
      mapStageEl,
      el(
        "div",
        { className: "map-panel-legend" },
        el(
          "div",
          { style: "display:flex;align-items:center;gap:14px;flex-wrap:wrap;" },
          el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-rust" }), t("legendScene")),
          el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-green" }), t("legendAvailable")),
          el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-muted" }), t("legendBusy"))
        ),
        el("span", { className: "mono", style: "font-size:0.75rem;color:var(--ink-2);" }, session.desk === "islamabad" ? "Islamabad grid" : "Rawalpindi grid")
      )
    );

    mapChrome = createMapChrome({
      stageEl: mapStageEl,
      onZoomIn: () => mapEngine && mapEngine.zoomIn(),
      onZoomOut: () => mapEngine && mapEngine.zoomOut(),
      onFitBounds: () => mapEngine && mapEngine.fitIncidentAndUnit(),
      onReturnArea: () => {
        locatingCtrl.cancel();
        mapChrome?.renderLocatingFrame(null);
        mapEngine?.returnToArea();
      },
      onSkipLocating: () => locatingCtrl.skip(),
    });

    // Right analysis pane
    analysisPane = createAnalysisPane({
      getMode: () => getState().health.mode,
      getGazetteer: () => gazetteerEntries,
      onConfirmPin: async (pin) => {
        const caseId = getState().dispatcher.selectedCaseId;
        const updated = await runCaseAction("confirm_pin", pin ? {pin} : {});
        if (updated) {
          const localPins = { ...getState().dispatcher.localPins };
          delete localPins[caseId];
          patchDispatcher({ localPins });
          renderSelectedCaseOnMap();
          renderAnalysis();
          if (getState().dispatcher.selectedCaseId === caseId) mapEngine?.fitIncidentAndUnit();
        }
      },
      onOperatorDetails: (payload) => runCaseAction("operator_details", payload),
      onReviewNewInfo: () => runCaseAction("review_new_info"),
      onRequestReconnect: async () => {
        voiceStrip?.ensureJoined?.();
        await runCaseAction("request_reconnect");
      },
      onLinkCase: (id) => runCaseAction("link_case", { witness_case_id: id }),
      onOpenCase: (id) => selectCase(id),
      onReplayLocating: () => {
        const cv = getSelectedCase();
        if (cv) triggerLocatingForCase(cv, { force: true });
      },
      onSelectUnit: handleUnitSelect,
      onDispatch: async ({ unit, revision, reason, needsReason }) => {
        if (needsReason && !reason) {
          pushToast({ message: t("manualOverridePlaceholder") });
          return;
        }
        analysisPane.setSendingDispatch(true);
        renderAnalysis();
        const payload = {
          unit_id: unit.unit_id,
          capability: unit.capability,
          revision,
          ...(reason ? { reason } : {}),
        };
        const updated = await runCaseAction("approve", payload);
        analysisPane.setSendingDispatch(false);
        if (updated) {
          analysisPane.clearReasons();
          pushToast({ message: `Dispatched ${unit.unit_id} (${unit.capability}).` });
        }
        renderAnalysis();
      },
      onTransfer: async (desk, reason) => {
        const state = getState();
        if (!reason) { pushToast({message: t("dispositionReasonPlaceholder"), tone: "rust"}); return; }
        const caseId = state.dispatcher.selectedCaseId;
        try {
          await api.transferCase(caseId, state.sessions.dispatcher.token, desk, reason);
          if (getState().dispatcher.selectedCaseId === caseId) {
            patchDispatcher({ selectedCaseId: null, selectedUnitId: null });
            bindVoiceToSelectedCase();
            renderAnalysis();
          }
          await pollOnce();
          pushToast({message: "Case transferred to " + desk + "."});
        } catch (err) { handleApiError(err); }
      },
      onReadback: (payload) => runCaseAction("correct_readback", payload),
      onDisposition: async (action, reason) => {
        if (!reason) {
          pushToast({ message: t("dispositionReasonPlaceholder") });
          return;
        }
        const undo = action === "close" || action === "refer" ? { action: "reopen", extra: { reason: "Undo disposition" } } : null;
        const updated = await runCaseAction(action, { reason }, { undoAction: undo });
        if (updated) analysisPane.clearReasons();
      },
      onPickMapPin: () => {
        pendingDropLocalPin = true;
        locatingCtrl.cancel();
        setMobileTabFn?.("map");
        pushToast({ message: t("clickMapForPin") });
      },
      onSetLocalPin: (coords) => {
        pendingDropLocalPin = false;
        const cid = getState().dispatcher.selectedCaseId;
        if (!cid) return;
        patchDispatcher({ localPins: { ...getState().dispatcher.localPins, [cid]: coords } });
        renderSelectedCaseOnMap();
        renderAnalysis();
        if (mapEngine) mapEngine.flyLock(coords);
      },
      onHoverEvidence: (evItem, triggerJump = false) => {
        if (voiceStrip) voiceStrip.highlightQuote(evItem?.quote || "");
        if (triggerJump && evItem?.quote) {
          const m = matchLocations(evItem.quote, gazetteerEntries);
          if (m.best && mapEngine) mapEngine.flyLock(m.best.entry.coords);
        }
      },
      onRefreshCase: () => pollOnce(),
      onClose: () => {
        userClosedCase = true;
        locatingCtrl.cancel();
        lastLocatedKey = null;
        lastLocatingTarget = null;
        patchDispatcher({ selectedCaseId: null, selectedUnitId: null, conflict: null });
        bindVoiceToSelectedCase();
        renderQueue();
        renderAnalysis();
        renderSelectedCaseOnMap();
        if (mapEngine) mapEngine.flyToDesk(getState().sessions.dispatcher?.desk || "rawalpindi");
        if (window.innerWidth <= 767 && setMobileTabFn) setMobileTabFn("map");
      },
    });

    const savedWidths = getSavedPaneWidths();
    const workspace = el("div", { className: `disp-workspace ${getSelectedCase() ? "has-active-case" : ""}`.trim(), dataset: { mobileTab } });
    workspaceEl = workspace;
    workspace.style.setProperty("--pane-left", `${savedWidths.left || 310}px`);
    workspace.style.setProperty("--pane-right", `${savedWidths.right || 340}px`);

    const makeDivider = (side) => {
      const div = el("div", {
        className: `disp-divider disp-divider-${side}`,
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": `Resize ${side} pane`,
        tabindex: "0",
      });
      div.addEventListener("pointerdown", (evt) => {
        evt.preventDefault();
        div.classList.add("is-dragging");
        const isRtl = document.documentElement.dir === "rtl";
        const onMove = (moveEvt) => {
          const rect = workspace.getBoundingClientRect();
          const curWidths = getSavedPaneWidths();
          if (side === "left") {
            const raw = isRtl ? rect.right - moveEvt.clientX : moveEvt.clientX - rect.left;
            const clamped = Math.max(240, Math.min(440, Math.round(raw)));
            workspace.style.setProperty("--pane-left", `${clamped}px`);
            savePaneWidths({ ...curWidths, left: clamped });
          } else {
            const raw = isRtl ? moveEvt.clientX - rect.left : rect.right - moveEvt.clientX;
            const clamped = Math.max(300, Math.min(480, Math.round(raw)));
            workspace.style.setProperty("--pane-right", `${clamped}px`);
            savePaneWidths({ ...curWidths, right: clamped });
          }
          if (mapEngine) mapEngine.resize();
        };
        const onUp = () => {
          div.classList.remove("is-dragging");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
      return div;
    };

    const tabBtns = {};
    function setMobileTab(nextTab) {
      mobileTab = nextTab;
      workspace.dataset.mobileTab = nextTab;
      for (const [k, b] of Object.entries(tabBtns)) {
        b.setAttribute("aria-selected", k === nextTab ? "true" : "false");
      }
      if (nextTab === "map" && mapEngine) {
        setTimeout(() => mapEngine && mapEngine.resize(), 40);
      }
    }
    setMobileTabFn = setMobileTab;

    const mobileTabsBar = el(
      "div",
      { className: "seg-group disp-mobile-tabs", role: "tablist" },
      ...["queue", "map", "case"].map((key) => {
        const label = key === "queue" ? t("tabQueue") : key === "map" ? t("tabMap") : t("tabCase");
        const b = el(
          "button",
          {
            type: "button",
            role: "tab",
            className: "seg-btn",
            "aria-selected": key === mobileTab ? "true" : "false",
            onClick: () => setMobileTab(key),
          },
          label
        );
        tabBtns[key] = b;
        return b;
      })
    );

    workspace.append(queuePane.element, makeDivider("left"), centerMapPanel, makeDivider("right"), analysisPane.element);

    const main = el(
      "main",
      { className: "page-container is-fluid", id: "main-content", tabindex: "-1" },
      pageHead,
      voiceStrip.element,
      mobileTabsBar,
      workspace
    );
    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);

    initMapEngine(mapCanvasEl);
    renderQueue();
    renderAnalysis();
    if (getSelectedCase()) {
      bindVoiceToSelectedCase();
      renderSelectedCaseOnMap();
      setTimeout(() => mapEngine && mapEngine.fitIncidentAndUnit(), 250);
    }
    pollOnce();

    pollTimer = setInterval(pollOnce, 1500);
    statusTimer = setInterval(() => {
      if (queuePane) queuePane.tickTimers();
      if (analysisPane) analysisPane.tickTimer();
      const d = getState().dispatcher;
      const status = d.connectionStatus;
      if (status !== lastConnection) {
        showRecoveryUntil = status === "connected" ? Date.now() + 2000 : 0;
        lastConnection = status;
      }
      connPill.classList.toggle("hidden", status === "connected" && Date.now() >= showRecoveryUntil);
      connPill.dataset.status = d.connectionStatus;
      connText.textContent =
        d.connectionStatus === "connected" ? t("connected") : d.connectionStatus === "reconnecting" ? t("reconnecting") : t("disconnected");
      connLatency.textContent = d.lastLatencyMs != null ? `${d.lastLatencyMs}ms` : "";
    }, 1000);
  }

  const onKeyDown = (evt) => {
    if (destroyed) return;
    if (locatingCtrl.isActive()) {
      locatingCtrl.skip();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (evt.metaKey || evt.ctrlKey || evt.altKey) return;

    if (evt.key === "a" || evt.key === "A") {
      evt.preventDefault();
      const cv = getSelectedCase();
      if (!cv || !cv.pin_confirmed || !cv.candidates?.length) return;
      const st = getState().dispatcher;
      if (evt.repeat) return;
      const rec = suggestedDispatchUnit(cv);
      const unit = cv.candidates.find((c) => c.unit_id === st.selectedUnitId) || rec;
      if (unit && cv.assessment?.revision != null && unit.capability === rec?.capability) {
        runCaseAction("approve", { unit_id: unit.unit_id, capability: unit.capability, revision: cv.assessment.revision });
      } else {
        pushToast({ message: t("manualOverridePlaceholder") });
      }
    } else if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
      const st = getState().dispatcher;
      const sorted = sortCasesByUrgency(st.cases, st.caseDetails);
      if (!sorted.length) return;
      evt.preventDefault();
      const idx = sorted.findIndex((c) => c.case_id === st.selectedCaseId);
      const nextIdx = evt.key === "ArrowDown" ? Math.min(sorted.length - 1, idx + 1) : Math.max(0, idx - 1);
      if (sorted[nextIdx]) selectCase(sorted[nextIdx].case_id, { runLocating: false });
    }
  };
  window.addEventListener("keydown", onKeyDown);

  const unsub = subscribe((_s, topic) => {
    if (destroyed) return;
    if (topic === "prefs" && voiceStrip) {
      voiceStrip.refreshPrefs();
        if (getState().reducedMotion) {
        mapEngine?.stopMotion?.();
        if (locatingCtrl.isActive()) locatingCtrl.skip();
      }
    }
  });

  renderWorkbench();

  return {
    triggerAction(cmd) {
      if (cmd === "replay_locating") {
        const cv = getSelectedCase();
        if (cv) triggerLocatingForCase(cv, { force: true });
      } else if (cmd === "fit_map") {
        if (mapEngine) mapEngine.fitIncidentAndUnit();
      } else if (cmd === "replay_voice") {
        if (voiceStrip) voiceStrip.replayMessage();
      }
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("keydown", onKeyDown);
      unsub();
      cleanupWorkbench();
    },
  };
}
