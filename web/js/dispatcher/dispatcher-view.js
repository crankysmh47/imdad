/**
 * Main Dispatcher Dark Ops View (#dispatcher) orchestrating:
 * - Staff authentication & 401 session recovery
 * - Slim top bar (desk switch, mono clock, dispatcher ID, connection & latency, language, reduced motion, demo)
 * - Full-width themed voice strip
 * - Drag-resizable 3-pane desktop layout / tablet queue drawer / phone tabs
 * - Lazy-loaded 3D MapLibre map with automatic 2D Leaflet fallback & shared coordinate rulers
 * - Choreographed locating sequence driven by API data + verified local Twin Cities gazetteer
 * - 1-second polling, keyboard shortcuts (A, Up/Down, Escape), and complete resource teardown on unmount.
 */

import { el, clearNode, formatClockUtcOrLocal, buildSimulatedRoute, uuid } from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t, tStatus } from "../core/i18n.js";
import { api } from "../core/api.js";
import {
  getState,
  subscribe,
  setSession,
  patchDispatcher,
  setCaseDetail,
  updateLang,
  toggleReducedMotion,
  setMapMode3d,
  getSavedPaneWidths,
  savePaneWidths,
  pushToast,
} from "../core/store.js";
import { loadGazetteer, matchLocations, nearestLandmark } from "./gazetteer.js";
import { createVoiceStrip } from "./voice-strip.js";
import { createMapChrome } from "./map-rulers.js";
import { createMapFallback2D } from "./map-fallback-2d.js";
import { createMap3D, detectWebGLSupport } from "./map-3d.js";
import { createLocatingController } from "./locating-sequence.js";
import { createQueuePane, sortCasesByUrgency } from "./queue-pane.js";
import { createAnalysisPane } from "./analysis-pane.js";
import { runSixtySecondDemo, triggerScriptedCallerVoiceTurn } from "../demo/walkthrough.js";

const FIXTURE_BUSY_MAP_UNITS = {
  rawalpindi: [{ unit_id: "RWP-A3", capability: "ambulance", start: [73.069, 33.6247], eta_seconds: 180, busy: true }],
  islamabad: [{ unit_id: "ISB-A3", capability: "ambulance", start: [73.0715, 33.6991], eta_seconds: 180, busy: true }],
};

export function mountDispatcherView(container, { onOpenPalette = () => {}, onOpenShortcuts = () => {} } = {}) {
  document.documentElement.dataset.theme = "ops";

  let destroyed = false;
  let pollTimer = null;
  let clockTimer = null;
  let gazetteerEntries = [];
  let mapEngine = null;
  let mapChrome = null;
  let voiceStrip = null;
  let queuePane = null;
  let analysisPane = null;
  let mobileTab = "map";
  let drawerOpen = false;
  let lastLocatedKey = null;
  let lastLocatingTarget = null;
  let pendingDropLocalPin = false;
  let activeAnimateRouteUnitId = null;

  const locatingCtrl = createLocatingController({
    onPhaseChange: (phase, run) => {
      if (destroyed || !mapEngine) return;
      if (phase === "scanning" && run.variant === "full") {
        mapEngine.flyOverview();
      } else if (phase === "converging" && run.target?.coords) {
        mapEngine.flyLock(run.target.coords);
      } else if (phase === "locked" && run.target?.coords) {
        lastLocatingTarget = run.target;
        if (run.reducedMotion || run.skipped) {
          mapEngine.flyLock(run.target.coords);
        }
        renderSelectedCaseOnMap({ ripple: true });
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
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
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
    queuePane = null;
    analysisPane = null;
  }

  function renderLoginScreen(errorMessage = "") {
    cleanupWorkbench();
    clearNode(container);

    const state = getState();
    let deskVal = "rawalpindi";
    let passVal = state.health.mode === "fixture" ? "fixture" : "";

    const deskSelect = el(
      "select",
      {
        className: "select",
        id: "ops-login-desk",
        onChange: (e) => {
          deskVal = e.target.value;
        },
      },
      el("option", { value: "rawalpindi" }, `${t("deskRawalpindi")} (rawalpindi)`),
      el("option", { value: "islamabad" }, `${t("deskIslamabad")} (islamabad)`)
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
    const submitBtn = el("button", { type: "submit", className: "btn btn-primary", style: "width:100%;" }, t("signInBtn"));

    const form = el(
      "form",
      {
        className: "ops-section",
        style: "width:100%;max-width:420px;padding:24px;gap:14px;",
        onSubmit: async (evt) => {
          evt.preventDefault();
          errBox.classList.add("hidden");
          submitBtn.disabled = true;
          try {
            const { data } = await api.signIn({ role: "dispatcher", id: deskVal, passcode: passVal });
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
      el(
        "div",
        { style: "display:flex;align-items:center;gap:10px;" },
        icon("logo", { size: 24 }),
        el("h1", { className: "display-title", style: "margin:0;font-size:1.5rem;" }, t("staffLoginTitle"))
      ),
      el("p", { style: "margin:0;font-size:13px;color:var(--ink-1);" }, t("dispatcherLoginSub")),
      errBox,
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("deskIdLabel")), deskSelect),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("passcodeLabel")), passInput),
      submitBtn,
      el("div", { className: "field-hint" }, t("fixtureHintDesk")),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;padding-top:8px;border-top:1px solid var(--line-subtle);" },
        el("a", { href: "#", className: "btn btn-compact btn-ghost" }, "Home"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              updateLang(getState().lang === "en" ? "ur" : "en");
              renderLoginScreen(errorMessage);
            },
          },
          t("langToggle")
        )
      )
    );

    container.appendChild(
      el(
        "div",
        { style: "min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;background:var(--bg-0);" },
        form
      )
    );
  }

  function getSelectedCase() {
    const st = getState().dispatcher;
    return st.selectedCaseId ? st.caseDetails[st.selectedCaseId] || null : null;
  }

  function renderSelectedCaseOnMap({ ripple = false } = {}) {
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
    const recCap = caseView.assessment?.resources?.[0] || null;
    const recUnit = (recCap && candidates.find((c) => c.capability === recCap)) || candidates[0] || null;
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

    // Build route: active assignment route takes priority, else simulated preview route to selected candidate
    let route = null;
    const latestActiveAssign = [...(caseView.assignments || [])].reverse().find((a) => a.status !== "declined" && a.status !== "cleared");
    const targetPin = caseView.pin || st.dispatcher.localPins[caseView.case_id] || lastLocatingTarget?.coords || null;

    if (latestActiveAssign && targetPin) {
      const rawCoords = latestActiveAssign.route?.coordinates || [latestActiveAssign.start, targetPin];
      const isSimulated = latestActiveAssign.source === "fixture" || rawCoords.length <= 2;
      route = {
        coords: isSimulated ? buildSimulatedRoute(rawCoords[0], rawCoords[rawCoords.length - 1], 36) : rawCoords,
        simulated: isSimulated,
        label: isSimulated ? t("routeSimulatedLabel") : latestActiveAssign.source === "cached" ? t("routeCachedLabel") : t("routeOsrmLabel"),
        animateUnit: latestActiveAssign.status === "en_route" || activeAnimateRouteUnitId === latestActiveAssign.unit_id,
        unit: latestActiveAssign,
      };
    } else if (targetPin) {
      const chosen = candidates.find((c) => c.unit_id === selUnitId);
      if (chosen && Array.isArray(chosen.start)) {
        route = {
          coords: buildSimulatedRoute(chosen.start, targetPin, 28),
          simulated: true,
          label: t("routeSimulatedLabel"),
          animateUnit: false,
          unit: chosen,
        };
      }
    }

    const landmark = caseView.pin ? nearestLandmark(caseView.pin, gazetteerEntries) : null;
    const incident = targetPin
      ? {
          coords: targetPin,
          typeLabel: (caseView.assessment?.tags || []).join(" / ") || tStatus(caseView.status),
          place: caseView.assessment?.place_text || lastLocatingTarget?.name || landmark?.name || "Scene pin",
          sourceLabel: caseView.pin ? t("sourceApi") : lastLocatingTarget?.source === "gazetteer" ? t("sourceGazetteer") : t("sourceLocalPin"),
          confidence: !caseView.pin && lastLocatingTarget?.confidence != null ? lastLocatingTarget.confidence : null,
        }
      : null;

    mapEngine.renderData({
      incident,
      witnessPin: caseView.witness_pin || null,
      localPin: st.dispatcher.localPins[caseView.case_id] || null,
      units: mapUnits,
      route,
      ripple,
    });
  }

  function triggerLocatingForCase(caseView, { force = false, phraseOverride = null, variant = "full" } = {}) {
    if (!caseView || !mapEngine || destroyed) return;
    const latestCallerTurn = [...(caseView.turns || [])].reverse().find((tr) => tr.role === "caller");
    const textToScan = phraseOverride || caseView.assessment?.place_text || latestCallerTurn?.text || "";
    const locateKey = `${caseView.case_id}:${caseView.pin?.join(",") || ""}:${textToScan}`;
    if (!force && locateKey === lastLocatedKey) return;
    lastLocatedKey = locateKey;

    const gazMatch = matchLocations(textToScan, gazetteerEntries, { preferredDesk: caseView.desk, limit: 4 });
    let target = null;
    let candidates = [];

    if (Array.isArray(caseView.pin)) {
      const near = nearestLandmark(caseView.pin, gazetteerEntries);
      target = {
        name: caseView.assessment?.place_text || gazMatch.best?.entry?.name || near?.name || "Caller scene pin",
        coords: caseView.pin,
        source: "api",
        confidence: null,
      };
      candidates = [
        { name: target.name, coords: target.coords, confidence: null, isTarget: true },
        ...gazMatch.candidates
          .filter((c) => c.entry.id !== gazMatch.best?.entry?.id)
          .slice(0, 2)
          .map((c) => ({ name: c.entry.name, coords: c.entry.coords, confidence: c.confidence, isTarget: false })),
      ];
    } else if (gazMatch.best) {
      target = {
        name: gazMatch.best.entry.name,
        coords: gazMatch.best.entry.coords,
        source: "gazetteer",
        confidence: gazMatch.best.confidence,
      };
      candidates = gazMatch.candidates.map((c, idx) => ({
        name: c.entry.name,
        coords: c.entry.coords,
        confidence: c.confidence,
        isTarget: idx === 0,
      }));
    }

    lastLocatingTarget = target;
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

  function renderAnalysis() {
    if (!analysisPane || destroyed) return;
    const st = getState().dispatcher;
    const caseView = getSelectedCase();
    analysisPane.render({
      caseView,
      selectedUnitId: st.selectedUnitId,
      localPin: caseView ? st.localPins[caseView.case_id] || null : null,
      conflict: st.conflict,
      locatingTarget: lastLocatingTarget,
    });
  }

  function bindVoiceToSelectedCase() {
    if (!voiceStrip || destroyed) return;
    const st = getState();
    const caseView = getSelectedCase();
    const token = st.sessions.dispatcher?.token || "";
    const latestCallerTurn = [...(caseView?.turns || [])].reverse().find((tr) => tr.role === "caller");
    voiceStrip.bindCase({
      caseId: caseView?.case_id || null,
      token,
      latestCallerTurnText: latestCallerTurn?.text || "",
    });
  }

  async function selectCase(caseId, { focusMap = true, runLocating = true } = {}) {
    const st = getState();
    const token = st.sessions.dispatcher?.token;
    if (!caseId || !token) return;

    const newSet = new Set(st.dispatcher.newCaseIds);
    newSet.delete(caseId);
    patchDispatcher({ selectedCaseId: caseId, selectedUnitId: null, conflict: null, newCaseIds: newSet });
    lastLocatingTarget = null;
    drawerOpen = false;
    if (queuePane) queuePane.setDrawerOpen(false);
    renderQueue();

    try {
      const { data, latencyMs } = await api.getCase(caseId, token);
      if (destroyed) return;
      setCaseDetail(data);
      patchDispatcher({ lastLatencyMs: latencyMs, connectionStatus: "connected" });
      bindVoiceToSelectedCase();
      renderQueue();
      renderAnalysis();
      renderSelectedCaseOnMap();
      if (runLocating) {
        triggerLocatingForCase(data, { force: false });
      } else if (focusMap && mapEngine) {
        mapEngine.fitIncidentAndUnit();
      }
    } catch (err) {
      handleApiError(err);
    }
  }

  async function pollOnce() {
    const st = getState();
    const session = st.sessions.dispatcher;
    if (!session || !session.token || destroyed) return;

    try {
      const { data, latencyMs } = await api.listCases(session.token);
      if (destroyed) return;
      const cases = data.cases || [];
      const seen = st.dispatcher.seenCaseIds;
      const newIds = new Set(st.dispatcher.newCaseIds);
      let newlyArrived = null;

      for (const c of cases) {
        if (!seen.has(c.case_id)) {
          if (seen.size > 0) {
            newIds.add(c.case_id);
            newlyArrived = c;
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

      // Fetch missing or active case details (throttled to top 6 cases)
      const toFetch = new Set();
      if (st.dispatcher.selectedCaseId) toFetch.add(st.dispatcher.selectedCaseId);
      for (const c of cases.slice(0, 6)) {
        if (!st.dispatcher.caseDetails[c.case_id] || c.case_id === st.dispatcher.selectedCaseId) {
          toFetch.add(c.case_id);
        }
      }

      for (const cid of toFetch) {
        if (destroyed) return;
        try {
          const det = await api.getCase(cid, session.token);
          if (!destroyed) setCaseDetail(det.data);
        } catch (err) {
          if (err.status === 401) throw err;
        }
      }

      if (!getState().dispatcher.selectedCaseId && cases.length) {
        const sorted = sortCasesByUrgency(cases, getState().dispatcher.caseDetails);
        await selectCase(sorted[0].case_id, { runLocating: true });
      } else {
        renderQueue();
        renderAnalysis();
        renderSelectedCaseOnMap();
        bindVoiceToSelectedCase();
        if (newlyArrived && !getState().dispatcher.selectedCaseId) {
          const det = getState().dispatcher.caseDetails[newlyArrived.case_id];
          if (det) triggerLocatingForCase(det, { variant: "brief" });
        }
      }
    } catch (err) {
      handleApiError(err);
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

  async function runCaseAction(action, extra = {}, { undoAction = null } = {}) {
    const st = getState();
    const token = st.sessions.dispatcher?.token;
    const caseId = st.dispatcher.selectedCaseId;
    if (!token || !caseId) return null;

    const actionId = uuid();
    try {
      const { data } = await api.caseAction(caseId, token, { action, action_id: actionId, ...extra });
      if (destroyed) return null;
      setCaseDetail(data);
      patchDispatcher({ conflict: null });
      renderQueue();
      renderAnalysis();
      renderSelectedCaseOnMap({ ripple: action === "confirm_pin" || action === "approve" });
      if (undoAction) {
        pushToast({
          message: `Case ${action}d.`,
          tone: "safe",
          actionLabel: t("undoBtn"),
          onAction: () => runCaseAction(undoAction.action, undoAction.extra),
        });
      }
      return data;
    } catch (err) {
      handleApiError(err);
      return null;
    }
  }

  async function initMapEngine(mapCanvasEl, stageEl) {
    if (mapEngine) {
      mapEngine.destroy();
      mapEngine = null;
    }
    clearNode(mapCanvasEl);

    const mount2D = (noticeMsg) => {
      if (mapEngine) {
        mapEngine.destroy();
        mapEngine = null;
      }
      clearNode(mapCanvasEl);
      mapEngine = createMapFallback2D({
        containerEl: mapCanvasEl,
        chrome: mapChrome,
        getReducedMotion: () => getState().reducedMotion,
        onSelectUnit: handleUnitSelect,
        onMapClick: handleMapClick,
        noticeMessage: noticeMsg,
      });
      mapEngine.flyToDesk(getState().sessions.dispatcher?.desk || "rawalpindi");
      renderSelectedCaseOnMap();
    };

    const webgl = detectWebGLSupport();
    if (!webgl.supported) {
      mount2D(t("mapFallbackNotice"));
      return;
    }

    try {
      mapEngine = await createMap3D({
        containerEl: mapCanvasEl,
        chrome: mapChrome,
        initialPitch3d: getState().mapMode3d,
        getReducedMotion: () => getState().reducedMotion,
        onSelectUnit: handleUnitSelect,
        onMapClick: handleMapClick,
        onFallback: (_reason, msg) => {
          if (!destroyed) mount2D(msg || t("mapFallbackNotice"));
        },
      });
      if (destroyed) {
        mapEngine.destroy();
        mapEngine = null;
        return;
      }
      mapEngine.flyToDesk(getState().sessions.dispatcher?.desk || "rawalpindi");
      renderSelectedCaseOnMap();
    } catch {
      if (!destroyed) mount2D(t("mapFallbackNotice"));
    }
  }

  function handleUnitSelect(unitId) {
    patchDispatcher({ selectedUnitId: unitId });
    renderAnalysis();
    renderSelectedCaseOnMap();
  }

  function handleMapClick(coords) {
    if (locatingCtrl.isActive()) {
      locatingCtrl.skip();
      return;
    }
    if (!pendingDropLocalPin) return;
    pendingDropLocalPin = false;
    const caseId = getState().dispatcher.selectedCaseId;
    if (!caseId) return;
    const nextLocal = { ...getState().dispatcher.localPins, [caseId]: coords };
    patchDispatcher({ localPins: nextLocal });
    renderSelectedCaseOnMap({ ripple: true });
    renderAnalysis();
    pushToast({ message: t("manualPinNote"), tone: "amber" });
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

    if (!gazetteerEntries.length) {
      try {
        gazetteerEntries = await loadGazetteer();
      } catch {
        gazetteerEntries = [];
      }
    }
    if (destroyed) return;

    // Top bar
    const clockEl = el("span", { className: "ops-clock mono" }, formatClockUtcOrLocal());
    const connText = el("span", {}, t("connected"));
    const connLatency = el("span", { className: "mono" }, "");
    const connPill = el(
      "span",
      { className: "ops-conn-pill", dataset: { status: "connected" } },
      el("span", { className: "ops-conn-dot" }),
      connText,
      connLatency
    );

    const switchDesk = async (nextDesk) => {
      if (nextDesk === getState().sessions.dispatcher?.desk) return;
      locatingCtrl.cancel();
      if (getState().health.mode === "fixture") {
        try {
          const { data } = await api.signIn({ role: "dispatcher", id: nextDesk, passcode: "fixture" });
          setSession("dispatcher", data);
          patchDispatcher({ cases: [], caseDetails: {}, selectedCaseId: null, selectedUnitId: null, conflict: null, seenCaseIds: new Set(), newCaseIds: new Set() });
          if (mapEngine) mapEngine.flyToDesk(nextDesk);
          renderWorkbench();
        } catch (err) {
          handleApiError(err);
        }
      } else {
        setSession("dispatcher", null);
        renderLoginScreen(`Sign in to ${nextDesk} desk with live credentials.`);
      }
    };

    const deskSwitch = el(
      "div",
      { className: "ops-desk-switch", role: "group", "aria-label": t("deskLabel") },
      el(
        "button",
        { type: "button", className: "ops-desk-btn", "aria-pressed": session.desk === "rawalpindi" ? "true" : "false", onClick: () => switchDesk("rawalpindi") },
        t("deskRawalpindi")
      ),
      el(
        "button",
        { type: "button", className: "ops-desk-btn", "aria-pressed": session.desk === "islamabad" ? "true" : "false", onClick: () => switchDesk("islamabad") },
        t("deskIslamabad")
      )
    );

    const drawerBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-compact btn-ghost ops-drawer-toggle",
        "aria-label": t("queueTitle"),
        onClick: () => {
          drawerOpen = !drawerOpen;
          if (queuePane) queuePane.setDrawerOpen(drawerOpen);
        },
      },
      icon("menu", { size: 16 }),
      t("queueTitle")
    );

    const motionBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-compact btn-ghost",
        "aria-pressed": state.reducedMotion ? "true" : "false",
        onClick: () => {
          toggleReducedMotion();
          const rm = getState().reducedMotion;
          motionBtn.setAttribute("aria-pressed", rm ? "true" : "false");
          motionBtn.textContent = rm ? t("reduceMotionOn") : t("reduceMotion");
          if (voiceStrip) voiceStrip.refreshPrefs();
        },
      },
      state.reducedMotion ? t("reduceMotionOn") : t("reduceMotion")
    );

    const runDemoAction = async () => {
      try {
        await runSixtySecondDemo({
          onStepNotice: (msg) => pushToast({ message: msg, tone: "amber", durationMs: 3200 }),
          onVoicePartial: (txt) => voiceStrip && voiceStrip.setExternalTranscript({ provisional: txt }),
          onVoiceFinal: (turn) => {
            if (voiceStrip) voiceStrip.setExternalTranscript({ provisional: "", final: turn?.text || "", animate: true });
          },
          onCaseReady: async (caseId) => {
            await pollOnce();
            await selectCase(caseId, { runLocating: true });
          },
          onUnitAssigned: (unitId) => {
            activeAnimateRouteUnitId = unitId;
            renderSelectedCaseOnMap({ ripple: true });
          },
        });
        await pollOnce();
      } catch (err) {
        handleApiError(err);
      }
    };

    const topbar = el(
      "header",
      { className: "ops-topbar" },
      el(
        "div",
        { className: "ops-topbar-group" },
        drawerBtn,
        el("a", { href: "#", className: "ops-brand" }, icon("logo", { size: 18 }), t("appName")),
        deskSwitch,
        el("span", { className: "chip chip-amber" }, state.health.mode === "fixture" ? t("modeFixture") : t("modeLive"))
      ),
      el(
        "div",
        { className: "ops-topbar-group" },
        connPill,
        clockEl,
        el("span", { className: "mono", style: "font-size:12px;color:var(--ink-1);" }, session.desk),
        state.health.mode === "fixture"
          ? el("button", { type: "button", className: "btn btn-compact btn-primary", onClick: runDemoAction }, icon("play", { size: 13 }), t("demoWalkthroughBtn"))
          : null,
        motionBtn,
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              updateLang(getState().lang === "en" ? "ur" : "en");
              renderWorkbench();
            },
          },
          t("langToggle")
        ),
        el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: onOpenPalette, title: "Ctrl/Cmd + K" }, icon("command", { size: 14 })),
        el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: onOpenShortcuts, title: "?" }, "?"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              setSession("dispatcher", null);
              renderLoginScreen();
            },
          },
          t("signOutBtn")
        )
      )
    );

    // Voice strip
    voiceStrip = createVoiceStrip({
      getReducedMotion: () => getState().reducedMotion,
      getMode: () => getState().health.mode,
      getGazetteer: () => gazetteerEntries,
      onLocationHover: (entry) => {
        if (entry && mapEngine) {
          mapChrome?.updateReadout(entry.coords);
        }
      },
      onLocationSelect: (entry) => {
        const cv = getSelectedCase();
        if (cv && entry) {
          triggerLocatingForCase(cv, { force: true, phraseOverride: entry.name });
        }
      },
      onFinalTurn: async (turn) => {
        await pollOnce();
        const cv = getSelectedCase();
        if (cv && turn?.text) {
          triggerLocatingForCase(cv, { force: true, phraseOverride: turn.text });
        }
      },
      onSimulateCallerTurn: async () => {
        const st = getState();
        const caseId = st.dispatcher.selectedCaseId;
        if (!caseId) return;
        const callerToken = st.dispatcher.demoCallerTokens[caseId];
        if (!callerToken) {
          pushToast({ message: "Run 60s demo first to pair a demo caller token with this case.", tone: "amber" });
          return;
        }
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
      getGazetteer: () => gazetteerEntries,
      onSelectCase: (cid) => {
        selectCase(cid, { runLocating: true });
        if (window.innerWidth <= 767) {
          setMobileTab("case");
        }
      },
      onToggleCollapse: () => {
        setTimeout(() => mapEngine && mapEngine.resize(), 60);
      },
    });

    // Map center pane
    const mapCanvasEl = el("div", { className: "ops-map-canvas" });
    const mapStageEl = el("div", { className: "ops-map-stage" }, mapCanvasEl);
    const centerPane = el("main", { className: "ops-pane ops-pane-center", id: "main-content", tabindex: "-1" }, mapStageEl);

    mapChrome = createMapChrome({
      stageEl: mapStageEl,
      is3dActive: () => getState().mapMode3d,
      onZoomIn: () => mapEngine && mapEngine.zoomIn(),
      onZoomOut: () => mapEngine && mapEngine.zoomOut(),
      onResetNorth: () => mapEngine && mapEngine.resetNorth(),
      onToggle3d: () => {
        if (!mapEngine) return;
        const next3d = mapEngine.togglePitch();
        setMapMode3d(next3d);
      },
      onFitBounds: () => mapEngine && mapEngine.fitIncidentAndUnit(),
      onSkipLocating: () => locatingCtrl.skip(),
    });

    // Analysis pane
    analysisPane = createAnalysisPane({
      getMode: () => getState().health.mode,
      getGazetteer: () => gazetteerEntries,
      onConfirmPin: () => runCaseAction("confirm_pin"),
      onReviewNewInfo: () => runCaseAction("review_new_info"),
      onRequestReconnect: () => runCaseAction("request_reconnect"),
      onReplayLocating: () => {
        const cv = getSelectedCase();
        if (cv) triggerLocatingForCase(cv, { force: true });
      },
      onSelectUnit: handleUnitSelect,
      onDispatch: async ({ unit, revision, reason, needsReason }) => {
        if (needsReason && !reason) {
          pushToast({ message: t("manualOverridePlaceholder"), tone: "amber" });
          return;
        }
        analysisPane.setSendingDispatch(true);
        renderAnalysis();
        activeAnimateRouteUnitId = unit.unit_id;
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
          pushToast({ message: `Dispatched ${unit.unit_id} (${unit.capability}).`, tone: "safe" });
        }
        renderAnalysis();
      },
      onDisposition: async (action, reason) => {
        if (!reason) {
          pushToast({ message: t("dispositionReasonPlaceholder"), tone: "amber" });
          return;
        }
        const undo = action === "close" || action === "refer" ? { action: "reopen", extra: { reason: "Undo disposition" } } : null;
        const updated = await runCaseAction(action, { reason }, { undoAction: undo });
        if (updated) analysisPane.clearReasons();
      },
      onSetLocalPin: (coords) => {
        const cid = getState().dispatcher.selectedCaseId;
        if (!cid) return;
        patchDispatcher({ localPins: { ...getState().dispatcher.localPins, [cid]: coords } });
        renderSelectedCaseOnMap({ ripple: true });
        renderAnalysis();
        if (mapEngine) mapEngine.flyLock(coords);
      },
      onHoverEvidence: (evItem, triggerJump = false) => {
        if (voiceStrip) voiceStrip.highlightQuote(evItem?.quote || "");
        if (triggerJump && evItem?.quote) {
          const m = matchLocations(evItem.quote, gazetteerEntries);
          if (m.best && mapEngine) {
            mapEngine.flyLock(m.best.entry.coords);
          }
        }
      },
      onRefreshCase: () => pollOnce(),
      onRunDemo: runDemoAction,
    });

    // Resizable dividers
    const savedWidths = getSavedPaneWidths();
    const workspace = el("div", { className: "ops-workspace", dataset: { mobileTab } });
    workspace.style.setProperty("--pane-left", `${savedWidths.left || 268}px`);
    workspace.style.setProperty("--pane-right", `${savedWidths.right || 376}px`);

    const makeDivider = (side) => {
      const div = el("div", {
        className: `ops-divider ops-divider-${side}`,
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
            const clamped = Math.max(210, Math.min(420, Math.round(raw)));
            workspace.style.setProperty("--pane-left", `${clamped}px`);
            savePaneWidths({ ...curWidths, left: clamped });
          } else {
            const raw = isRtl ? moveEvt.clientX - rect.left : rect.right - moveEvt.clientX;
            const clamped = Math.max(300, Math.min(520, Math.round(raw)));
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

    // Phone tab switcher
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

    const mobileTabsBar = el(
      "div",
      { className: "ops-mobile-tabs", role: "tablist" },
      ...["queue", "map", "case"].map((key) => {
        const label = key === "queue" ? t("tabQueue") : key === "map" ? t("tabMap") : t("tabCase");
        const b = el(
          "button",
          {
            type: "button",
            role: "tab",
            className: "ops-mobile-tab",
            "aria-selected": key === mobileTab ? "true" : "false",
            onClick: () => setMobileTab(key),
          },
          label
        );
        tabBtns[key] = b;
        return b;
      })
    );

    workspace.append(queuePane.element, makeDivider("left"), centerPane, makeDivider("right"), analysisPane.element);

    const shell = el("div", { className: "ops-shell" }, topbar, voiceStrip.element, mobileTabsBar, workspace);
    container.appendChild(shell);

    await initMapEngine(mapCanvasEl, mapStageEl);
    renderQueue();
    renderAnalysis();
    if (getSelectedCase()) {
      renderSelectedCaseOnMap();
      setTimeout(() => mapEngine && mapEngine.fitIncidentAndUnit(), 250);
    }
    pollOnce();

    pollTimer = setInterval(pollOnce, 1500);
    clockTimer = setInterval(() => {
      clockEl.textContent = formatClockUtcOrLocal();
      if (queuePane) queuePane.tickTimers();
      if (analysisPane) analysisPane.tickTimer();
      const d = getState().dispatcher;
      connPill.dataset.status = d.connectionStatus;
      connText.textContent =
        d.connectionStatus === "connected" ? t("connected") : d.connectionStatus === "reconnecting" ? t("reconnecting") : t("disconnected");
      connLatency.textContent = d.lastLatencyMs != null ? `${d.lastLatencyMs}ms` : "";
    }, 1000);
  }

  // Keyboard shortcuts scoped to dispatcher view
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
      const recCap = cv.assessment?.resources?.[0] || null;
      const rec = (recCap && cv.candidates.find((c) => c.capability === recCap)) || cv.candidates[0];
      const unit = cv.candidates.find((c) => c.unit_id === st.selectedUnitId) || rec;
      if (unit && cv.assessment?.revision != null && (cv.assessment.resources || []).includes(unit.capability)) {
        activeAnimateRouteUnitId = unit.unit_id;
        runCaseAction("approve", { unit_id: unit.unit_id, capability: unit.capability, revision: cv.assessment.revision });
      } else {
        pushToast({ message: t("manualOverridePlaceholder"), tone: "amber" });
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
      } else if (cmd === "toggle_3d") {
        if (mapEngine) setMapMode3d(mapEngine.togglePitch());
      } else if (cmd === "focus_voice") {
        if (voiceStrip) voiceStrip.focusMic();
      }
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("keydown", onKeyDown);
      unsub();
      cleanupWorkbench();
      delete document.documentElement.dataset.theme;
    },
  };
}
