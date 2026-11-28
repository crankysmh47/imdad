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
  uuid,
} from "../core/utils.js";
import { t, tStatus } from "../core/i18n.js";
import { fileBase64, mediaControl, scenePhotoInput } from "../core/case-media.js";
import { api } from "../core/api.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { createMapMotion } from "../core/map-motion.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";
import { renderShell } from "./shell.js";
import { createAudioCapture } from "../audio/audio-capture.js";
import { createAudioPlayback } from "../audio/audio-playback.js";
import { createVoiceClient } from "../audio/voice-client.js";
import { waveFile } from "../audio/recorded-note.js";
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
  let mapMotion = null;
  let trackerTimeline = null;
  let playCallJoin = false;
  let framedTracker = false;
  let pollingTracker = false;
  let trackerSummary = null;
  let trackerControlsKey = "";
  let readbackAttempt = null;
  let pendingPhotos = [];
  let followupText = "";
  let sendingPhotos = false;
  let requestingCall = false;
  let followupBusy = false;
  let followupAction = null;
  let trackerStale = null;
  let pollTimer = null;

  // Intake form state
  let reportMethod = "voice_msg";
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
  let callerMuted = false;
  let userLeftCall = false;
  let voiceStatusMsg = "";
  let voiceTimerStart = null;
  let voiceTimerInterval = null;
  let voiceTurnsSent = 0;
  let voicePress = null;
  let startingVoice = false;
  let voiceLimit = null;
  let voiceConnectTask = null;
  let micReadyTask = null;
  const voiceEvents = new AbortController();

  const capture = createAudioCapture();
  const noteCapture = createAudioCapture();
  let noteChunks, noteUrl, noteTimer, noteTicket, noteStarting = false, noteRecording = false;
  let callAttachment = null;
  const playback = createAudioPlayback();
  let completeVoiceConnect = null;

  const voiceClient = createVoiceClient({
    onReady: () => {
      voiceConnected = true;
      completeVoiceConnect?.();
      if (!destroyed && activeCaseView?.dispatcher_joined && !callerMuted && !userLeftCall) {
        void startCallerLiveMic();
      }
      if (!destroyed) syncVoiceInlineUi();
    },
    onConversation: (joined) => {
      if (destroyed) return;
      if (activeCaseView) activeCaseView.dispatcher_joined = joined;
      if (joined && !callerMuted && !userLeftCall) {
        void startCallerLiveMic();
      } else if (!joined && voiceListening) {
        stopCallerPtt();
      }
      syncVoiceInlineUi();
      void pollTracker();
    },
    onAudio: (buf) => {
      playback.enqueuePcm(buf);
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
  let sharedPoint = null;
  let gpsButton, gpsLabel, recordButton, pendingPin, usePosition;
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
      sharedPoint = point;
      if (usePosition) usePosition.disabled = !point;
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
    if (noteRecording) {
      stopNote();
      if (noteUrl) recordButton.closest("form").requestSubmit();
      return;
    }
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
    mapMotion?.destroy();
    mapMotion = null;
    trackerTimeline = null;
    playCallJoin = false;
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

  function makeBrandPinIcon(kind, animate = true) {
    const L = window.L;
    return L.divIcon({
      className: "",
      html: `<div class="civilian-pin-wrap${animate ? " is-new-pin" : ""}"><span class="civilian-pin-ripple"></span><span class="civilian-pin-dot ${kind === "witness" ? "is-witness" : "is-scene"}"></span></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
  }

  function syncIntakeMapMarkers() {
    if (!brandMapHandle || !window.L) return;
    const map = brandMapHandle.map;
    if (scenePin && !sceneMarker?.getLatLng().equals([scenePin[1], scenePin[0]])) {
      if (sceneMarker) map.removeLayer(sceneMarker);
      sceneMarker = window.L.marker([scenePin[1], scenePin[0]], { icon: makeBrandPinIcon("scene"), zIndexOffset: 100 }).addTo(map);
    } else if (!scenePin && sceneMarker) {
      map.removeLayer(sceneMarker);
      sceneMarker = null;
    }

    if (witnessPin) {
      const position = [witnessPin[1], witnessPin[0]];
      if (witnessMarker) witnessMarker.setLatLng(position);
      else witnessMarker = window.L.marker(position, { icon: makeBrandPinIcon("witness") }).addTo(map);
    } else if (witnessMarker) {
      map.removeLayer(witnessMarker);
      witnessMarker = null;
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

  function ensureCallerMicReady() {
    if (capture.isActive()) return Promise.resolve();
    micReadyTask ??= capture.start((pcmBuf) => {
      if (voiceListening && !capture.isMuted()) voiceClient.sendPcm(pcmBuf);
    }).finally(() => { micReadyTask = null; });
    return micReadyTask;
  }

  async function startCallerLiveMic() {
    if (voiceListening || startingVoice || callerMuted || destroyed) return;
    const cv = activeCaseView;
    if (!voiceConnected || !cv?.dispatcher_joined || ["closed", "referred"].includes(cv.status)) return;
    startingVoice = true;
    try {
      playback.unlock();
      await ensureCallerMicReady();
      if (destroyed || !voiceConnected) {
        capture.stop();
        return;
      }
      if (!voiceClient.sendTurnStart()) {
        capture.stop();
        return;
      }
      voiceListening = true;
      callerMuted = false;
      voiceStatusMsg = t("voiceLiveCallHint");
      syncVoiceInlineUi();
    } catch (err) {
      if (destroyed) return;
      capture.stop();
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
    startingVoice = false;
    capture.stop();
    clearTimeout(voiceLimit);
    if (voiceListening) voiceClient.sendTurnEnd();
    voiceListening = false;
    callerMuted = false;
    stopVoiceTimer();
    if (!destroyed) syncVoiceInlineUi();
  }

  function pressVoice(event, timerEl = null) {
    event.preventDefault();
    if (voicePress || startingVoice) return;
    const press = { key: event.code, pointer: event.pointerId };
    voicePress = press;
    void startCallerLiveMic();
  }

  const releaseOptions = { signal: voiceEvents.signal };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && noteRecording) stopNote();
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
      recordButton.classList.toggle("is-recording", noteRecording);
      recordButton.lastChild.textContent = t(noteRecording ? "voiceMsgStop" : noteUrl ? "voiceRecordAgain" : "voiceMsgRecord");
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

    const locate = el("button", { type: "button", className: "btn btn-compact", onClick: () => {
      if (!navigator.geolocation) { pushToast({message: t("gpsOptional"), tone: "rust"}); return; }
      locate.disabled = true;
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        if (!locate.isConnected) return;
        locate.disabled = false;
        witnessPin = sharedPoint = [coords.longitude, coords.latitude];
        usePosition.disabled = false;
        syncIntakeMapMarkers();
        brandMapHandle?.map.setView([witnessPin[1], witnessPin[0]], 15, {animate: false});
      }, () => {
        if (!locate.isConnected) return;
        locate.disabled = false;
        pushToast({ message: t("myLocationUnavailable"), tone: "rust" });
      }, { timeout: 7000, maximumAge: 30000 });
    } }, t("myLocation"));
    usePosition = el("button", { type: "button", className: "btn btn-compact", disabled: !sharedPoint, onClick: () => {
      if (!sharedPoint) return;
      scenePin = [...sharedPoint];
      if (!manualDeskOverride) updateDeskUi(suggestDeskFromPin(scenePin));
      else syncIntakeReadouts();
      syncIntakeMapMarkers();
    } }, t("useLocationForScene"));

    const mapPanel = el(
      "div",
      { className: "map-panel" },
      el("div", { className: "map-panel-header" }, el("span", { className: "map-panel-title" }, t("incidentMapTitle")), mapCityEl),
      el("div", { className: "caller-map-wrap" }, mapBox,
        el("div", { className: "caller-map-actions" },
          locate, usePosition, locationControl())),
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

    const urdu = getState().lang === "ur";
    const leftCol = el(
      "div",
      { className: urdu ? "urdu-scene-card" : "" },
      urdu ? el("h2", { className: "section-heading" }, t("callerLocationSection")) : null,
      mapPanel,
      el("p", { className: "field-hint", style: "margin:8px 0 0;" }, t("mapHelperTap")),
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

    recordButton = el("button", {
      type: "button",
      className: "btn btn-green caller-record",
      onClick: () => {
        if (submitting || noteStarting) return;
        setMethod("voice_msg");
        void recordNote();
      },
    }, icon("mic", { size: 24 }), el("span", {}, t("voiceMsgRecord")));
    methodBtns.voice_msg = recordButton;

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
          if (submitting || requestingCall) return;
          formError = "";
          errBanner.classList.add("hidden");

          if (reportMethod === "voice_msg") {
            if (!noteUrl) return;
            submitting = true;
            voiceStatusMsg = t("submitting");
            syncVoiceInlineUi();
            try {
              if (!noteTicket) {
                const { data } = await api.createCase({ desk, pin: scenePin, witness_pin: witnessPin });
                noteTicket = { case_id: data.case_id, token: data.caller_token, intake: "voice_msg", recording_id: uuid() };
              }
              if (destroyed) return;
              await api.addVoiceNote(noteTicket.case_id, noteTicket.token, noteTicket.recording_id, waveFile(noteChunks),
                { signal: voiceEvents.signal });
              if (!destroyed) {
                setSession("caller", noteTicket);
                void uploadPhotos(noteTicket);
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

          const request = { desk, pin: scenePin, witness_pin: witnessPin, text: finalText };
          if (reportMethod === "choose" && navigator.onLine === false) {
            safeJsonSet("imdad.outbox", request, "sessionStorage");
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
            const ticket = { case_id: data.case_id, token: data.caller_token, isTracking: false };
            setSession("caller", ticket);
            void uploadPhotos(ticket);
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
      urdu ? el("h2", { className: "section-heading" }, t("callerContactSection")) : null,
      el("div", { className: "caller-photo-field" }, scenePhotoInput((files) => { pendingPhotos = files.slice(0, 4); })),
      el("div", { className: "caller-intake-actions" },
        el("button", { type: "button", className: "btn btn-amber caller-call", onClick: (event) => requestLiveCall(event.currentTarget) },
          icon("mic", {size: 20}), t("directCall")),
        recordButton,
        el("button", { type: "button", className: "btn manual-report-link", onClick: () => setMethod(reportMethod === "choose" ? null : "choose") }, t("voiceWriteInstead"))
      ),
      voiceUiMount,
      chooseSection,

      el(
        "div",
        { className: "field" },
        el("span", { className: "field-label" }, t("deskLabel")),
        deskSeg,
        el("span", { className: "field-hint" }, t("deskAutoHint"))
      ),
      submitBtn,
      el("p", { className: "emergency-quiet-line" }, `${t("emergencyPrefix")} `, el("a", { href: "tel:1122", className: "underlined-action" }, t("call1122"))),
      disclosure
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
      el("div", { className: urdu ? "caller-stack urdu-intake-layout" : "caller-stack" }, leftCol, formCol)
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
    trackerControlsKey = "";
    usePosition = null;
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
      el("div", { className: "caller-map-wrap" }, mapBox,
        el("div", { className: "caller-map-actions" },
          el("button", { type: "button", className: "btn btn-compact", onClick: () => updateTrackerMap(activeCaseView, true) }, t("fitIncident")))),
      el(
        "div",
        { className: "map-panel-legend" },
        el("span", { className: "legend-swatch-inline" }, el("span", { className: "legend-box legend-box-rust" }), t("legendScene")),
        legendCoordEl
      )
    );

    trackerSummary = el("section", { className: "tracker-summary", "aria-live": "polite" }, t("trackerLoading"));
    const nativeProgress = el("progress", {
      className: "tracker-progress-fill", max: TIMELINE_STEPS.length, value: 0, "aria-label": t("caseProgress"),
    });
    const meter = el("div", { className: "tracker-meter" }, nativeProgress);
    const steps = TIMELINE_STEPS.map((status) => el("div", { className: "tracker-step", role: "listitem" }, tStatus(status)));
    const timeline = el("div", { className: "tracker-progress hidden" }, meter,
      el("div", { className: "tracker-steps", role: "list", "aria-label": t("caseProgress") }, ...steps));
    trackerTimeline = { timeline, meter, nativeProgress, steps };
    trackerStale = el("p", { className: "notice notice-amber hidden", role: "status" }, t("trackerStale"));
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
      el("div", { className: "caller-stack" }, mapPanel, trackerSummary, timeline, trackerStale, trackerMountEl)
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
    mapMotion = createMapMotion(brandMapHandle.map);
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
    if (!sess || !sess.case_id || !sess.token || destroyed || pollingTracker) return;
    pollingTracker = true;
    try {
      const { data } = await api.getCase(sess.case_id, sess.token);
      if (destroyed || callerSession() !== sess) return;
      if (trackerStale && !trackerStale.classList.contains("hidden")) {
        trackerStale.classList.add("hidden");
        const summary = trackerSummary?.querySelector(".tracker-status");
        summary?.classList.add("motion-connection");
        summary?.addEventListener("animationend", () => summary.classList.remove("motion-connection"), { once: true });
      }
      const nextKey = JSON.stringify(data);
      const focused = trackerMountEl?.contains(document.activeElement);
      if (trackerKey === nextKey && (focused || trackerControlsKey === nextKey)) return;
      trackerKey = nextKey;
      if (data.dispatcher_joined && activeCaseView && !activeCaseView.dispatcher_joined) playCallJoin = true;
      activeCaseView = data;
      if (data.assignments?.length || ["closed", "referred"].includes(data.status)) pendingPin = null;
      if (["closed", "referred"].includes(data.status) && gps.enabled) gps.stop(false);
      if (data.dispatcher_joined && !["closed", "referred"].includes(data.status) && !sess.isTracking) {
        if (!voiceConnected && !userLeftCall) joinCallerVoice(sess);
        else if (voiceConnected && !voiceListening && !startingVoice && !callerMuted) void startCallerLiveMic();
      } else if (voiceListening) {
        stopCallerPtt();
      }
      updateTrackerSummary(data);
      const shouldRender = !focused && trackerMountEl?.querySelector("audio:not(.hidden)")?.paused !== false;
      if (shouldRender && trackerControlsKey !== nextKey) {
        trackerControlsKey = nextKey;
        renderTrackerSection();
      }
      updateTrackerMap(data);
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      trackerStale?.classList.remove("hidden");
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
    } finally {
      pollingTracker = false;
    }
  }

  function updateTrackerMap(cv, frame = false) {
    if (!brandMapHandle || !mapMotion || !cv) return;
    const markers = [];
    const routes = [];
    if (mapCityEl) mapCityEl.textContent = (cv.desk || "rawalpindi").toUpperCase();
    const pin = pendingPin || cv.pin;
    if (legendCoordEl) legendCoordEl.textContent = pin ? formatCoord(pin, 5) : "--";

    const pts = [];
    if (Array.isArray(pin)) {
      const label = t(cv.spoken_scene && !cv.pin_confirmed && !pendingPin ? "voiceSuggestedPin" : "legendScene");
      markers.push({
        id: "scene", point: pin, style: JSON.stringify([pin, cv.pin_confirmed, label]),
        create: (position) => window.L.marker(position, { icon: makeBrandPinIcon("scene"), title: label, zIndexOffset: 100 }),
      });
      pts.push([pin[1], pin[0]]);
    }
    const witness = cv.caller_gps?.point || cv.witness_pin;
    if (Array.isArray(witness)) {
      const live = Boolean(cv.caller_gps);
      markers.push({
        id: "witness", point: witness, style: String(live), live,
        create: (position, oldStyle) => window.L.marker(position, {
          icon: makeBrandPinIcon("witness", oldStyle === undefined), title: t(live ? "gpsLive" : "witnessLabel"),
        }),
      });
      pts.push([witness[1], witness[0]]);
    }
    for (const a of cv.assignments || []) {
      const live = Boolean(a.crew_gps);
      const arrived = ["arrived", "cleared"].includes(a.status);
      const point = a.crew_gps?.point || (arrived ? a.pin : a.start);
      if (Array.isArray(point)) {
        const label = t(live ? "gpsCrewLive" : arrived ? "crewArrive" : "gpsCrewStart");
        markers.push({
          id: "unit:" + a.assignment_id, point, style: [a.unit_id, label, live, arrived].join("|"), live,
          create: (position) => window.L.circleMarker(position, {
            radius: live ? 9 : 6, color: "#163632", fillColor: "#215E46", fillOpacity: 0.95,
            className: arrived ? "map-unit-arrived" : live ? "map-unit-live" : "",
          }).bindTooltip(document.createTextNode(a.unit_id + " · " + label)),
        });
        pts.push([point[1], point[0]]);
      }
      const route = assignmentRoute(a);
      if (route) routes.push({ ...route, id: a.assignment_id });
    }
    mapMotion.syncRoutes(routes);
    mapMotion.syncMarkers(markers);
    if (!pts.length || (framedTracker && !frame)) return;
    framedTracker = true;
    if (pts.length >= 2) brandMapHandle.map.fitBounds(pts, { padding: [44, 44], maxZoom: 15, animate: false });
    else brandMapHandle.map.setView(pts[0], 14, { animate: false });
  }

  function updateTrackerSummary(cv) {
    if (!trackerSummary) return;
    const humanId = formatHumanCaseId(cv.case_id, cv.desk);
    const publicStatus = tStatus(cv.status);
    const statusHeading = trackerSummary.querySelector(".tracker-status");
    if (statusHeading?.textContent !== publicStatus) {
      clearNode(trackerSummary);
      trackerSummary.append(
        el("span", { className: "tracker-case-id" }, t("caseNumber") + " ", bdiMono(humanId)),
        el("h2", { className: "tracker-status motion-status-in" }, publicStatus)
      );
    }
    if (trackerTimeline) {
      const { timeline, meter, nativeProgress, steps } = trackerTimeline;
      const index = TIMELINE_STEPS.indexOf(cv.status);
      timeline.classList.toggle("hidden", index < 0);
      meter.style.setProperty("--progress-fraction", String((index + 1) / steps.length));
      nativeProgress.value = index + 1;
      nativeProgress.setAttribute("aria-valuetext", publicStatus);
      steps.forEach((step, position) => {
        step.classList.toggle("is-done", position < index);
        step.classList.toggle("is-current", position === index);
        if (position === index) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
      });
    }
    const updatedText = t("trackerUpdated") + " " + formatTimestamp(cv.updated_at);
    const time = trackerSummary.querySelector("time");
    if (time) {
      if (time.textContent !== updatedText) time.textContent = updatedText;
    } else trackerSummary.append(el("time", {}, updatedText));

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

    updateTrackerSummary(cv);

    appendNodes(
      trackerMountEl,
      sess?.intake === "voice_msg" ? el("div", { className: "notice notice-safe voice-receipt" },
        el("strong", {}, t("voiceReceipt")), el("p", {}, t("voiceReceiptDetail"))) : null,
      cv.reconnect_requested
        ? el(
            "div",
            { className: "notice notice-amber", role: "alert" },
            el("span", {}, t("voiceReconnectAlert")),
            !sess?.isTracking && !["closed", "referred"].includes(cv.status)
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-compact btn-amber",
                    onClick: (event) => {
                      userLeftCall = false;
                      callerMuted = false;
                      if (cv.dispatcher_joined) joinCallerVoice(sess);
                      else void requestLiveCall(event.currentTarget);
                    },
                  },
                  t("voiceRejoin")
                )
              : null
          )
        : null,
      el(
        "div",
        { style: "display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:0.8125rem;color:var(--ink-2);" },
        el("span", {}, `Desk: ${cv.desk} | Pin: `, bdiMono(formatCoord(cv.pin, 5))),
        el("span", {}, "Updated: ", bdiMono(formatTimestamp(cv.updated_at)))
      )
    );
    if (!sess?.isTracking && !cv.assignments?.length && !["closed", "referred"].includes(cv.status)) {
      if (cv.spoken_scene && !cv.pin_confirmed) {
        const suggestion = cv.location_suggestion;
        const note = t(cv.pin ? "voiceSuggestedPin" : "locationApproximate");
        const location = [cv.spoken_scene, suggestion?.qualifier].filter(Boolean).join(" · ");
        trackerMountEl.append(el("p", { className: "field-hint" }, location + " · " + note));
      } else if (!cv.pin_confirmed && cv.location_suggestion?.precision === "ambiguous") {
        trackerMountEl.append(el("p", { className: "field-hint" }, t("locationMultiple")));
      }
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

    if (!sess?.isTracking && cv.readback) {
      const { id, script, state } = cv.readback;
      const notice = el("p", { role: "status", className: "field-hint" }, t("readbackState" + state) || state);
      const player = el("audio", { controls: true, className: "hidden", onPlaying: () => {
        void api.caseAction(sess.case_id, sess.token, {action: "readback_played", readback_id: id}).catch(() => {});
      } });
      const play = el("button", { className: "btn btn-compact", type: "button", onClick: async () => {
        play.disabled = true;
        try {
          if (!player.src) {
            const { data } = await api.readbackAudio(sess.case_id, id, sess.token);
            player.src = "data:audio/wav;base64," + data.audio;
          }
          player.classList.remove("hidden");
          await player.play().catch(() => {});
        } catch {
          notice.textContent = t("readbackFallback");
        } finally {
          play.disabled = false;
        }
      } }, t("readbackPlay"));
      const reply = (choice, label) => el("button", { className: "btn btn-compact", type: "button", onClick: async (event) => {
        event.currentTarget.blur();
        try {
          await api.caseAction(sess.case_id, sess.token, {action: "readback_reply", readback_id: id, reply: choice});
          await pollTracker();
        } catch (error) { notice.textContent = error.message; }
      } }, t(label));
      trackerMountEl.append(el("section", {className: "notice notice-amber"}, el("strong", {}, t("readbackTitle")),
        el("p", { dir: "auto", className: "urdu-copy" }, script), notice,
        el("div", { className: "crew-actions" }, play, ["sent", "played"].includes(state) ? reply("confirmed", "readbackConfirm") : null,
          ["sent", "played"].includes(state) ? reply("needs_change", "readbackChange") : null), player));
      if (state === "sent" && readbackAttempt !== id) {
        readbackAttempt = id;
        play.click(); // Native controls stay available if autoplay is blocked.
      }
    }

    if (!sess?.isTracking) {
      const photos = (cv.media || []).filter((item) => item.kind === "photo");
      const recordings = (cv.media || []).filter((item) => item.kind === "voice");
      const open = !["closed", "referred"].includes(cv.status);
      if (open || photos.length || recordings.length) trackerMountEl.append(el("section", {className: "field"},
        ...recordings.map((item, index) => mediaControl(sess.case_id, sess.token, item, t("playRecording") + (recordings.length > 1 ? " " + (index + 1) : ""))),
        ...photos.map((item, index) => mediaControl(sess.case_id, sess.token, item, t("viewScenePhoto") + " " + (index + 1))),
        open && photos.length < 4 ? scenePhotoInput((files) => {
          pendingPhotos = files.slice(0, 4 - photos.length);
          void uploadPhotos(sess);
        }) : null,
        open && pendingPhotos.length ? el("button", {type: "button", className: "btn btn-compact", onClick: () => uploadPhotos(sess)}, t("retryScenePhotos")) : null));
      if (open) {
        const field = el("textarea", { className: "textarea urdu-copy", dir: "auto", rows: 3, maxlength: 1500,
          required: true, value: followupText, "aria-label": t("followupLabel"),
          onInput: (event) => { followupText = event.target.value; followupAction = null; } });
        const send = el("button", {type: "submit", className: "btn btn-compact btn-amber"}, t("sendFollowup"));
        trackerMountEl.append(el("form", {className: "field", onSubmit: async (event) => {
          event.preventDefault();
          if (followupBusy || !field.value.trim()) return;
          const actionId = followupAction ??= uuid();
          const text = field.value.trim();
          followupBusy = true;
          send.disabled = true;
          field.readOnly = true;
          try {
            await api.caseAction(sess.case_id, sess.token, {action: "caller_followup", action_id: actionId, text});
            followupText = "";
            followupAction = null;
            send.blur();
            renderTrackerSection();
            pushToast({message: t("followupSent")});
            void pollTracker();
          } catch (error) { pushToast({message: error.detail || error.message, tone: "rust"}); }
          finally { followupBusy = false; send.disabled = false; field.readOnly = false; }
        } }, el("label", {className: "field"}, el("span", {}, t("followupLabel")), field), send));
      }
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
    if (!sess?.isTracking && !["closed", "referred"].includes(cv.status)) {
      trackerMountEl.appendChild(locationControl());
      const joinClass = playCallJoin && cv.dispatcher_joined ? " motion-status-in" : "";
      playCallJoin = false;
      const callStatus = !cv.dispatcher_joined
        ? cv.call_waiting
          ? el("span", { className: "field-hint", role: "status" }, t("dispatcherCallWaiting"))
          : el("div", { className: "field" }, el("span", {className: "field-hint"}, t("dispatcherUnavailable")), el("button", { type: "button", className: "btn btn-compact", onClick: (event) => { userLeftCall = false; void requestLiveCall(event.currentTarget); } }, t("directCall")))
        : !voiceConnected
          ? el("button", { type: "button", className: "btn btn-compact", onClick: () => { userLeftCall = false; callerMuted = false; joinCallerVoice(sess); } }, t("voiceJoin"))
          : el("button", { type: "button", className: "underlined-action", onClick: () => { userLeftCall = true; stopCallerPtt(); voiceClient.disconnect(); } }, t("voiceLeave"));
      const muteBtn = el(
        "button",
        {
          type: "button",
          className: callerMuted ? "btn btn-amber" : "btn btn-green",
          "aria-pressed": String(callerMuted),
          disabled: !voiceConnected || !cv.dispatcher_joined,
          onClick: () => {
            if (!voiceConnected || !cv.dispatcher_joined) return;
            callerMuted = !callerMuted;
            if (callerMuted) {
              capture.setMuted(true);
              if (voiceListening) voiceClient.sendTurnEnd();
              voiceListening = false;
            } else {
              capture.setMuted(false);
              if (capture.isActive()) {
                voiceListening = voiceClient.sendTurnStart();
              } else {
                void startCallerLiveMic();
              }
            }
            syncVoiceInlineUi();
          },
        },
        t(callerMuted ? "voiceUnmute" : "voiceMute")
      );
      trackerMountEl.appendChild(
        el(
          "div",
          { className: "voice-inline-box" + joinClass },
          el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
            el("strong", { style: "font-size:0.875rem;" }, t("voiceCallerTitle")),
            callStatus
          ),
          cv.dispatcher_joined ? el("p", { className: "field-hint", role: "status", style: "margin:0;" }, voiceStatusMsg || t("voiceLiveCallHint")) : null,
          cv.dispatcher_joined ? muteBtn : null,
          callAttachment?.failed ? el("button", {
            type: "button", className: "underlined-action", onClick: () => attachCallRecording(sess),
          }, t("retryCallRecording")) : null,
          cv.call_waiting && !cv.dispatcher_joined ? el("button", { type: "button", className: "underlined-action", onClick: cancelLiveCall }, t("cancelCallRequest")) : null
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

  async function requestLiveCall(button) {
    if (requestingCall || submitting || noteStarting) return;
    if (noteRecording) stopNote();
    const preview = noteUrl && noteChunks?.length ? waveFile(noteChunks) : null;
    const recordingId = noteTicket?.recording_id || uuid();
    playback.unlock();
    requestingCall = true;
    const label = button?.lastChild;
    if (button) {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      if (label) label.textContent = t("requestingCall");
    }
    try {
      const existing = callerSession();
      let session = existing || noteTicket;
      if (!session) {
        const { data } = await api.createCase({
          desk, pin: scenePin, witness_pin: witnessPin, text: detailsText.trim() || null, request_call: true,
        });
        session = { case_id: data.case_id, token: data.caller_token, isTracking: false };
      } else {
        await api.caseAction(session.case_id, session.token, { action: "request_call" });
      }
      if (destroyed) return;
      if (!existing) {
        setSession("caller", session);
        clearNote();
        renderTrackerShell();
      }
      joinCallerVoice(session);
      if (!callerMuted) {
        void ensureCallerMicReady().catch(() => {});
      }
      if (preview) {
        callAttachment = { id: recordingId, clip: preview };
        void attachCallRecording(session);
      }
      void uploadPhotos(session);
      void pollTracker();
    } catch (error) { if (!destroyed) pushToast({ message: error.detail || error.message, tone: "rust" }); }
    finally {
      requestingCall = false;
      if (button) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        if (label) label.textContent = t("directCall");
      }
    }
  }

  async function attachCallRecording(session) {
    const attachment = callAttachment;
    if (!attachment || attachment.sending) return;
    attachment.sending = true;
    try {
      await api.addVoiceNote(session.case_id, session.token, attachment.id, attachment.clip, { signal: voiceEvents.signal });
      if (callAttachment === attachment) callAttachment = null;
    } catch (error) {
      if (!destroyed && callAttachment === attachment) {
        attachment.failed = true;
        pushToast({ message: error.detail || error.message, tone: "rust" });
      }
    } finally {
      attachment.sending = false;
      if (!destroyed && callerSession() === session) void pollTracker();
    }
  }

  async function cancelLiveCall() {
    const session = callerSession();
    if (!session || requestingCall) return;
    try {
      await api.caseAction(session.case_id, session.token, { action: "cancel_call" });
      voiceClient.disconnect();
      voiceConnected = false;
      await pollTracker();
    } catch (error) { pushToast({ message: error.detail || error.message, tone: "rust" }); }
  }

  async function uploadPhotos(sess) {
    if (sendingPhotos || !pendingPhotos.length) return;
    sendingPhotos = true;
    try {
      while (pendingPhotos.length && !destroyed && callerSession() === sess) {
        const file = pendingPhotos[0];
        if (file.size > 4 * 1024 * 1024) throw new Error(t("photoLimit"));
        await api.addPhoto(sess.case_id, sess.token, await fileBase64(file));
        if (pendingPhotos[0] === file) pendingPhotos.shift();
      }
      if (!destroyed && callerSession() === sess) await pollTracker();
    } catch (error) {
      if (!destroyed) pushToast({message: error.detail || error.message, tone: "rust"});
    } finally { sendingPhotos = false; }
  }

  function joinCallerVoice(sess) {
    userLeftCall = false;
    playback.unlock();
    voiceClient.connect({ caseId: sess.case_id, token: sess.token });
  }

  function resetReport() {
    callAttachment = null;
    pendingPhotos = [];
    followupText = "";
    followupAction = null;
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
