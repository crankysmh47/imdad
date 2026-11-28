/**
 * Restored Civilian Intake ("Report an incident") and Live Tracker View (#caller and /?track=...&case=...#caller).
 * Faithfully matches the original screenshots while keeping all contract-backed features:
 * - Left: Incident map panel (#163632 header + muted brand map + 500m scale + #EBEEE3 legend) + helper + Faizabad disclosure
 * - Right (2px dark top rule): Choose incident / Voice message / Talk to rescue segmented control,
 *   5 custom-ring radio chips (Crash, Medical, Fire, Rescue, Other), details textarea,
 *   Rawalpindi / Islamabad segmented desk selector with auto-suggestion, Witness location · Optional + Share my location,
 *   soft-amber Send report button, quiet Life-threatening emergency? Call 1122 link.
 * - Voice message & Talk to rescue tabs both stream 16 kHz mono signed 16-bit LE PCM over /api/v1/voice.
 */

import {
  el,
  clearNode,
  appendNodes,
  bdiMono,
  formatHumanCaseId,
  formatCoord,
  formatEta,
  formatTimestamp,
  formatElapsed,
  suggestDeskFromPin,
  buildSimulatedRoute,
} from "../core/utils.js";
import { t, tStatus } from "../core/i18n.js";
import { api } from "../core/api.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";
import { renderShell } from "./shell.js";
import { createAudioCapture } from "../audio/audio-capture.js";
import { createAudioPlayback } from "../audio/audio-playback.js";
import { createVoiceClient } from "../audio/voice-client.js";

const SAMPLE_FAIZABAD_TEXT = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";
const SAMPLE_FAIZABAD_PIN = [73.08694, 33.66444];
const TIMELINE_STEPS = ["received", "under_review", "assigned", "en_route", "arrived"];

export function mountCallerView(container, routeInfo = {}) {
  let destroyed = false;
  let shellHandle = null;
  let brandMapHandle = null;
  let sceneMarker = null;
  let witnessMarker = null;
  let routeGroup = null;
  let pollTimer = null;

  // Intake form state
  let reportMethod = "choose"; // choose | voice_msg | talk
  let incidentType = "crash";
  let desk = "rawalpindi";
  let manualDeskOverride = false;
  let detailsText = "";
  let scenePin = null;
  let witnessPin = null;
  let submitting = false;
  let formError = "";

  // Voice / Tracker state
  let activeCaseView = null;
  let voiceConnected = false;
  let voiceListening = false;
  let voiceStatusMsg = "";
  let voiceTimerStart = null;
  let voiceTimerInterval = null;
  let voiceTurnsSent = 0;

  const capture = createAudioCapture();
  const playback = createAudioPlayback();
  let readyPromiseResolve = null;

  const voiceClient = createVoiceClient({
    onReady: () => {
      voiceConnected = true;
      if (readyPromiseResolve) {
        readyPromiseResolve();
        readyPromiseResolve = null;
      }
      if (!destroyed) syncVoiceInlineUi();
    },
    onAudio: (buf) => {
      if (!capture.isActive()) playback.enqueuePcm(buf);
    },
    onError: (detail) => {
      voiceStatusMsg = detail || t("voiceErrSocket");
      if (readyPromiseResolve) {
        readyPromiseResolve();
        readyPromiseResolve = null;
      }
      pushToast({ message: voiceStatusMsg, tone: "rust" });
      if (!destroyed) syncVoiceInlineUi();
    },
    onStatus: (st) => {
      voiceConnected = st === "ready";
      if (!destroyed) syncVoiceInlineUi();
    },
  });

  const isTrackingLink = Boolean(routeInfo.track && routeInfo.caseId);
  if (isTrackingLink) {
    setSession("caller", { case_id: routeInfo.caseId, token: routeInfo.track, isTracking: true });
  }

  let trackerMountEl = null;
  let mapCityEl = null;
  let legendCoordEl = null;
  let voiceUiMount = null;

  function teardownShellAndMap() {
    if (brandMapHandle) {
      brandMapHandle.destroy();
      brandMapHandle = null;
    }
    if (shellHandle) {
      shellHandle.destroy();
      shellHandle = null;
    }
    sceneMarker = null;
    witnessMarker = null;
    routeGroup = null;
  }

  function cleanupPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function stopVoiceTimer() {
    if (voiceTimerInterval) {
      clearInterval(voiceTimerInterval);
      voiceTimerInterval = null;
    }
    voiceTimerStart = null;
  }

  function makeBrandPinIcon(kind) {
    const L = window.L;
    return L.divIcon({
      className: "",
      html: `<div class="civilian-pin-wrap"><span class="civilian-pin-ripple"></span><span class="civilian-pin-dot ${kind === "witness" ? "is-witness" : "is-scene"}"></span></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
  }

  function syncIntakeMapMarkers() {
    if (!brandMapHandle || !window.L) return;
    const map = brandMapHandle.map;
    if (sceneMarker) {
      map.removeLayer(sceneMarker);
      sceneMarker = null;
    }
    if (witnessMarker) {
      map.removeLayer(witnessMarker);
      witnessMarker = null;
    }
    if (scenePin) {
      sceneMarker = window.L.marker([scenePin[1], scenePin[0]], { icon: makeBrandPinIcon("scene") }).addTo(map);
    }
    if (witnessPin) {
      witnessMarker = window.L.marker([witnessPin[1], witnessPin[0]], { icon: makeBrandPinIcon("witness") }).addTo(map);
    }
  }

  function syncIntakeReadouts() {
    if (mapCityEl) mapCityEl.textContent = desk.toUpperCase();
    if (legendCoordEl) {
      legendCoordEl.textContent = scenePin ? formatCoord(scenePin, 5) : t("legendPrompt");
    }
  }

  /**
   * Ensure a case ticket exists on the server before streaming caller audio in
   * "Voice message" or "Talk to rescue" tabs, then connect /api/v1/voice as caller.
   */
  async function ensureCallerVoiceSocket() {
    let sess = getState().sessions.caller;
    if (!sess || !sess.case_id || !sess.token || sess.isTracking) {
      const cleanText = detailsText.trim() || null;
      const { data } = await api.createCase({
        desk,
        pin: scenePin,
        witness_pin: witnessPin,
        text: cleanText,
      });
      sess = { case_id: data.case_id, token: data.caller_token, isTracking: false };
      setSession("caller", sess);
    }
    if (voiceClient.isReady()) return sess;

    await new Promise((resolve) => {
      readyPromiseResolve = resolve;
      voiceClient.connect({ caseId: sess.case_id, token: sess.token });
      setTimeout(() => {
        if (readyPromiseResolve) {
          readyPromiseResolve();
          readyPromiseResolve = null;
        }
      }, 2500);
    });
    return sess;
  }

  async function startCallerPtt(timerEl) {
    if (voiceListening) return;
    try {
      await ensureCallerVoiceSocket();
      await capture.start((pcmBuf) => voiceClient.sendPcm(pcmBuf));
      voiceClient.sendTurnStart();
      voiceListening = true;
      voiceTimerStart = new Date().toISOString();
      voiceStatusMsg = t("voiceMsgRecording");
      if (timerEl) timerEl.textContent = "00:00";
      voiceTimerInterval = setInterval(() => {
        if (timerEl && voiceTimerStart) timerEl.textContent = formatElapsed(voiceTimerStart);
      }, 400);
      syncVoiceInlineUi();
    } catch (err) {
      const code = err?.code;
      voiceStatusMsg = code === "no_device" ? t("voiceErrNoDevice") : code === "unsupported" ? t("voiceErrUnsupported") : t("voiceErrDenied");
      pushToast({ message: voiceStatusMsg, tone: "rust" });
      syncVoiceInlineUi();
    }
  }

  function stopCallerPtt() {
    if (!voiceListening) return;
    capture.stop();
    voiceClient.sendTurnEnd();
    voiceListening = false;
    stopVoiceTimer();
    voiceTurnsSent += 1;
    voiceStatusMsg = t("voiceMsgReady");
    syncVoiceInlineUi();
  }

  function syncVoiceInlineUi() {
    if (voiceUiMount) renderInlineVoicePanel(voiceUiMount);
    if (trackerMountEl) renderTrackerSection();
  }

  function renderInlineVoicePanel(mountEl) {
    clearNode(mountEl);
    if (reportMethod === "choose") return;

    const timerSpan = el("span", { className: "mono", style: "font-size:0.8125rem;color:var(--ink-2);" }, voiceTimerStart ? formatElapsed(voiceTimerStart) : "00:00");
    const holdBtn = el(
      "button",
      {
        type: "button",
        className: voiceListening ? "btn btn-rust" : "btn btn-green",
        style: "width:100%;",
        onPointerdown: (e) => {
          e.preventDefault();
          startCallerPtt(timerSpan);
        },
        onPointerup: () => stopCallerPtt(),
        onPointercancel: () => stopCallerPtt(),
        onKeydown: (e) => {
          if ((e.code === "Space" || e.key === "Enter") && !voiceListening) {
            e.preventDefault();
            startCallerPtt(timerSpan);
          }
        },
        onKeyup: (e) => {
          if ((e.code === "Space" || e.key === "Enter") && voiceListening) {
            e.preventDefault();
            stopCallerPtt();
          }
        },
      },
      voiceListening ? t("voiceMsgRecording") : reportMethod === "voice_msg" ? t("voiceMsgRecordHold") : t("voiceHold")
    );

    const sess = getState().sessions.caller;
    appendNodes(
      mountEl,
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;" },
        el("strong", { style: "font-size:0.875rem;" }, reportMethod === "voice_msg" ? t("methodVoiceMsg") : t("methodTalkRescue")),
        timerSpan
      ),
      el("div", { className: "field-hint" }, t("voiceMsgHint")),
      holdBtn,
      voiceStatusMsg ? el("div", { style: "font-size:0.8125rem;color:var(--ink-0);", role: "status" }, voiceStatusMsg) : null,
      sess && !sess.isTracking && voiceTurnsSent > 0
        ? el(
            "button",
            {
              type: "button",
              className: "underlined-action",
              style: "width:fit-content;font-size:0.8125rem;",
              onClick: () => renderTrackerShell(),
            },
            `Open live ticket ${formatHumanCaseId(sess.case_id, desk)}`
          )
        : null
    );
  }

  function renderIntake() {
    cleanupPoll();
    teardownShellAndMap();
    clearNode(container);

    shellHandle = renderShell({
      activeTab: "civilian",
      breadcrumb: t("bcCivilian"),
      onLangChange: () => renderCurrent(),
      onMotionChange: () => renderCurrent(),
    });

    // Left column: Incident map + legend + helper + Faizabad scenario disclosure
    mapCityEl = el("span", { className: "map-panel-city" }, desk.toUpperCase());
    const mapBox = el("div", { className: "intake-map-canvas", role: "region", "aria-label": t("incidentMapTitle") });
    legendCoordEl = el("span", { className: "mono", style: "font-size:0.75rem;color:var(--ink-2);" }, scenePin ? formatCoord(scenePin, 5) : t("legendPrompt"));

    const mapPanel = el(
      "div",
      { className: "map-panel" },
      el("div", { className: "map-panel-header" }, el("span", { className: "map-panel-title" }, t("incidentMapTitle")), mapCityEl),
      mapBox,
      el(
        "div",
        { className: "map-panel-legend" },
        el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-rust" }), t("legendIncident")),
        legendCoordEl
      )
    );

    const textInput = el("textarea", {
      className: "textarea urdu-copy",
      id: "caller-details-input",
      dir: "auto",
      rows: "3",
      value: detailsText,
      placeholder: t("detailsPlaceholder"),
      onInput: (e) => {
        detailsText = e.target.value;
      },
    });

    let deskBtns = {};
    const updateDeskUi = (nextDesk) => {
      desk = nextDesk;
      Object.entries(deskBtns).forEach(([k, btn]) => {
        btn.setAttribute("aria-pressed", k === desk ? "true" : "false");
      });
      syncIntakeReadouts();
    };

    const disclosure = el(
      "details",
      { className: "scenario-disclosure" },
      el("summary", {}, t("scenarioDisclosure")),
      el(
        "div",
        { className: "scenario-disclosure-body" },
        el("div", { className: "urdu-transcript", dir: "rtl", lang: "ur", style: "font-size:1rem;" }, SAMPLE_FAIZABAD_TEXT),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact",
            style: "width:fit-content;",
            onClick: () => {
              incidentType = "crash";
              selectTile("crash");
              detailsText = SAMPLE_FAIZABAD_TEXT;
              textInput.value = detailsText;
              scenePin = [...SAMPLE_FAIZABAD_PIN];
              manualDeskOverride = false;
              updateDeskUi("rawalpindi");
              syncIntakeMapMarkers();
              if (brandMapHandle) brandMapHandle.map.setView([scenePin[1], scenePin[0]], 14);
            },
          },
          t("useSampleCrash")
        )
      )
    );

    const leftCol = el(
      "div",
      {},
      mapPanel,
      el("p", { className: "field-hint", style: "margin:8px 0 0;" }, t("mapHelperTap")),
      disclosure
    );

    // Right column: thick top rule + form
    const methodBtns = {};
    const chooseSection = el("div", { style: "display:flex;flex-direction:column;gap:16px;" });
    voiceUiMount = el("div", { className: "voice-inline-box hidden" });

    const setMethod = (nextMethod) => {
      reportMethod = nextMethod;
      Object.entries(methodBtns).forEach(([k, b]) => b.setAttribute("aria-selected", k === nextMethod ? "true" : "false"));
      chooseSection.classList.toggle("hidden", nextMethod !== "choose");
      voiceUiMount.classList.toggle("hidden", nextMethod === "choose");
      renderInlineVoicePanel(voiceUiMount);
      if (nextMethod === "talk") {
        ensureCallerVoiceSocket().catch(() => {});
      }
    };

    const methodSeg = el(
      "div",
      { className: "seg-group", role: "tablist", "aria-label": t("reportMethodLabel") },
      ...[
        ["choose", t("methodChoose")],
        ["voice_msg", t("methodVoiceMsg")],
        ["talk", t("methodTalkRescue")],
      ].map(([id, label]) => {
        const b = el(
          "button",
          {
            type: "button",
            role: "tab",
            className: "seg-btn",
            "aria-selected": reportMethod === id ? "true" : "false",
            onClick: () => setMethod(id),
          },
          label
        );
        methodBtns[id] = b;
        return b;
      })
    );

    // 5 incident radio chips matching original: Crash, Medical, Fire, Rescue, Other
    const tileOptions = [
      { id: "crash", label: t("typeCrash") },
      { id: "medical", label: t("typeMedical") },
      { id: "fire", label: t("typeFire") },
      { id: "rescue", label: t("typeRescue") },
      { id: "other", label: t("typeOther") },
    ];
    const radioButtons = [];
    const selectTile = (id, focus = false) => {
      incidentType = id;
      radioButtons.forEach(({ id: rid, btn }) => {
        const checked = rid === id;
        btn.setAttribute("aria-checked", checked ? "true" : "false");
        btn.tabIndex = checked ? 0 : -1;
        if (checked && focus) btn.focus();
      });
    };

    const radioGroup = el(
      "div",
      { className: "radio-chip-row", role: "radiogroup", "aria-label": t("whatHappenedLabel") },
      ...tileOptions.map((opt, idx) => {
        const btn = el(
          "button",
          {
            type: "button",
            role: "radio",
            className: "radio-chip",
            "aria-checked": incidentType === opt.id ? "true" : "false",
            tabindex: incidentType === opt.id ? "0" : "-1",
            onClick: () => selectTile(opt.id),
            onKeydown: (evt) => {
              if (evt.key === "ArrowRight" || evt.key === "ArrowDown") {
                evt.preventDefault();
                selectTile(tileOptions[(idx + 1) % tileOptions.length].id, true);
              } else if (evt.key === "ArrowLeft" || evt.key === "ArrowUp") {
                evt.preventDefault();
                selectTile(tileOptions[(idx - 1 + tileOptions.length) % tileOptions.length].id, true);
              }
            },
          },
          el("span", { className: "radio-chip-ring", "aria-hidden": "true" }),
          el("span", {}, opt.label)
        );
        radioButtons.push({ id: opt.id, btn });
        return btn;
      })
    );

    chooseSection.append(
      el("div", { className: "field" }, el("span", { className: "field-label" }, t("whatHappenedLabel")), radioGroup),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("detailsLabel")), textInput)
    );

    const deskSeg = el(
      "div",
      { className: "seg-group", role: "group", "aria-label": t("deskLabel") },
      ...[
        ["rawalpindi", t("deskRawalpindi")],
        ["islamabad", t("deskIslamabad")],
      ].map(([id, label]) => {
        const b = el(
          "button",
          {
            type: "button",
            className: "seg-btn",
            "aria-pressed": desk === id ? "true" : "false",
            onClick: () => {
              manualDeskOverride = true;
              updateDeskUi(id);
            },
          },
          label
        );
        deskBtns[id] = b;
        return b;
      })
    );

    const witnessLabelEl = el("span", {}, witnessPin ? `${t("witnessLabel")} (${formatCoord(witnessPin, 4)})` : t("witnessLabel"));
    const shareWitnessBtn = el(
      "button",
      {
        type: "button",
        className: "underlined-action",
        onClick: () => {
          if (!navigator.geolocation) {
            pushToast({ message: "Geolocation unavailable. Tap the map to place a scene pin.", tone: "neutral" });
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              witnessPin = [Number(pos.coords.longitude.toFixed(5)), Number(pos.coords.latitude.toFixed(5))];
              witnessLabelEl.textContent = `${t("witnessLabel")} (${formatCoord(witnessPin, 4)})`;
              syncIntakeMapMarkers();
              pushToast({ message: "Witness location added.", tone: "neutral" });
            },
            () => pushToast({ message: "Location permission denied. You can still submit without witness coordinates.", tone: "neutral" }),
            { timeout: 6000 }
          );
        },
      },
      t("shareLocation")
    );

    const errBanner = el("div", { className: `notice notice-rust ${formError ? "" : "hidden"}`, role: "alert" }, formError);
    const submitBtn = el("button", { type: "submit", className: "btn btn-amber", style: "width:100%;", disabled: submitting }, submitting ? t("submitting") : t("sendReport"));

    const formCol = el(
      "form",
      {
        className: "intake-form-col",
        onSubmit: async (evt) => {
          evt.preventDefault();
          if (submitting) return;
          formError = "";
          errBanner.classList.add("hidden");

          // If voice session already created the case, update its pin if changed and open tracker
          const existingSess = getState().sessions.caller;
          if (existingSess && existingSess.case_id && existingSess.token && !existingSess.isTracking && voiceTurnsSent > 0) {
            if (scenePin) {
              try {
                await api.caseAction(existingSess.case_id, existingSess.token, {
                  action: "set_pin",
                  pin: scenePin,
                  witness_pin: witnessPin,
                });
              } catch {
                // ignore if already locked
              }
            }
            renderTrackerShell();
            return;
          }

          const cleanText = detailsText.trim();
          if (!scenePin && !cleanText) {
            formError = t("validationNeedPinOrText");
            errBanner.textContent = formError;
            errBanner.classList.remove("hidden");
            return;
          }

          let finalText = cleanText || null;
          if (!finalText && incidentType) {
            finalText =
              incidentType === "crash"
                ? "Road crash reported"
                : incidentType === "fire"
                ? "Fire reported"
                : incidentType === "medical"
                ? "Medical emergency reported"
                : incidentType === "rescue"
                ? "Rescue assistance requested"
                : "Incident reported";
          }

          submitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = t("submitting");

          try {
            const { data } = await api.createCase({
              desk,
              pin: scenePin,
              witness_pin: witnessPin,
              text: finalText,
            });
            setSession("caller", { case_id: data.case_id, token: data.caller_token, isTracking: false });
            pushToast({ message: `Report received: ${formatHumanCaseId(data.case_id, desk)}` });
            renderTrackerShell();
          } catch (err) {
            formError = err.detail || err.message;
            errBanner.textContent = formError;
            errBanner.classList.remove("hidden");
          } finally {
            submitting = false;
            submitBtn.disabled = false;
            submitBtn.textContent = t("sendReport");
          }
        },
      },
      errBanner,
      el("div", { className: "field" }, el("span", { className: "field-label" }, t("reportMethodLabel")), methodSeg),
      chooseSection,
      voiceUiMount,
      el(
        "div",
        { className: "field" },
        el("span", { className: "field-label" }, t("deskLabel")),
        deskSeg,
        el("span", { className: "field-hint" }, t("deskAutoHint"))
      ),
      el("div", { className: "witness-row" }, witnessLabelEl, shareWitnessBtn),
      submitBtn,
      el("p", { className: "emergency-quiet-line" }, `${t("emergencyPrefix")} `, el("a", { href: "tel:1122", className: "underlined-action" }, t("call1122")))
    );

    // Sync initial tab visibility
    setMethod(reportMethod);

    const pageHead = el(
      "div",
      {},
      el("h1", { className: "page-title" }, t("callerTitle")),
      el("p", { className: "page-subtitle" }, t("callerSubtitle"))
    );

    const main = el(
      "main",
      { className: "page-container", id: "main-content", tabindex: "-1" },
      pageHead,
      el("div", { className: "intake-grid" }, leftCol, formCol)
    );

    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);

    brandMapHandle = initBrandLeafletMap(mapBox, {
      center: scenePin ? [scenePin[1], scenePin[0]] : [33.662, 73.092],
      zoom: 13.5,
      zoomControl: true,
      scaleControl: true,
      attributionControl: true,
      interactive: true,
    });
    brandMapHandle.map.on("click", (evt) => {
      const pt = [Number(evt.latlng.lng.toFixed(5)), Number(evt.latlng.lat.toFixed(5))];
      scenePin = pt;
      if (!manualDeskOverride) {
        updateDeskUi(suggestDeskFromPin(pt));
      } else {
        syncIntakeReadouts();
      }
      syncIntakeMapMarkers();
    });
    syncIntakeMapMarkers();
    syncIntakeReadouts();
  }

  function renderTrackerShell() {
    teardownShellAndMap();
    clearNode(container);

    shellHandle = renderShell({
      activeTab: "civilian",
      breadcrumb: t("bcCivilianTrack"),
      onLangChange: () => renderCurrent(),
      onMotionChange: () => renderCurrent(),
    });

    mapCityEl = el("span", { className: "map-panel-city" }, desk.toUpperCase());
    const mapBox = el("div", { className: "intake-map-canvas" });
    legendCoordEl = el("span", { className: "mono", style: "font-size:0.75rem;color:var(--ink-2);" }, "--");

    const mapPanel = el(
      "div",
      { className: "map-panel" },
      el("div", { className: "map-panel-header" }, el("span", { className: "map-panel-title" }, t("incidentMapTitle")), mapCityEl),
      mapBox,
      el(
        "div",
        { className: "map-panel-legend" },
        el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-rust" }), t("legendScene")),
        legendCoordEl
      )
    );

    trackerMountEl = el("div", { className: "intake-form-col" });

    const pageHead = el(
      "div",
      {},
      el("h1", { className: "page-title" }, t("trackerTitle")),
      el("p", { className: "page-subtitle" }, t("trainingDisclaimer"))
    );

    const main = el(
      "main",
      { className: "page-container", id: "main-content", tabindex: "-1" },
      pageHead,
      el("div", { className: "intake-grid" }, mapPanel, trackerMountEl)
    );

    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);

    brandMapHandle = initBrandLeafletMap(mapBox, {
      center: [33.66444, 73.08694],
      zoom: 13.5,
      zoomControl: true,
      scaleControl: true,
      attributionControl: true,
      interactive: true,
    });
    routeGroup = window.L.layerGroup().addTo(brandMapHandle.map);

    pollTracker();
    cleanupPoll();
    pollTimer = setInterval(pollTracker, 1500);
  }

  async function pollTracker() {
    const sess = getState().sessions.caller;
    if (!sess || !sess.case_id || !sess.token || destroyed) return;
    try {
      const { data } = await api.getCase(sess.case_id, sess.token);
      if (destroyed) return;
      activeCaseView = data;
      renderTrackerSection();
      updateTrackerMap(data);
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      if (err?.status === 401 || err?.status === 403) {
        cleanupPoll();
        if (trackerMountEl) {
          clearNode(trackerMountEl);
          trackerMountEl.appendChild(
            el(
              "div",
              { className: "notice notice-rust", role: "alert" },
              el("span", {}, err.detail || "Tracking link expired or invalid."),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-compact",
                  onClick: () => {
                    setSession("caller", null);
                    renderIntake();
                  },
                },
                t("startNewReport")
              )
            )
          );
        }
      }
    }
  }

  function updateTrackerMap(cv) {
    if (!brandMapHandle || !window.L || !cv || !routeGroup) return;
    routeGroup.clearLayers();
    if (mapCityEl) mapCityEl.textContent = (cv.desk || "rawalpindi").toUpperCase();
    if (legendCoordEl) legendCoordEl.textContent = cv.pin ? formatCoord(cv.pin, 5) : "--";

    const pts = [];
    if (Array.isArray(cv.pin)) {
      window.L.marker([cv.pin[1], cv.pin[0]], { icon: makeBrandPinIcon("scene") }).addTo(routeGroup);
      pts.push([cv.pin[1], cv.pin[0]]);
    }
    if (Array.isArray(cv.witness_pin)) {
      window.L.marker([cv.witness_pin[1], cv.witness_pin[0]], { icon: makeBrandPinIcon("witness") }).addTo(routeGroup);
      pts.push([cv.witness_pin[1], cv.witness_pin[0]]);
    }
    for (const a of cv.assignments || []) {
      if (Array.isArray(a.start)) {
        window.L.circleMarker([a.start[1], a.start[0]], { radius: 6, color: "#163632", fillColor: "#215E46", fillOpacity: 0.95 }).addTo(routeGroup);
        pts.push([a.start[1], a.start[0]]);
      }
      const rawCoords = a.route?.coordinates || (a.start && a.pin ? [a.start, a.pin] : null);
      if (rawCoords && rawCoords.length >= 2) {
        const lineCoords = rawCoords.length <= 2 ? buildSimulatedRoute(rawCoords[0], rawCoords[rawCoords.length - 1], 24) : rawCoords;
        window.L.polyline(
          lineCoords.map(([lng, lat]) => [lat, lng]),
          { color: "#215E46", weight: 3.5, dashArray: a.source === "fixture" || rawCoords.length <= 2 ? "6 4" : undefined }
        ).addTo(routeGroup);
      }
    }
    if (pts.length >= 2) brandMapHandle.map.fitBounds(pts, { padding: [44, 44], maxZoom: 15 });
    else if (pts.length === 1) brandMapHandle.map.setView(pts[0], 14);
  }

  function renderTrackerSection() {
    if (!trackerMountEl || destroyed) return;
    clearNode(trackerMountEl);
    const sess = getState().sessions.caller;
    const cv = activeCaseView;

    if (!cv) {
      trackerMountEl.appendChild(el("div", { className: "field-hint" }, "Loading case status..."));
      return;
    }

    const humanId = formatHumanCaseId(cv.case_id, cv.desk);
    const stepIdx = TIMELINE_STEPS.indexOf(cv.status);

    appendNodes(
      trackerMountEl,
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;" },
        el("h2", { className: "section-heading" }, `${t("caseNumber")} `, bdiMono(humanId)),
        el("span", { className: `status-chip ${cv.status === "en_route" || cv.status === "arrived" ? "" : "status-chip-amber"}` }, tStatus(cv.status))
      ),
      cv.status === "en_route" ? el("div", { className: "notice notice-safe", role: "status" }, el("strong", {}, t("helpOnTheWay"))) : null,
      cv.reconnect_requested
        ? el(
            "div",
            { className: "notice notice-amber", role: "alert" },
            el("span", {}, t("voiceReconnectAlert")),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-compact btn-amber",
                onClick: () => voiceClient.connect({ caseId: sess.case_id, token: sess.token }),
              },
              t("voiceRejoin")
            )
          )
        : null,
      el(
        "div",
        { className: "tracker-steps", role: "list", "aria-label": "Case progress" },
        ...TIMELINE_STEPS.map((stKey, idx) => {
          const cls = idx < stepIdx ? "tracker-step is-done" : idx === stepIdx ? "tracker-step is-current" : "tracker-step";
          return el("div", { className: cls, role: "listitem" }, tStatus(stKey));
        })
      ),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:0.8125rem;color:var(--ink-2);" },
        el("span", {}, `Desk: ${cv.desk} | Pin: `, bdiMono(formatCoord(cv.pin, 5))),
        el("span", {}, "Updated: ", bdiMono(formatTimestamp(cv.updated_at)))
      )
    );

    // Assigned units
    const unitsBox = el("div", { className: "field" }, el("span", { className: "field-label" }, t("assignedUnits")));
    if (!cv.assignments || !cv.assignments.length) {
      unitsBox.appendChild(el("div", { className: "field-hint" }, t("noUnitsYet")));
    } else {
      for (const a of cv.assignments) {
        unitsBox.appendChild(
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:var(--bg-field);border:1px solid var(--line);" },
            el(
              "div",
              {},
              el("strong", {}, bdiMono(a.unit_id), ` (${a.capability})`),
              el("div", { className: "field-hint" }, `${formatEta(a.eta_seconds) || t("etaUnavailable")} · ${a.source === "fixture" ? t("routeSimulatedLabel") : a.source}`)
            ),
            el("span", { className: a.status === "declined" ? "status-chip status-chip-rust" : "status-chip" }, tStatus(a.status))
          )
        );
      }
    }
    trackerMountEl.appendChild(unitsBox);

    // Simulated WhatsApp preview (caller only)
    if (cv.whatsapp_preview) {
      const wa = cv.whatsapp_preview;
      const fullLink = `${window.location.origin}${wa.tracking_path}`;
      trackerMountEl.appendChild(
        el(
          "div",
          { className: "wa-panel" },
          el(
            "div",
            { className: "wa-panel-head" },
            el("span", {}, t("whatsappTitle")),
            el("span", { className: "mono", style: "font-size:0.75rem;" }, bdiMono(wa.receipt_id))
          ),
          el(
            "div",
            { className: "wa-panel-body" },
            el("div", { style: "font-size:0.9rem;" }, wa.text),
            el("div", { className: "field-hint" }, t("whatsappDisclaimer")),
            el(
              "div",
              { style: "display:flex;flex-wrap:wrap;gap:12px;align-items:center;" },
              el("a", { href: wa.tracking_path, target: "_blank", rel: "noopener", className: "btn btn-compact btn-amber" }, t("whatsappOpenLink")),
              el(
                "button",
                {
                  type: "button",
                  className: "underlined-action",
                  onClick: async () => {
                    try {
                      await navigator.clipboard.writeText(fullLink);
                      pushToast({ message: t("whatsappCopied") });
                    } catch {
                      pushToast({ message: fullLink });
                    }
                  },
                },
                t("whatsappCopyLink")
              )
            )
          )
        )
      );
    }

    // Two-way voice control for primary caller (not tracking links)
    if (!sess?.isTracking) {
      const pttBtn = el(
        "button",
        {
          type: "button",
          className: voiceListening ? "btn btn-rust" : "btn btn-green",
          disabled: !voiceConnected,
          onPointerdown: (e) => {
            e.preventDefault();
            startCallerPtt(null);
          },
          onPointerup: () => stopCallerPtt(),
        },
        voiceListening ? t("voiceListening") : t("voiceHold")
      );
      trackerMountEl.appendChild(
        el(
          "div",
          { className: "voice-inline-box" },
          el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
            el("strong", { style: "font-size:0.875rem;" }, t("voiceCallerTitle")),
            !voiceConnected
              ? el("button", { type: "button", className: "btn btn-compact", onClick: () => voiceClient.connect({ caseId: sess.case_id, token: sess.token }) }, t("voiceJoin"))
              : el("button", { type: "button", className: "underlined-action", onClick: () => voiceClient.disconnect() }, t("voiceLeave"))
          ),
          pttBtn
        )
      );
    }

    appendNodes(
      trackerMountEl,
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--line-soft);" },
        el("button", { type: "button", className: "underlined-action", onClick: pollTracker }, t("refreshStatus")),
        el(
          "button",
          {
            type: "button",
            className: "underlined-action",
            onClick: () => {
              setSession("caller", null);
              activeCaseView = null;
              reportMethod = "choose";
              incidentType = "crash";
              desk = "rawalpindi";
              manualDeskOverride = false;
              detailsText = "";
              scenePin = null;
              witnessPin = null;
              formError = "";
              voiceTurnsSent = 0;
              voiceStatusMsg = "";
              if (window.location.search) {
                window.history.replaceState(null, "", `${window.location.pathname}#caller`);
              }
              renderIntake();
            },
          },
          t("startNewReport")
        )
      ),
      el("p", { className: "emergency-quiet-line" }, `${t("emergencyPrefix")} `, el("a", { href: "tel:1122", className: "underlined-action" }, t("call1122")))
    );
  }

  function renderCurrent() {
    const sess = getState().sessions.caller;
    if (sess && sess.case_id && sess.token && (sess.isTracking || voiceTurnsSent === 0 || activeCaseView)) {
      renderTrackerShell();
    } else {
      renderIntake();
    }
  }

  renderCurrent();

  return {
    destroy() {
      destroyed = true;
      cleanupPoll();
      stopVoiceTimer();
      capture.stop();
      playback.destroy();
      voiceClient.disconnect();
      teardownShellAndMap();
    },
  };
}
