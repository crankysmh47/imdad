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
  assignmentRoute,
  trackingUrl,
  safeJsonSet,
} from "../core/utils.js";
import { t, tStatus } from "../core/i18n.js";
import { api } from "../core/api.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";
import { renderShell } from "./shell.js";
import { createAudioCapture } from "../audio/audio-capture.js";
import { createAudioPlayback } from "../audio/audio-playback.js";
import { createVoiceClient } from "../audio/voice-client.js";
import { sendVoiceNote, waveFile } from "../audio/recorded-note.js";
import { liveLocation } from "../core/live-location.js";
import { icon } from "../core/icons.js";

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
  let reportMethod = null;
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
  let trackerKey = "";
  let voiceConnected = false;
  let voiceListening = false;
  let voiceStatusMsg = "";
  let voiceTimerStart = null;
  let voiceTimerInterval = null;
  let voiceTurnsSent = 0;
  let voicePress = null;
  let startingVoice = false;
  let voiceLimit = null;
  let voiceConnectTask = null;
  const voiceEvents = new AbortController();

  const capture = createAudioCapture();
  const noteCapture = createAudioCapture();
  let noteChunks, noteUrl, noteTimer, noteTicket, noteStarting = false, noteRecording = false;
  const playback = createAudioPlayback();
  let completeVoiceConnect = null;

  const voiceClient = createVoiceClient({
    onReady: () => {
      voiceConnected = true;
      completeVoiceConnect?.();
      if (!destroyed) syncVoiceInlineUi();
    },
    onAudio: (buf) => {
      if (!capture.isActive()) playback.enqueuePcm(buf);
    },
    onError: (detail) => {
      voiceStatusMsg = detail || t("voiceErrSocket");
      completeVoiceConnect?.(new Error(voiceStatusMsg));
      stopCallerPtt();
      pushToast({ message: voiceStatusMsg, tone: "rust" });
      if (!destroyed) syncVoiceInlineUi();
    },
    onStatus: (st) => {
      voiceConnected = st === "ready";
      if (!voiceConnected && voiceListening) stopCallerPtt();
      if (!destroyed) syncVoiceInlineUi();
    },
  });

  if (routeInfo.track && routeInfo.caseId) {
    setSession("tracking", { case_id: routeInfo.caseId, token: routeInfo.track, isTracking: true });
    const url = new URL(location.href);
    url.searchParams.delete("track");
    url.searchParams.delete("case");
    url.hash = "caller";
    history.replaceState(null, "", url);
  }
  const callerSession = () => getState().sessions.tracking || getState().sessions.caller;
  let gpsState = "off";
  let gpsButton, gpsLabel, recordButton, pendingPin;
  const gps = liveLocation({
    getTarget() {
      const sess = callerSession();
      if (!sess || sess.isTracking || ["closed", "referred"].includes(activeCaseView?.status)) return null;
      return { path: "/cases/" + encodeURIComponent(sess.case_id) + "/location", token: sess.token };
    },
    onState(state) {
      gpsState = state;
      syncGps();
    },
    onPoint(point) {
      witnessPin = point;
      if (!trackerMountEl) syncIntakeMapMarkers();
    },
    onError: (message) => pushToast({ message, tone: "rust" }),
  });

  function syncGps() {
    if (!gpsButton) return;
    gpsButton.setAttribute("aria-pressed", String(gpsState !== "off"));
    gpsButton.lastChild.textContent = t(gpsState === "off" ? "gpsShare" : "gpsStop");
    gpsLabel.textContent = t(({ off: "gpsOptional", waiting: "gpsWaiting", ready: "gpsReady", live: "gpsLive", paused: "gpsPaused" })[gpsState]);
  }

  function locationControl() {
    gpsButton = el("button", {
      type: "button", className: "btn live-gps-button",
      onClick: () => gps.enabled ? gps.stop() : gps.start(),
    }, icon("witness", { size: 20 }), el("span", {}));
    gpsLabel = el("p", { className: "field-hint", role: "status" });
    syncGps();
    return el("div", { className: "live-gps-control" }, gpsButton, gpsLabel);
  }

  function clearNote() {
    clearTimeout(noteTimer);
    noteCapture.stop();
    noteRecording = false;
    if (noteUrl) URL.revokeObjectURL(noteUrl);
    noteChunks = noteUrl = noteTicket = null;
    voiceStatusMsg = "";
  }

  function stopNote() {
    clearTimeout(noteTimer);
    noteCapture.stop();
    noteRecording = false;
    if (noteChunks?.some((chunk) => chunk.byteLength)) noteUrl = URL.createObjectURL(waveFile(noteChunks));
    else voiceStatusMsg = t("voiceNoteEmpty");
    syncVoiceInlineUi();
  }

  async function recordNote() {
    if (noteRecording) return stopNote();
    if (noteStarting || submitting) return;
    clearNote();
    noteStarting = true;
    const chunks = [];
    noteChunks = chunks;
    try {
      await noteCapture.start((chunk) => chunks.push(chunk));
      if (destroyed || reportMethod !== "voice_msg" || noteChunks !== chunks) {
        noteCapture.stop();
        return;
      }
      noteRecording = true;
      noteTimer = setTimeout(stopNote, 40000);
    } catch (error) {
      if (!destroyed && noteChunks === chunks)
        voiceStatusMsg = error.code === "denied" ? t("voiceErrDenied") : t("voiceErrNoDevice");
    } finally {
      noteStarting = false;
      if (!destroyed) syncVoiceInlineUi();
    }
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
  function ensureCallerVoiceSocket() {
    voiceConnectTask ??= connectCaller().finally(() => { voiceConnectTask = null; });
    return voiceConnectTask;
  }

  async function connectCaller() {
    let sess = getState().sessions.caller;
    if (!sess || !sess.case_id || !sess.token) {
      const { data } = await api.createCase({
        desk,
        pin: scenePin,
        witness_pin: null,
      });
      if (destroyed) return;
      sess = { case_id: data.case_id, token: data.caller_token, isTracking: false };
      setSession("caller", sess);
    }
    if (voiceClient.isReady()) return sess;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => completeVoiceConnect?.(new Error(t("voiceErrSocket"))), 7000);
      completeVoiceConnect = (error) => {
        completeVoiceConnect = null;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      voiceClient.connect({ caseId: sess.case_id, token: sess.token });
    });
    return sess;
  }

  async function startCallerPtt(press, timerEl) {
    startingVoice = true;
    try {
      await ensureCallerVoiceSocket();
      if (destroyed || voicePress !== press) return;
      playback.stopPlayback();
      await capture.start((pcmBuf) => {
        if (voiceListening) voiceClient.sendPcm(pcmBuf);
      });
      if (destroyed || voicePress !== press) {
        capture.stop();
        return;
      }
      if (!voiceClient.sendTurnStart()) {
        capture.stop();
        throw new Error(t("voiceErrSocket"));
      }
      voiceListening = true;
      voiceTimerStart = new Date().toISOString();
      voiceStatusMsg = t("voiceMsgRecording");
      if (timerEl) timerEl.textContent = "00:00";
      voiceTimerInterval = setInterval(() => {
        const indicator = voiceUiMount?.querySelector("[data-voice-timer]");
        if (indicator && voiceTimerStart) indicator.textContent = formatElapsed(voiceTimerStart);
      }, 400);
      voiceLimit = setTimeout(stopCallerPtt, 59000);
      syncVoiceInlineUi();
    } catch (err) {
      capture.stop();
      if (destroyed || voicePress !== press) return;
      voicePress = null;
      const code = err?.code;
      voiceStatusMsg = code === "no_device" ? t("voiceErrNoDevice") : code === "unsupported" ? t("voiceErrUnsupported") : code === "denied" ? t("voiceErrDenied") : err.message;
      pushToast({ message: voiceStatusMsg, tone: "rust" });
      syncVoiceInlineUi();
    } finally {
      startingVoice = false;
    }
  }

  function stopCallerPtt() {
    voicePress = null;
    if (!voiceListening) return;
    capture.stop();
    clearTimeout(voiceLimit);
    const sent = voiceClient.sendTurnEnd();
    voiceListening = false;
    stopVoiceTimer();
    if (sent) voiceTurnsSent += 1;
    voiceStatusMsg = t(sent ? "voiceMsgReady" : "voiceErrSocket");
    syncVoiceInlineUi();
  }

  function pressVoice(event, timerEl = null) {
    event.preventDefault();
    if (voicePress || startingVoice) return;
    const press = { key: event.code, pointer: event.pointerId };
    voicePress = press;
    void startCallerPtt(press, timerEl);
  }

  const releaseOptions = { signal: voiceEvents.signal };
  for (const event of ["pointerup", "pointercancel"]) {
    window.addEventListener(event, (e) => {
      if (voicePress && e.pointerId === voicePress.pointer) stopCallerPtt();
    }, releaseOptions);
  }
  window.addEventListener("keyup", (e) => {
    if (voicePress && e.code === voicePress.key) stopCallerPtt();
  }, releaseOptions);
  window.addEventListener("blur", stopCallerPtt, releaseOptions);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopCallerPtt();
      if (noteRecording) stopNote();
    }
  }, releaseOptions);

  const voiceHoldEvents = (timerEl = null) => ({
    "aria-pressed": String(voiceListening),
    onPointerdown: (e) => { if (e.button === 0) pressVoice(e, timerEl); },
    onKeydown: (e) => {
      if (!e.repeat && (e.code === "Space" || e.key === "Enter")) pressVoice(e, timerEl);
    },
  });

  function syncVoiceInlineUi() {
    if (recordButton) {
      recordButton.disabled = noteStarting || submitting;
      recordButton.lastChild.textContent = t(noteRecording ? "voiceStopNote" : noteUrl ? "voiceRecordAgain" : "voiceRecordNote");
    }
    if (voiceUiMount) renderInlineVoicePanel(voiceUiMount);
    if (trackerMountEl) renderTrackerSection();
  }

  function renderInlineVoicePanel(mountEl) {
    clearNode(mountEl);
    if (!reportMethod || reportMethod === "choose") return;
    if (reportMethod === "voice_msg") {
      appendNodes(mountEl,
        el("p", { className: "field-hint", role: "status" },
          voiceStatusMsg || t(noteRecording ? "voiceMsgRecording" : noteUrl ? "voiceNotePreview" : "voiceNoteHint")),
        noteUrl ? el("audio", { controls: true, src: noteUrl, "aria-label": t("voiceNotePreview") }) : null,
        noteUrl ? el("button", { type: "submit", className: "btn btn-amber", disabled: submitting }, t("voiceSendNote")) : null
      );
      return;
    }

    const timerSpan = el("span", { className: "mono", dataset: { voiceTimer: "" }, style: "font-size:0.8125rem;color:var(--ink-2);" }, voiceTimerStart ? formatElapsed(voiceTimerStart) : "00:00");
    const holdBtn = el(
      "button",
      {
        type: "button",
        className: voiceListening ? "btn btn-rust" : "btn btn-green",
        style: "width:100%;touch-action:none;",
        ...voiceHoldEvents(timerSpan),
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
    trackerMountEl = null;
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
              setMethod("choose");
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
      stopCallerPtt();
      if (submitting || noteStarting) return;
      if (nextMethod !== reportMethod && reportMethod === "voice_msg") clearNote();
      reportMethod = nextMethod;
      Object.entries(methodBtns).forEach(([k, b]) => b.setAttribute("aria-pressed", String(k === nextMethod)));
      chooseSection.classList.toggle("hidden", nextMethod !== "choose");
      voiceUiMount.classList.toggle("hidden", nextMethod !== "voice_msg");
      submitBtn.classList.toggle("hidden", nextMethod !== "choose");
      renderInlineVoicePanel(voiceUiMount);
    };

    const methodSeg = el(
      "div",
      { className: "intake-contact", role: "group", "aria-label": t("reportMethodLabel") },
      ...[
        ["voice_msg", "mic"],
        ["talk", "phone"],
      ].map(([id, symbol]) => {
        const b = el(
          "button",
          {
            type: "button",
            className: "btn " + (id === "voice_msg" ? "btn-green" : ""),
            "aria-pressed": String(reportMethod === id),
            onClick: async () => {
              if (submitting || noteStarting) return;
              setMethod(id);
              if (id === "voice_msg") return recordNote();
              submitting = true;
              b.disabled = true;
              try {
                await ensureCallerVoiceSocket();
                if (!destroyed) renderTrackerShell();
              } catch (error) {
                if (!destroyed) pushToast({ message: error.message, tone: "rust" });
              } finally {
                submitting = false;
                b.disabled = false;
              }
            },
          },
          icon(symbol, { size: 28 }),
          el("span", {}, t(id === "voice_msg" ? "voiceRecordNote" : "voiceCallApp"))
        );
        methodBtns[id] = b;
        if (id === "voice_msg") recordButton = b;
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

          if (reportMethod === "voice_msg") {
            if (!noteUrl) return;
            submitting = true;
            voiceStatusMsg = t("submitting");
            syncVoiceInlineUi();
            try {
              if (!noteTicket) {
                const { data } = await api.createCase({ desk, pin: scenePin });
                noteTicket = { case_id: data.case_id, token: data.caller_token, intake: "voice_msg" };
              }
              if (destroyed) return;
              await sendVoiceNote(noteTicket.case_id, noteTicket.token, noteChunks, voiceEvents.signal, () => {
                voiceStatusMsg = t("voiceTranscribing");
                syncVoiceInlineUi();
              });
              if (!destroyed) {
                setSession("caller", noteTicket);
                renderTrackerShell();
                showReportSubmitted(noteTicket.case_id, desk);
                clearNote();
              }
            } catch (error) {
              if (!destroyed) voiceStatusMsg = error.message;
            } finally {
              submitting = false;
              if (!destroyed) syncVoiceInlineUi();
            }
            return;
          }
          if (reportMethod !== "choose") return;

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

          const request = { desk, pin: scenePin, text: finalText };
          if (reportMethod === "choose" && navigator.onLine === false) {
            safeJsonSet("ng.outbox", request, "sessionStorage");
            errBanner.textContent = "Saved on this device. The training report will be sent when you reconnect.";
            errBanner.classList.remove("hidden");
            return;
          }

          submitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = t("submitting");

          try {
            const { data } = await api.createCase(request);
            if (destroyed) return;
            setSession("caller", { case_id: data.case_id, token: data.caller_token, isTracking: false });
            renderTrackerShell();
            showReportSubmitted(data.case_id, desk);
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
      methodSeg,
      voiceUiMount,
      locationControl(),
      el("button", { type: "button", className: "underlined-action manual-report-link", onClick: () => setMethod(reportMethod === "choose" ? null : "choose") }, t("voiceWriteInstead")),
      chooseSection,
      el(
        "div",
        { className: "field" },
        el("span", { className: "field-label" }, t("deskLabel")),
        deskSeg,
        el("span", { className: "field-hint" }, t("deskAutoHint"))
      ),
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
      el("div", { className: "intake-grid intake-primary-grid" }, formCol, leftCol)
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

  function showReportSubmitted(caseId, reportDesk) {
    const main = container.querySelector("#main-content");
    const confirmation = el("dialog", {
      className: "report-confirmation",
      "aria-labelledby": "report-confirmation-title",
      "aria-describedby": "report-confirmation-description",
    },
    el("form", { method: "dialog" },
      el("span", { className: "report-confirmation-mark", "aria-hidden": "true" }, icon("check", { size: 28 })),
      el("h2", { id: "report-confirmation-title" }, t("reportSubmitted")),
      el("p", { id: "report-confirmation-description" }, t("reportSubmittedDetail")),
      el("div", { className: "report-confirmation-ticket" },
        el("span", {}, t("caseNumber")),
        bdiMono(formatHumanCaseId(caseId, reportDesk))
      ),
      el("button", { type: "submit", className: "btn btn-green", autofocus: true }, t("viewReportStatus"))
    ));
    confirmation.addEventListener("close", () => confirmation.remove(), { once: true });
    main.appendChild(confirmation);
    main.focus();
    confirmation.showModal();
  }

  function renderTrackerShell() {
    trackerKey = "";
    voiceUiMount = null;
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
      el("div", { className: "intake-grid intake-primary-grid" }, trackerMountEl, mapPanel)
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
    brandMapHandle.map.on("click", ({ latlng }) => {
      const sess = callerSession();
      if (!sess || sess.isTracking || !activeCaseView || activeCaseView.assignments?.length ||
        ["closed", "referred"].includes(activeCaseView.status)) return;
      pendingPin = [latlng.lng, latlng.lat];
      renderTrackerSection();
      updateTrackerMap(activeCaseView);
    });

    pollTracker();
    cleanupPoll();
    pollTimer = setInterval(pollTracker, 1500);
  }

  async function pollTracker() {
    const sess = callerSession();
    if (!sess || !sess.case_id || !sess.token || destroyed) return;
    try {
      const { data } = await api.getCase(sess.case_id, sess.token);
      if (destroyed || callerSession() !== sess) return;
      const nextKey = JSON.stringify(data);
      if (trackerKey === nextKey) return;
      trackerKey = nextKey;
      activeCaseView = data;
      if (data.assignments?.length || ["closed", "referred"].includes(data.status)) pendingPin = null;
      if (["closed", "referred"].includes(data.status) && gps.enabled) gps.stop(false);
      renderTrackerSection();
      updateTrackerMap(data);
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      if ([401, 403, 404].includes(err?.status)) {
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
                    resetReport();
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
    const pin = pendingPin || cv.pin;
    if (legendCoordEl) legendCoordEl.textContent = pin ? formatCoord(pin, 5) : "--";

    const pts = [];
    if (Array.isArray(pin)) {
      const label = t(cv.spoken_scene && !cv.pin_confirmed && !pendingPin ? "voiceSuggestedPin" : "legendScene");
      window.L.marker([pin[1], pin[0]], { icon: makeBrandPinIcon("scene"), title: label, zIndexOffset: 100 }).addTo(routeGroup);
      pts.push([pin[1], pin[0]]);
    }
    const witness = cv.caller_gps?.point || cv.witness_pin;
    if (Array.isArray(witness)) {
      window.L.marker([witness[1], witness[0]], { icon: makeBrandPinIcon("witness"), title: t(cv.caller_gps ? "gpsLive" : "witnessLabel") }).addTo(routeGroup);
      pts.push([witness[1], witness[0]]);
    }
    for (const a of cv.assignments || []) {
      const point = a.crew_gps?.point || (["arrived", "cleared"].includes(a.status) ? a.pin : a.start);
      if (Array.isArray(point)) {
        const label = a.crew_gps ? t("gpsCrewLive") : t(["arrived", "cleared"].includes(a.status) ? "crewArrive" : "gpsCrewStart");
        const marker = window.L.circleMarker([point[1], point[0]], { radius: a.crew_gps ? 9 : 6, color: "#163632", fillColor: "#215E46", fillOpacity: 0.95 }).addTo(routeGroup);
        marker.bindTooltip(document.createTextNode(a.unit_id + " · " + label));
        pts.push([point[1], point[0]]);
      }
      const route = assignmentRoute(a);
      if (route) {
        window.L.polyline(
          route.coords.map(([lng, lat]) => [lat, lng]),
          { color: "#215E46", weight: 3.5, dashArray: route.simulated ? "6 4" : undefined }
        ).addTo(routeGroup);
      }
    }
    if (pts.length >= 2) brandMapHandle.map.fitBounds(pts, { padding: [44, 44], maxZoom: 15 });
    else if (pts.length === 1) brandMapHandle.map.setView(pts[0], 14);
  }

  function renderTrackerSection() {
    if (!trackerMountEl || destroyed) return;
    clearNode(trackerMountEl);
    const sess = callerSession();
    const cv = activeCaseView;

    if (!cv) {
      trackerMountEl.appendChild(el("div", { className: "field-hint" }, "Loading case status..."));
      return;
    }

    const humanId = formatHumanCaseId(cv.case_id, cv.desk);
    const stepIdx = TIMELINE_STEPS.indexOf(cv.status);

    appendNodes(
      trackerMountEl,
      sess?.intake === "voice_msg" ? el("div", { className: "notice notice-safe voice-receipt" },
        el("strong", {}, t("voiceReceipt")), el("p", {}, t("voiceReceiptDetail"))) : null,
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
      el("div", { className: "tracker-progress" },
        stepIdx >= 0 ? el("progress", {
          className: "tracker-progress-fill",
          max: TIMELINE_STEPS.length,
          value: stepIdx + 1,
          "aria-label": t("caseProgress"),
          "aria-valuetext": tStatus(cv.status),
        }) : null,
        el(
          "div",
          { className: "tracker-steps", role: "list", "aria-label": t("caseProgress") },
          ...TIMELINE_STEPS.map((stKey, idx) => {
            const cls = idx < stepIdx ? "tracker-step is-done" : idx === stepIdx ? "tracker-step is-current" : "tracker-step";
            return el("div", { className: cls, role: "listitem", "aria-current": idx === stepIdx ? "step" : null }, tStatus(stKey));
          })
        )
      ),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:0.8125rem;color:var(--ink-2);" },
        el("span", {}, `Desk: ${cv.desk} | Pin: `, bdiMono(formatCoord(cv.pin, 5))),
        el("span", {}, "Updated: ", bdiMono(formatTimestamp(cv.updated_at)))
      )
    );
    if (!sess?.isTracking && !cv.assignments?.length && !["closed", "referred"].includes(cv.status)) {
      if (cv.spoken_scene && !cv.pin_confirmed) trackerMountEl.appendChild(el("p", { className: "field-hint" }, t("voiceSuggestedPin")));
      if (pendingPin) trackerMountEl.appendChild(el("button", {
        type: "button", className: "btn",
        onClick: async () => {
          try {
            await api.caseAction(sess.case_id, sess.token, { action: "set_pin", pin: pendingPin });
            pendingPin = null;
            await pollTracker();
          } catch (error) {
            pushToast({ message: error.message, tone: "rust" });
          }
        },
      }, t("voiceSavePin")));
    }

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
              el("div", { className: "field-hint" }, a.crew_gps
                ? `${t("gpsCrewLive")} · ${formatTimestamp(a.crew_gps.at)}`
                : `${formatEta(a.eta_seconds) || t("etaUnavailable")} · ${a.source === "fixture" ? t("routeSimulatedLabel") : a.source}`)
            ),
            el("span", { className: a.status === "declined" ? "status-chip status-chip-rust" : "status-chip" }, tStatus(a.status))
          )
        );
      }
    }
    trackerMountEl.appendChild(unitsBox);

    // Simulated WhatsApp preview (caller only)
    const wa = cv.whatsapp_preview;
    const tracking = wa?.simulated === true ? trackingUrl(wa.tracking_path) : null;
    if (tracking) {
      const fullLink = tracking.href;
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
              el("a", { href: fullLink, target: "_blank", rel: "noopener noreferrer", className: "btn btn-compact btn-amber" }, t("whatsappOpenLink")),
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
      if (!["closed", "referred"].includes(cv.status)) trackerMountEl.appendChild(locationControl());
      const pttBtn = el(
        "button",
        {
          type: "button",
          className: voiceListening ? "btn btn-rust" : "btn btn-green",
          style: "touch-action:none;",
          disabled: !voiceConnected,
          ...voiceHoldEvents(),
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
            onClick: resetReport,
          },
          t("startNewReport")
        )
      ),
      el("p", { className: "emergency-quiet-line" }, `${t("emergencyPrefix")} `, el("a", { href: "tel:1122", className: "underlined-action" }, t("call1122")))
    );
  }

  function resetReport() {
    const tracking = callerSession()?.isTracking;
    gps.stop();
    clearNote();
    pendingPin = null;
    stopCallerPtt();
    voiceClient.disconnect();
    setSession(tracking ? "tracking" : "caller", null);
    activeCaseView = null;
    reportMethod = null;
    incidentType = "crash";
    desk = "rawalpindi";
    manualDeskOverride = false;
    detailsText = "";
    scenePin = null;
    witnessPin = null;
    formError = "";
    voiceTurnsSent = 0;
    voiceStatusMsg = "";
    renderCurrent();
  }

  function renderCurrent() {
    const sess = callerSession();
    if (sess && sess.case_id && sess.token && (sess.isTracking || voiceTurnsSent === 0 || activeCaseView)) {
      renderTrackerShell();
    } else {
      renderIntake();
    }
  }

  renderCurrent();
  const submittedReport = routeInfo.submittedReport;
  if (submittedReport && callerSession()?.case_id === submittedReport.caseId && !callerSession().isTracking) {
    showReportSubmitted(submittedReport.caseId, submittedReport.desk);
  }

  return {
    destroy() {
      destroyed = true;
      gps.stop();
      clearNote();
      voiceEvents.abort();
      stopCallerPtt();
      completeVoiceConnect?.(new Error(t("voiceErrSocket")));
      cleanupPoll();
      stopVoiceTimer();
      capture.stop();
      playback.destroy();
      voiceClient.disconnect();
      teardownShellAndMap();
    },
  };
}
