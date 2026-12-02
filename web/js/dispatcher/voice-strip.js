/**
 * Passive Caller Audio & Voice Message Monitor for the Imdad dispatcher workstation.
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
  let recordingRequest = null;
  let recordingUrl = null;
  let activeCaseId = null;
  let activeToken = null;
  let destroyed = false;

  let callStartedAt = null;
  let callTimerInterval = null;

  const playback = createAudioPlayback({
    onStateChange: (isSpeaking) => {
      if (destroyed) return;
      if (isSpeaking) {
        setStripState("call");
      } else if (state === "call") {
        setStripState(provisionalText ? "processing" : "idle");
      }
    },
  });

  const capture = createAudioCapture();
  let joined = false;
  let wantsConversation = false;
  let socketBound = false;
  let socketStatus = "closed";
  let callWaiting = false;
  let talking = false;
  let micMuted = false;
  let startingMic = false;
  let press = null;

  function stopTalking() {
    press = null;
    startingMic = false;
    capture.stop();
    if (talking) wsClient.sendTurnEnd();
    talking = false;
    micMuted = false;
    syncConversation();
  }

  async function startLiveMic() {
    if (talking || startingMic || !joined || !wsClient.isReady() || micMuted) return;
    startingMic = true;
    const attempt = {};
    press = attempt;
    try {
      await capture.start((pcm) => { if (talking && !capture.isMuted()) wsClient.sendPcm(pcm); });
      if (press !== attempt || !joined || destroyed) {
        capture.stop();
        return;
      }
      talking = wsClient.sendTurnStart();
      if (!talking) capture.stop();
    } catch (error) {
      if (press !== attempt || destroyed) return;
      capture.stop();
      setError("mic", error.message || t("voiceErrDenied"));
    } finally {
      startingMic = false;
      if (!destroyed) syncConversation();
    }
  }

  function clearSocketError() {
    if (errorCode === "socket") {
      errorCode = null;
      errorText = "";
      if (state === "error") setStripState("idle");
      renderTranscript(false);
    }
  }

  const wsClient = createVoiceClient({
    onReady: () => {
      if (destroyed) return;
      clearSocketError();
      if (wantsConversation) wsClient.sendConversation(true);
      syncConversation();
    },
    onConversation: (connected) => {
      joined = connected;
      wantsConversation = connected;
      if (!connected) {
        stopTalking();
        if (!hasDemoCaller) {
          wsClient.disconnect();
          socketBound = false;
          socketStatus = "closed";
        }
      } else {
        clearSocketError();
        void startLiveMic();
      }
      syncConversation();
    },
    onPartial: (text) => {
      if (destroyed) return;
      provisionalText = text || "";
      if (state !== "call") {
        setStripState("processing");
      }
      renderTranscript();
    },
    onFinal: (turn) => {
      if (destroyed) return;
      provisionalText = "";
      finalText = turn?.text || "";
      if (!playback.isSpeaking() && recordingPlayer.paused) setStripState("idle");
      renderTranscript(Boolean(finalText));
      onFinalTurn(turn);
    },
    onCaseUpdated: () => {
      if (destroyed) return;
      onFinalTurn(null);
    },
    onAudio: (pcmBuffer) => {
      if (destroyed) return;
      if (joined) playback.enqueuePcm(pcmBuffer);
    },
    onError: (detail) => {
      if (destroyed) return;
      setError("socket", detail || t("voiceErrSocket"));
      syncConversation();
    },
    onStatus: (wsStatus) => {
      if (destroyed) return;
      socketStatus = wsStatus;
      if (wsStatus === "reconnecting" || wsStatus === "error") {
        press = null;
        startingMic = false;
        capture.stop();
        if (talking) wsClient.sendTurnEnd();
        talking = false;
        joined = false;
        if (activeCaseId && errorCode !== "socket") {
          setError("socket", t("voiceErrSocket"));
        }
      } else if (wsStatus === "ready") {
        clearSocketError();
      }
      syncConversation();
    },
  });

  function connectCaseVoice() {
    if (!activeCaseId || !activeToken) return;
    socketBound = true;
    wsClient.connect({ caseId: activeCaseId, token: activeToken });
  }

  function ensureJoined() {
    if (!activeCaseId || !activeToken) return;
    playback.unlock();
    clearSocketError();
    wantsConversation = true;
    if (!socketBound) connectCaseVoice();
    else if (!joined && !wsClient.sendConversation(true)) wsClient.retry();
    syncConversation();
  }

  const joinButton = el("button", { type: "button", className: "btn btn-compact", onClick: () => {
    playback.unlock();
    if (joined) {
      wantsConversation = false;
      stopTalking();
      if (!wsClient.sendConversation(false)) {
        wsClient.disconnect();
        socketBound = false;
        socketStatus = "closed";
      }
      syncConversation();
      return;
    }
    clearSocketError();
    wantsConversation = true;
    if (!socketBound) connectCaseVoice();
    else if (!wsClient.sendConversation(true)) wsClient.retry();
    syncConversation();
  } }, t("joinConversation"));
  const muteButton = el("button", {
    type: "button",
    className: "btn btn-green btn-compact hidden",
    "aria-pressed": "false",
    onClick: () => {
      if (!joined) return;
      micMuted = !micMuted;
      if (micMuted) {
        capture.setMuted(true);
        if (talking) wsClient.sendTurnEnd();
        talking = false;
      } else {
        capture.setMuted(false);
        if (capture.isActive()) {
          talking = wsClient.sendTurnStart();
        } else {
          void startLiveMic();
        }
      }
      syncConversation();
    },
  }, t("voiceMute"));
  const conversationControls = el("div", { className: "crew-actions voice-conversation" }, joinButton, muteButton);
  function syncConversation() {
    conversationControls.classList.toggle("hidden", !activeCaseId);
    root.dataset.joined = String(joined);
    joinButton.dataset.waiting = String(callWaiting && !joined && wsClient.isReady());
    muteButton.disabled = !joined || !wsClient.isReady() || !wantsConversation;
    muteButton.className = (micMuted ? "btn btn-amber btn-compact" : "btn btn-green btn-compact") + (joined ? "" : " hidden");
    muteButton.setAttribute("aria-pressed", String(micMuted));
    muteButton.textContent = t(micMuted ? "voiceUnmute" : "voiceMute");
    const answering = wantsConversation && !joined && (wsClient.isReady() || socketStatus === "connecting");
    joinButton.disabled = answering;
    joinButton.textContent = t(joined ? "voiceLeave" : answering ? "voiceConnecting" : wantsConversation ? "voiceRetry" :
      callWaiting ? "answerCall" : "joinConversation");
    syncControlsVisibility?.();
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
        if (!recordingId) return;
        if (recordingUrl) {
          recordingPlayer.classList.remove("hidden");
          recordingPlayer.currentTime = 0;
          try { await recordingPlayer.play(); }
          catch (error) { setError("recording", error.message); }
          return;
        }
        const request = new AbortController();
        recordingRequest = request;
        replayBtn.disabled = true;
        try {
          const { data } = await api.caseMedia(caseId, activeToken, "voice", recordingId, {
            binary: true, signal: request.signal, retries: 0,
          });
          if (destroyed || request.signal.aborted) return;
          if (data instanceof Blob) recordingUrl = URL.createObjectURL(data);
          else recordingUrl = "data:" + data.mime + ";base64," + data.content;
          recordingPlayer.src = recordingUrl;
          recordingPlayer.classList.remove("hidden");
          await recordingPlayer.play();
          if (errorCode === "recording") setStripState("idle");
        } catch (err) {
          if (!destroyed && !request.signal.aborted) setError("recording", err.detail || err.message);
        } finally {
          if (recordingRequest === request) {
            recordingRequest = null;
            replayBtn.disabled = false;
          }
        }
      },
    },
    t("playRecording")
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
        renderTranscript(false);
        if (!socketBound) connectCaseVoice();
        else wsClient.retry();
        syncConversation();
      },
    },
    t("voiceRetry")
  );

  const endRecordingPlayback = () => {
    if (state === "playing") setStripState("idle");
  };
  const recordingPlayer = el("audio", {
    controls: true, className: "case-attachment hidden", "aria-label": t("playRecording"),
    onPlaying: () => setStripState("playing"), onPause: endRecordingPlayback, onEnded: endRecordingPlayback,
  });

  function clearRecording() {
    recordingRequest?.abort();
    recordingRequest = null;
    replayBtn.disabled = false;
    recordingPlayer.pause();
    recordingPlayer.removeAttribute("src");
    recordingPlayer.load();
    recordingPlayer.classList.add("hidden");
    if (recordingUrl?.startsWith("blob:")) URL.revokeObjectURL(recordingUrl);
    recordingUrl = null;
  }
  const controlsWrap = el("div", { className: "voice-controls hidden" }, replayBtn, simBtn, retryBtn, recordingPlayer);
  const rightActions = el("div", { className: "voice-strip-actions" }, controlsWrap, conversationControls);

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
    rightActions
  );

  const waveform = createWaveformRenderer(waveCanvas, { getReducedMotion });

  function syncControlsVisibility() {
    const showReplay = Boolean(latestRecordingId);
    const showSim = getMode() === "fixture" && Boolean(activeCaseId) && hasDemoCaller && typeof onSimulateCallerTurn === "function";
    const showRetry = state === "error" && !(wantsConversation && !joined);

    replayBtn.classList.toggle("hidden", !showReplay);
    replayBtn.textContent = t("playRecording");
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
      subMetaEl.textContent = t("playRecording");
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

  function setStripState(nextState) {
    state = nextState || "idle";
    root.dataset.state = state;

    if (state !== "call") cancelCallTimer();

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

  function setError(code, message) {
    errorCode = code;
    errorText = message;
    setStripState("error");
    renderTranscript(false);
  }

  function renderTranscript(animate = false) {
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
      className: (isUrdu ? "voice-transcript-urdu" : "voice-transcript-ltr") +
        (animate && !getReducedMotion() ? " motion-status-in" : ""),
      dir: isUrdu ? "rtl" : "ltr",
      lang: isUrdu ? "ur" : "en",
    });

    if (finalText) {
      const { spans } = matchLocations(finalText, getGazetteer());
      let cursor = 0;
      for (const span of spans) {
        if (span.start > cursor) line.append(document.createTextNode(finalText.slice(cursor, span.start)));
        const entry = span.entry;
        line.append(el("button", {
          type: "button", className: "loc-underline", dataset: { locationId: entry.id },
          onMouseenter: () => onLocationHover(entry),
          onFocus: () => onLocationHover(entry),
          onMouseleave: () => onLocationHover(null),
          onBlur: () => onLocationHover(null),
          onClick: () => onLocationSelect(entry),
        }, span.text));
        cursor = span.end;
      }
      if (cursor < finalText.length) line.append(document.createTextNode(finalText.slice(cursor)));
    }

    if (provisionalText) {
      const provSpan = el("span", { className: "voice-provisional" }, finalText ? ` ${provisionalText}` : provisionalText);
      const caret = el("span", { className: "voice-caret", "aria-hidden": "true" });
      line.append(provSpan, caret);
    }

    transcriptBox.appendChild(line);
  }

  const onVisibility = () => {};
  document.addEventListener("visibilitychange", onVisibility);

  syncConversation();
  updateStatusText();
  renderTranscript(false);

  return {
    element: root,
    ensureJoined,

    bindCase({ caseId, token, latestCallerTurnText = "", latestRecordingId: recordingId = null, waiting = false, hasDemoCallerToken = false }) {
      const changed = caseId !== activeCaseId || token !== activeToken;
      if (!changed && !recordingId && latestRecordingId) {
        recordingId = latestRecordingId;
      }
      if (changed || (recordingId !== latestRecordingId && recordingPlayer.paused)) clearRecording();
      activeCaseId = caseId || null;
      root.classList.toggle("hidden", !activeCaseId);
      activeToken = token || null;
      hasDemoCaller = Boolean(hasDemoCallerToken);
      latestRecordingId = recordingId;
      callWaiting = waiting;
      syncConversation();
      syncControlsVisibility();

      if (changed) {
        stopTalking();
        joined = false;
        wantsConversation = false;
        syncConversation();
        playback.stopPlayback();
        cancelCallTimer();
        provisionalText = "";
        finalText = latestCallerTurnText || "";
        errorCode = null;
        errorText = "";
        wsClient.disconnect();
        socketBound = false;
        socketStatus = "closed";
        if (hasDemoCaller) connectCaseVoice();
        syncConversation();
        setStripState("idle");
        renderTranscript(false);
      } else if (latestCallerTurnText && latestCallerTurnText !== finalText && !provisionalText) {
        finalText = latestCallerTurnText;
        renderTranscript(true);
        updateStatusText();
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
      replayBtn.textContent = t("playRecording");
      retryBtn.textContent = t("voiceRetry");
      simBtn.textContent = t("voiceSimulateCaller");
      updateStatusText();
      renderTranscript(false);
    },

    replayMessage() {
      if (latestRecordingId && !replayBtn.disabled) replayBtn.click();
      else root.focus();
    },

    destroy() {
      clearRecording();
      stopTalking();
      destroyed = true;
      cancelCallTimer();
      playback.destroy();
      wsClient.disconnect();
      waveform.destroy();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
