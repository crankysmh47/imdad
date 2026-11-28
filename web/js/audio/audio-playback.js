/**
 * Gapless 16 kHz mono signed 16-bit LE PCM playback queue.
 * Exposes playback AnalyserNode so the voice strip waveform reacts to incoming speech.
 */

import { decodePcm16LE, TARGET_SAMPLE_RATE } from "./pcm.js";

export function createAudioPlayback({ onStateChange = () => {} } = {}) {
  let audioCtx = null;
  let analyser = null;
  let nextPlayTime = 0;
  let activeSources = new Set();
  let speaking = false;

  function ensureContext() {
    if (audioCtx) {
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;
    analyser.connect(audioCtx.destination);
    nextPlayTime = audioCtx.currentTime;
    return audioCtx;
  }

  function enqueuePcm(arrayBuffer) {
    const ctx = ensureContext();
    if (!ctx || !arrayBuffer || arrayBuffer.byteLength < 2) return;
    const samples = decodePcm16LE(arrayBuffer);
    if (!samples.length) return;

    const audioBuffer = ctx.createBuffer(1, samples.length, TARGET_SAMPLE_RATE);
    audioBuffer.copyToChannel(samples, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(analyser);

    const now = ctx.currentTime;
    if (nextPlayTime - now > 0.45) {
      for (const active of activeSources) {
        try {
          active.onended = null;
          active.stop();
          active.disconnect();
        } catch {
          // ignore
        }
      }
      activeSources.clear();
      nextPlayTime = now + 0.045;
    } else if (activeSources.size === 0 || nextPlayTime < now) {
      nextPlayTime = now + 0.045;
    }
    const startAt = Math.max(now + 0.005, nextPlayTime);
    nextPlayTime = startAt + audioBuffer.duration;

    activeSources.add(src);
    if (!speaking) {
      speaking = true;
      onStateChange(true);
    }

    src.onended = () => {
      activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // ignore
      }
      if (activeSources.size === 0 && speaking) {
        speaking = false;
        onStateChange(false);
      }
    };

    try {
      src.start(startAt);
    } catch {
      activeSources.delete(src);
    }
  }

  function stopPlayback() {
    for (const src of activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeSources.clear();
    if (audioCtx) {
      nextPlayTime = audioCtx.currentTime;
    }
    if (speaking) {
      speaking = false;
      onStateChange(false);
    }
  }

  function destroy() {
    stopPlayback();
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // ignore
      }
      analyser = null;
    }
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      ctx.close().catch(() => {});
    }
  }

  return {
    unlock: ensureContext,
    enqueuePcm,
    stopPlayback,
    destroy,
    getAnalyser: () => analyser,
    isSpeaking: () => speaking,
  };
}
