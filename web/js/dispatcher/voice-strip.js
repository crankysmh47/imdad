/**
 * Passive Caller Audio & Voice Message Monitor for the Nida-Grid dispatcher workstation.
 * Displays an acoustic hairline waveform and caller voice transcript whenever the dispatcher
 * reads a voice message or monitors an active live caller turn over /api/v1/voice.
 * The dispatcher can explicitly join and use push-to-talk.
 */

import { el, clearNode, formatElapsed } from "../core/utils.js";
import { api } from "../core/api.js";
import { icon } from "../core/icons.js";
import { t } from "../core/i18n.js";
import { createAudioCapture } from "../audio/audio-capture.js";
import { createAudioPlayback } from "../audio/audio-playback.js";
import { createVoiceClient } from "../audio/voice-client.js";
import { createWaveformRenderer } from "./waveform.js";
import { matchLocations } from "./gazetteer.js";

const MESSAGE_ANIM_DURATION_MS = 3400;

export function createVoiceStrip({
  getReducedMotion = () => false,
  getMode = () => "fixture",
  getGazetteer = () => [],
  onLocationHover = () => {},
  onLocationSelect = () => {},
  onFinalTurn = () => {},
  onSimulateCallerTurn = null,
  onStateChange = () => {},
} = {}) {
  let state = "idle"; // idle | playing | call | processing | error
  let errorCode = null;
  let errorText = "";
  let provisionalText = "";
  let finalText = "";
  let hasDemoCaller = false;
  let latestRecordingId = null;
  let activeCaseId = null;
  let activeToken = null;
  let destroyed = false;

  let callStartedAt = null;
  let callTimerInterval = null;
  let playTimerInterval = null;
  let playEndTimeout = null;
  let playStartedMs = 0;

  const playback = createAudioPlayback({
    onStateChange: (isSpeaking) => {
      if (destroyed) return;
      if (isSpeaking) {
        cancelMessageTimer();
        setStripState("call");
      } else if (state === "call") {
        setStripState(provisionalText ? "processing" : "idle");
      }
    },
  });

  const capture = createAudioCapture();
  let joined = false;
  let callWaiting = false;
  let talking = false;
  let press = null;

  function stopTalking() {
    press = null;
    capture.stop();
    if (talking) wsClient.sendTurnEnd();
    talking = false;
  }

  async function startTalking() {
    if (press || !joined || !wsClient.isReady()) return;
    const attempt = {};
    press = attempt;
    try {
      await capture.start((pcm) => { if (talking) wsClient.sendPcm(pcm); });
      if (press !== attempt) return;
      talking = wsClient.sendTurnStart();
      if (!talking) stopTalking();
    } catch (error) {
      if (press !== attempt) return;
      stopTalking();
      setError("mic", error.message || t("voiceErrDenied"));
    }
  }

  const wsClient = createVoiceClient({
    onReady: () => {
      if (destroyed) return;
      if (joined) wsClient.sendConversation(true);
      syncConversation();
      if (state === "error" && errorCode === "socket") {
        setStripState("idle");
      }
    },
    onPartial: (text) => {
      if (destroyed) return;
      provisionalText = text || "";
      cancelMessageTimer();
      if (state !== "call") {
        setStripState("processing");
      }
      renderTranscript();
    },
    onFinal: (turn) => {
      if (destroyed) return;
      provisionalText = "";
      finalText = turn?.text || "";
      if (finalText) {
        playMessageAnimation({ animateWords: true });
      } else {
        setStripState("idle");
        renderTranscript(false);
      }
      onFinalTurn(turn);
    },
    onAudio: (pcmBuffer) => {
      if (destroyed) return;
      if (!talking) playback.enqueuePcm(pcmBuffer);
    },
    onError: (detail) => {
      if (destroyed) return;
      setError("socket", detail || t("voiceErrSocket"));
    },
    onStatus: (wsStatus) => {
      if (destroyed) return;
      syncConversation();
      if (wsStatus === "reconnecting" || wsStatus === "error") {
        stopTalking();
        if (activeCaseId) {
          setError("socket", t("voiceErrSocket"));
        }
      } else if (wsStatus === "ready" && errorCode === "socket") {
        setStripState("idle");
      }
    },
  });

  const joinButton = el("button", { type: "button", className: "btn btn-compact", onClick: () => {
    playback.unlock();
    if (!wsClient.sendConversation(!joined)) { wsClient.retry(); return; }
    joined = !joined;
    if (!joined) stopTalking();
    syncConversation();
  } }, t("joinConversation"));
  const talkButton = el("button", { type: "button", className: "btn btn-green btn-compact", style: "touch-action:none",
    onPointerdown: (evt) => { if (evt.button === 0) { evt.currentTarget.setPointerCapture(evt.pointerId); void startTalking(); } },
    onPointerup: stopTalking, onPointercancel: stopTalking, onLostpointercapture: stopTalking, onBlur: stopTalking,
    onKeydown: (evt) => { if (["Enter", " "].includes(evt.key)) { evt.preventDefault(); if (!evt.repeat) void startTalking(); } },
    onKeyup: (evt) => { if (["Enter", " "].includes(evt.key)) stopTalking(); },
  }, t("voiceHold"));
  const conversationControls = el("div", { className: "crew-actions voice-conversation" }, joinButton, talkButton);
  function syncConversation() {
    conversationControls.classList.toggle("hidden", !activeCaseId);
    root.dataset.joined = String(joined);
    joinButton.dataset.waiting = String(callWaiting && !joined && wsClient.isReady());
    talkButton.classList.toggle("hidden", !joined);
    talkButton.disabled = !wsClient.isReady();
    joinButton.textContent = wsClient.isReady() ? t(joined ? "voiceLeave" : callWaiting ? "answerCall" : "joinConversation") : t("voiceRetry");
  }

  // DOM construction
  const liveAnnouncer = el("div", { className: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  const signalDot = el("span", { className: "voice-signal-dot", "aria-hidden": "true" });
  const stateLabelEl = el("div", { className: "voice-state-label" }, t("voiceStandbyTitle"));
  const subMetaEl = el("div", { className: "voice-sub-meta mono" }, t("voiceStandbySub"));
  const statusCol = el(
    "div",
    { className: "voice-status-col" },
    el("div", { className: "voice-status-head" }, signalDot, stateLabelEl),
    subMetaEl
  );

  const waveCanvas = el("canvas", { className: "voice-wave-canvas", "aria-hidden": "true" });
  const waveBox = el("div", { className: "voice-wave-box" }, waveCanvas);

  const transcriptBox = el("div", { className: "voice-transcript-box", "aria-live": "polite" });

  const replayBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn hidden",
      onClick: async () => {
        const caseId = activeCaseId;
        const recordingId = latestRecordingId;
        if (!recordingId) {
          if (state === "playing") stopMessageAnimation();
          else if (finalText) playMessageAnimation({ animateWords: true });
          return;
        }
        replayBtn.disabled = true;
        try {
          const { data } = await api.caseMedia(caseId, activeToken, "voice", recordingId);
          if (destroyed || caseId !== activeCaseId) return;
          recordingPlayer.src = "data:" + data.mime + ";base64," + data.content;
          recordingPlayer.classList.remove("hidden");
          await recordingPlayer.play().catch(() => {});
        } catch (err) { setError("recording", err.detail || err.message); }
        finally { replayBtn.disabled = false; }
      },
    },
    t("voiceReplay")
  );

  const simBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn voice-badge-btn-amber hidden",
      title: "Training demo: trigger simulated caller speech turn over /api/v1/voice",
      onClick: () => {
        if (typeof onSimulateCallerTurn === "function") {
          onSimulateCallerTurn();
        }
      },
    },
    t("voiceSimulateCaller")
  );

  const retryBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn voice-badge-btn-amber hidden",
      onClick: () => {
        errorCode = null;
        errorText = "";
        setStripState("idle");
        wsClient.retry();
      },
    },
    t("voiceRetry")
  );

  const recordingPlayer = el("audio", { controls: true, className: "case-attachment hidden", "aria-label": t("playRecording") });
  const controlsWrap = el("div", { className: "voice-controls hidden" }, replayBtn, simBtn, retryBtn, recordingPlayer);

  const root = el(
    "section",
    {
      className: "voice-strip hidden",
      "aria-label": "Caller audio monitor",
      tabindex: "-1",
      dataset: { state: "idle" },
    },
    liveAnnouncer,
    statusCol,
    waveBox,
    transcriptBox,
    controlsWrap,
    conversationControls
  );

  const waveform = createWaveformRenderer(waveCanvas, { getReducedMotion });

  function syncControlsVisibility() {
    const showReplay = Boolean(latestRecordingId || finalText);
    const showSim = getMode() === "fixture" && Boolean(activeCaseId) && hasDemoCaller && typeof onSimulateCallerTurn === "function";
    const showRetry = state === "error";

    replayBtn.classList.toggle("hidden", !showReplay);
    replayBtn.textContent = t(latestRecordingId ? "playRecording" : state === "playing" ? "voicePause" : "voiceReplay");
    simBtn.classList.toggle("hidden", !showSim);
    retryBtn.classList.toggle("hidden", !showRetry);

    controlsWrap.classList.toggle("hidden", !(showReplay || showSim || showRetry));
  }

  function updateStatusText() {
    if (state === "error") {
      stateLabelEl.textContent = t("voiceError");
      subMetaEl.textContent = errorCode === "socket" ? t("voiceSocketSub") : t("voiceStandbySub");
      liveAnnouncer.textContent = `${t("voiceError")}: ${errorText}`;
    } else if (state === "call") {
      stateLabelEl.textContent = t("voiceCallLive");
      subMetaEl.textContent = `Live · ${formatElapsed(callStartedAt || new Date().toISOString())}`;
      liveAnnouncer.textContent = t("voiceCallLive");
    } else if (state === "processing") {
      stateLabelEl.textContent = t("voiceProcessing");
      subMetaEl.textContent = t("voiceLiveUrduSub");
      liveAnnouncer.textContent = t("voiceProcessing");
    } else if (state === "playing") {
      stateLabelEl.textContent = t("voiceMsgTitle");
      const elapsedSec = Math.min(4, Math.floor((Date.now() - playStartedMs) / 1000));
      subMetaEl.textContent = `00:0${elapsedSec} / 00:04`;
      liveAnnouncer.textContent = t("voiceMsgTitle");
    } else if (activeCaseId && finalText) {
      stateLabelEl.textContent = t("voiceMsgTitle");
      subMetaEl.textContent = t("voiceMsgReadySub");
    } else if (activeCaseId) {
      stateLabelEl.textContent = t("voiceStandbyTitle");
      subMetaEl.textContent = t("voiceReadySub");
    } else {
      stateLabelEl.textContent = t("voiceStandbyTitle");
      subMetaEl.textContent = t("voiceStandbySub");
    }
    syncControlsVisibility();
  }

  function cancelCallTimer() {
    if (callTimerInterval) {
      clearInterval(callTimerInterval);
      callTimerInterval = null;
    }
  }

  function cancelMessageTimer() {
    if (playTimerInterval) {
      clearInterval(playTimerInterval);
      playTimerInterval = null;
    }
    if (playEndTimeout) {
      clearTimeout(playEndTimeout);
      playEndTimeout = null;
    }
  }

  function setStripState(nextState) {
    state = nextState || "idle";
    root.dataset.state = state;

    if (state !== "call") cancelCallTimer();
    if (state !== "playing") cancelMessageTimer();

    if (state === "call") {
      callStartedAt = new Date().toISOString();
      cancelCallTimer();
      callTimerInterval = setInterval(() => {
        if (!destroyed && state === "call") {
          subMetaEl.textContent = `Live · ${formatElapsed(callStartedAt)}`;
        }
      }, 500);
      waveform.setState("call", playback.getAnalyser());
    } else if (state === "playing") {
      waveform.setState("playing", null);
    } else if (state === "processing") {
      waveform.setState("processing", null);
    } else if (state === "error") {
      waveform.setState("error", null);
    } else {
      waveform.setState("idle", null);
    }

    updateStatusText();
    onStateChange(state);
  }

  function playMessageAnimation({ animateWords = true } = {}) {
    if (destroyed || !finalText) return;
    cancelMessageTimer();
    playStartedMs = Date.now();
    setStripState("playing");
    renderTranscript(animateWords);

    playTimerInterval = setInterval(() => {
      if (!destroyed && state === "playing") {
        const elapsedSec = Math.min(4, Math.floor((Date.now() - playStartedMs) / 1000));
        subMetaEl.textContent = `00:0${elapsedSec} / 00:04`;
      }
    }, 350);

    playEndTimeout = setTimeout(() => {
      if (!destroyed && state === "playing") {
        setStripState("idle");
      }
    }, MESSAGE_ANIM_DURATION_MS);
  }

  function stopMessageAnimation() {
    cancelMessageTimer();
    if (state === "playing") {
      setStripState("idle");
    }
  }

  function setError(code, message) {
    errorCode = code;
    errorText = message;
    setStripState("error");
    renderTranscript(false);
  }

  function renderTranscript(animateWords = false) {
    clearNode(transcriptBox);
    if (state === "error" && errorText) {
      transcriptBox.appendChild(
        el("div", { className: "voice-error-bar" }, icon("alert", { size: 14 }), el("span", {}, errorText))
      );
      return;
    }

    if (!provisionalText && !finalText) {
      transcriptBox.appendChild(el("div", { className: "voice-transcript-placeholder" }, t("voiceTranscriptPlaceholder")));
      return;
    }

    const combinedSample = `${finalText} ${provisionalText}`;
    const isUrdu = /[\u0600-\u06FF]/.test(combinedSample);
    const line = el("div", {
      className: isUrdu ? "voice-transcript-urdu" : "voice-transcript-ltr",
      dir: isUrdu ? "rtl" : "ltr",
      lang: isUrdu ? "ur" : "en",
    });

    if (finalText) {
      const { spans } = matchLocations(finalText, getGazetteer());
      let cursor = 0;
      const appendSegment = (str, isLocation, entry, wordOffset) => {
        if (!str) return wordOffset;
        if (isLocation && entry) {
          const btn = el(
            "button",
            {
              type: "button",
              className: animateWords && !getReducedMotion() ? "loc-underline voice-word-reveal" : "loc-underline",
              dataset: { locationId: entry.id },
              onMouseenter: () => onLocationHover(entry),
              onFocus: () => onLocationHover(entry),
              onMouseleave: () => onLocationHover(null),
              onBlur: () => onLocationHover(null),
              onClick: () => onLocationSelect(entry),
            },
            str
          );
          if (animateWords && !getReducedMotion()) btn.style.animationDelay = `${Math.min(280, wordOffset * 28)}ms`;
          line.appendChild(btn);
          return wordOffset + 1;
        }
        if (animateWords && !getReducedMotion()) {
          const words = str.split(/(\s+)/);
          for (const w of words) {
            if (!w) continue;
            if (/^\s+$/.test(w)) {
              line.appendChild(document.createTextNode(w));
            } else {
              const span = el("span", { className: "voice-word-reveal" }, w);
              span.style.animationDelay = `${Math.min(320, wordOffset * 24)}ms`;
              line.appendChild(span);
              wordOffset += 1;
            }
          }
          return wordOffset;
        }
        line.appendChild(document.createTextNode(str));
        return wordOffset;
      };

      let wordIdx = 0;
      for (const sp of spans) {
        if (sp.start > cursor) {
          wordIdx = appendSegment(finalText.slice(cursor, sp.start), false, null, wordIdx);
        }
        wordIdx = appendSegment(finalText.slice(sp.start, sp.end), true, sp.entry, wordIdx);
        cursor = sp.end;
      }
      if (cursor < finalText.length) {
        appendSegment(finalText.slice(cursor), false, null, wordIdx);
      }
    }

    if (provisionalText) {
      const provSpan = el("span", { className: "voice-provisional" }, finalText ? ` ${provisionalText}` : provisionalText);
      const caret = el("span", { className: "voice-caret", "aria-hidden": "true" });
      line.append(provSpan, caret);
    }

    transcriptBox.appendChild(line);
  }

  const onVisibility = () => {
    if (document.hidden) stopTalking();
    if (document.hidden && state === "playing") {
      stopMessageAnimation();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  syncConversation();
  updateStatusText();
  renderTranscript(false);

  return {
    element: root,

    bindCase({ caseId, token, latestCallerTurnText = "", latestRecordingId: recordingId = null, waiting = false, hasDemoCallerToken = false }) {
      const changed = caseId !== activeCaseId || token !== activeToken;
      activeCaseId = caseId || null;
      root.classList.toggle("hidden", !activeCaseId);
      activeToken = token || null;
      hasDemoCaller = Boolean(hasDemoCallerToken);
      latestRecordingId = recordingId;
      callWaiting = waiting;
      syncConversation();
      syncControlsVisibility();

      if (changed) {
        recordingPlayer.pause();
        recordingPlayer.removeAttribute("src");
        recordingPlayer.classList.add("hidden");
        stopTalking();
        joined = false;
        syncConversation();
        playback.stopPlayback();
        cancelCallTimer();
        cancelMessageTimer();
        provisionalText = "";
        finalText = latestCallerTurnText || "";
        errorCode = null;
        errorText = "";
        if (activeCaseId && activeToken) {
          wsClient.connect({ caseId: activeCaseId, token: activeToken });
        } else {
          wsClient.disconnect();
        }
        if (finalText) {
          playMessageAnimation({ animateWords: true });
        } else {
          setStripState("idle");
          renderTranscript(false);
        }
      } else if (latestCallerTurnText && latestCallerTurnText !== finalText && !provisionalText) {
        finalText = latestCallerTurnText;
        playMessageAnimation({ animateWords: true });
      } else {
        updateStatusText();
      }
    },

    setExternalTranscript({ provisional = "", final = "", animate = false }) {
      provisionalText = provisional;
      if (final) finalText = final;
      renderTranscript(animate);
      updateStatusText();
    },

    highlightQuote(quoteText) {
      const buttons = transcriptBox.querySelectorAll(".loc-underline");
      buttons.forEach((b) => {
        const match = Boolean(quoteText && (quoteText.includes(b.textContent) || b.textContent.includes(quoteText)));
        b.classList.toggle("is-active", match);
      });
    },

    refreshPrefs() {
      waveform.refresh();
      replayBtn.textContent = t(latestRecordingId ? "playRecording" : state === "playing" ? "voicePause" : "voiceReplay");
      retryBtn.textContent = t("voiceRetry");
      simBtn.textContent = t("voiceSimulateCaller");
      updateStatusText();
      renderTranscript(false);
    },

    replayMessage() {
      if (finalText) {
        playMessageAnimation({ animateWords: true });
      }
      root.focus();
    },

    destroy() {
      recordingPlayer.pause();
      stopTalking();
      destroyed = true;
      cancelCallTimer();
      cancelMessageTimer();
      playback.destroy();
      wsClient.disconnect();
      waveform.destroy();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
