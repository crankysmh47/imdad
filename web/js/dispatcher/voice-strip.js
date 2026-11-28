/**
 * Isolated themed voice strip component for the Nida-Grid dispatcher workstation (Section E4).
 * Owns its state machine (idle, listening, processing, speaking, error), audio capture,
 * gapless 16 kHz playback, WebSocket connection, crafted waveform canvas, and Urdu Nastaliq
 * transcript with amber-underlined location phrases linked to the map.
 */

import { el, clearNode, formatElapsed } from "../core/utils.js";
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
  let state = "idle"; // idle | listening | processing | speaking | error
  let errorCode = null;
  let errorText = "";
  let provisionalText = "";
  let finalText = "";
  let listeningStartedAt = null;
  let timerInterval = null;
  let spaceHeld = false;
  let pressed = false;
  let starting = false;
  let turnLimit = null;
  let activeCaseId = null;
  let activeToken = null;
  let destroyed = false;

  const capture = createAudioCapture();
  const playback = createAudioPlayback({
    onStateChange: (isSpeaking) => {
      if (destroyed) return;
      if (isSpeaking && state !== "listening") {
        setStripState("speaking");
      } else if (!isSpeaking && state === "speaking") {
        setStripState("idle");
      }
    },
  });

  const wsClient = createVoiceClient({
    onReady: () => {
      if (destroyed) return;
      if (state === "error" && errorCode === "socket") {
        setStripState("idle");
      }
    },
    onPartial: (text) => {
      if (destroyed) return;
      provisionalText = text || "";
      if (state === "idle" || state === "listening") {
        setStripState("processing");
      }
      renderTranscript();
    },
    onFinal: (turn) => {
      if (destroyed) return;
      provisionalText = "";
      finalText = turn?.text || "";
      setStripState("idle");
      renderTranscript(true);
      onFinalTurn(turn);
    },
    onAudio: (pcmBuffer) => {
      if (destroyed) return;
      // Never feed playback back into capture
      if (!capture.isActive()) {
        playback.enqueuePcm(pcmBuffer);
      }
    },
    onError: (detail) => {
      if (destroyed) return;
      setError("socket", detail || t("voiceErrSocket"));
    },
    onStatus: (wsStatus) => {
      if (destroyed) return;
      if (wsStatus === "reconnecting" || wsStatus === "error") {
        stopListening();
        if (activeCaseId) {
          setError("socket", t("voiceErrSocket"));
        }
      } else if (wsStatus === "ready" && errorCode === "socket") {
        setStripState("idle");
      }
    },
  });

  // DOM construction
  const liveAnnouncer = el("div", { className: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  const micBtn = el(
    "button",
    {
      type: "button",
      className: "voice-mic-btn",
      "aria-label": t("voiceIdle"),
      "aria-pressed": "false",
    },
    icon("mic", { size: 20 })
  );

  const micWrap = el(
    "div",
    { className: "voice-mic-wrap" },
    el("span", { className: "voice-ring", "aria-hidden": "true" }),
    el("span", { className: "voice-ring", "aria-hidden": "true" }),
    el("span", { className: "voice-ring", "aria-hidden": "true" }),
    micBtn
  );

  const stateLabelEl = el("div", { className: "voice-state-label" }, t("voiceIdle"));
  const timerEl = el("span", { className: "mono" }, "00:00");
  const hintEl = el("span", {}, t("voiceHintSpace"));
  const metaWrap = el("div", { className: "voice-meta" }, stateLabelEl, el("div", { className: "voice-timer-row" }, timerEl, hintEl));

  const waveCanvas = el("canvas", { className: "voice-wave-canvas", "aria-hidden": "true" });
  const waveBox = el("div", { className: "voice-wave-box" }, waveCanvas);

  const transcriptBox = el("div", { className: "voice-transcript-box", "aria-live": "polite" });

  const stopBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn",
      "aria-label": t("voicePause"),
      onClick: () => {
        stopListening();
        playback.stopPlayback();
        if (state !== "error") setStripState("idle");
      },
    },
    t("voicePause")
  );

  const clearBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn",
      "aria-label": t("voiceClear"),
      onClick: () => {
        provisionalText = "";
        finalText = "";
        renderTranscript();
      },
    },
    t("voiceClear")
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

  const simBtn = el(
    "button",
    {
      type: "button",
      className: "voice-badge-btn voice-badge-btn-amber hidden",
      title: "Training demo: send scripted caller Urdu phrase over /api/v1/voice",
      onClick: () => {
        if (typeof onSimulateCallerTurn === "function") {
          onSimulateCallerTurn();
        }
      },
    },
    t("voiceSimulateCaller")
  );

  const controlsWrap = el("div", { className: "voice-controls" }, simBtn, retryBtn, stopBtn, clearBtn);

  const root = el(
    "section",
    {
      className: "voice-strip",
      "aria-label": "Voice channel",
      tabindex: "-1",
      dataset: { state: "idle" },
    },
    liveAnnouncer,
    micWrap,
    metaWrap,
    waveBox,
    transcriptBox,
    controlsWrap
  );

  const waveform = createWaveformRenderer(waveCanvas, { getReducedMotion });

  function setStripState(nextState) {
    state = nextState;
    root.dataset.state = state;
    micBtn.setAttribute("aria-pressed", state === "listening" ? "true" : "false");

    const labelMap = {
      idle: t("voiceIdle"),
      listening: t("voiceListening"),
      processing: t("voiceProcessing"),
      speaking: t("voiceSpeaking"),
      error: t("voiceError"),
    };
    stateLabelEl.textContent = labelMap[state] || state;
    liveAnnouncer.textContent = state === "error" ? `${labelMap.error}: ${errorText}` : labelMap[state];

    retryBtn.classList.toggle("hidden", state !== "error");

    if (state === "listening") {
      waveform.setState("listening", capture.getAnalyser());
      startTimer();
    } else if (state === "speaking") {
      waveform.setState("speaking", playback.getAnalyser());
      stopTimer();
    } else if (state === "processing") {
      waveform.setState("processing", null);
      stopTimer();
    } else if (state === "error") {
      waveform.setState("error", null);
      stopTimer();
    } else {
      waveform.setState("idle", null);
      stopTimer();
      timerEl.textContent = "00:00";
    }
    onStateChange(state);
  }

  function setError(code, message) {
    errorCode = code;
    errorText = message;
    setStripState("error");
    renderTranscript();
  }

  function startTimer() {
    stopTimer();
    listeningStartedAt = new Date().toISOString();
    timerEl.textContent = "00:00";
    timerInterval = setInterval(() => {
      timerEl.textContent = formatElapsed(listeningStartedAt);
    }, 500);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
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

    const line = el("div", { className: "voice-transcript-urdu", dir: "rtl", lang: "ur" });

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
              className: animateWords ? "loc-underline voice-word-reveal" : "loc-underline",
              dataset: { locationId: entry.id },
              onMouseenter: () => onLocationHover(entry),
              onFocus: () => onLocationHover(entry),
              onMouseleave: () => onLocationHover(null),
              onBlur: () => onLocationHover(null),
              onClick: () => onLocationSelect(entry),
            },
            str
          );
          if (animateWords) btn.style.animationDelay = `${Math.min(280, wordOffset * 28)}ms`;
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

  async function startListening() {
    if (destroyed || starting || pressed || capture.isActive()) return;
    if (!activeCaseId || !activeToken) {
      setError("no_case", t("voiceErrNoCase"));
      return;
    }
    if (!wsClient.isReady()) {
      setError("socket", t("voiceErrSocket"));
      return;
    }
    pressed = true;
    starting = true;
    playback.stopPlayback();
    try {
      await capture.start((pcmBuf) => {
        if (pressed) wsClient.sendPcm(pcmBuf);
      });
      if (destroyed || !pressed || !wsClient.sendTurnStart()) {
        capture.stop();
        pressed = false;
        return;
      }
      setStripState("listening");
      turnLimit = setTimeout(stopListening, 59000);
    } catch (err) {
      capture.stop();
      if (destroyed || !pressed) return;
      pressed = false;
      const code = err?.code || "denied";
      const msg =
        code === "no_device"
          ? t("voiceErrNoDevice")
          : code === "unsupported"
          ? t("voiceErrUnsupported")
          : t("voiceErrDenied");
      setError(code, msg);
    } finally {
      starting = false;
    }
  }

  function stopListening() {
    pressed = false;
    clearTimeout(turnLimit);
    if (!capture.isActive()) return;
    capture.stop();
    wsClient.sendTurnEnd();
    if (state === "listening") {
      setStripState("processing");
      // Return to idle if no immediate response arrives (dispatcher turns do not trigger ASR per contract)
      setTimeout(() => {
        if (!destroyed && state === "processing" && !provisionalText) {
          setStripState("idle");
        }
      }, 900);
    }
  }

  // Pointer press-and-hold on mic button
  const onPointerDown = (evt) => {
    evt.preventDefault();
    startListening();
  };
  const onPointerUp = () => {
    stopListening();
  };

  // Keyboard PTT: Space while voice strip or mic button is focused, Escape to cancel
  const onKeyDown = (evt) => {
    if (evt.code === "Space" && !spaceHeld && root.contains(document.activeElement)) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      evt.preventDefault();
      spaceHeld = true;
      startListening();
    } else if (evt.key === "Escape") {
      spaceHeld = false;
      stopListening();
      playback.stopPlayback();
      if (state !== "error") setStripState("idle");
    }
  };
  const onKeyUp = (evt) => {
    if (evt.code === "Space" && spaceHeld) {
      spaceHeld = false;
      stopListening();
    }
  };
  const onVisibility = () => {
    if (document.hidden) {
      spaceHeld = false;
      stopListening();
    }
  };

  micBtn.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("blur", onPointerUp);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  document.addEventListener("visibilitychange", onVisibility);

  renderTranscript();

  return {
    element: root,

    bindCase({ caseId, token, latestCallerTurnText = "" }) {
      const changed = caseId !== activeCaseId || token !== activeToken;
      activeCaseId = caseId || null;
      activeToken = token || null;
      simBtn.classList.toggle("hidden", !(getMode() === "fixture" && Boolean(activeCaseId) && typeof onSimulateCallerTurn === "function"));
      if (changed) {
        stopListening();
        playback.stopPlayback();
        provisionalText = "";
        finalText = latestCallerTurnText || "";
        errorCode = null;
        errorText = "";
        setStripState("idle");
        renderTranscript(false);
        if (activeCaseId && activeToken) {
          wsClient.connect({ caseId: activeCaseId, token: activeToken });
        } else {
          wsClient.disconnect();
        }
      } else if (latestCallerTurnText && latestCallerTurnText !== finalText && !provisionalText) {
        finalText = latestCallerTurnText;
        renderTranscript(false);
      }
    },

    setExternalTranscript({ provisional = "", final = "", animate = false }) {
      provisionalText = provisional;
      if (final) finalText = final;
      renderTranscript(animate);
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
      hintEl.textContent = t("voiceHintSpace");
      clearBtn.textContent = t("voiceClear");
      retryBtn.textContent = t("voiceRetry");
      simBtn.textContent = t("voiceSimulateCaller");
      setStripState(state);
      renderTranscript(false);
    },

    focusMic() {
      micBtn.focus();
    },

    destroy() {
      destroyed = true;
      stopListening();
      stopTimer();
      capture.stop();
      playback.destroy();
      wsClient.disconnect();
      waveform.destroy();
      micBtn.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
