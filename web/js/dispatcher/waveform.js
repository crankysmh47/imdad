/**
 * Refined Canvas 2D acoustic hairline waveform renderer for the Nida-Grid caller audio bar.
 * Zero per-frame heap allocations, DPR-crisp 1.5px vertical hairlines centered on a fine baseline.
 * Renders a poised stationary envelope at rest (no idle RAF spin) and organic cream/soft-amber
 * syllabic motion during voice message playback, live caller audio, and ASR processing.
 */

const MAX_BARS = 256;

export function createWaveformRenderer(canvas, { getReducedMotion = () => false } = {}) {
  const ctx = canvas.getContext("2d");
  const levels = new Float32Array(MAX_BARS);
  const targets = new Float32Array(MAX_BARS);
  const timeBuf = new Uint8Array(256);

  let state = "idle"; // idle | playing | call | speaking | processing | error
  let analyser = null;
  let rafId = null;
  let running = false;
  let barCount = 72;
  let cssW = 320;
  let cssH = 44;
  let dpr = 1;
  let lastTs = 0;
  let phase = 0;
  let resizeObs = null;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    cssW = Math.max(120, Math.floor(rect.width || 320));
    cssH = Math.max(32, Math.floor(rect.height || 44));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    const pitch = 4;
    barCount = Math.max(24, Math.min(MAX_BARS, Math.floor((cssW - 12) / pitch)));
    drawFrame(performance.now());
  }

  function readAudioAmplitude() {
    if (!analyser) return 0;
    const len = Math.min(timeBuf.length, analyser.fftSize);
    analyser.getByteTimeDomainData(timeBuf);
    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const norm = (timeBuf[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / len);
    return Math.min(1, rms * 3.6);
  }

  function isActiveAnimatedState(st) {
    return st === "playing" || st === "call" || st === "speaking" || st === "processing";
  }

  function idleAmplitudeAt(index, total) {
    const norm = total > 1 ? index / (total - 1) : 0.5;
    const arch = Math.pow(Math.sin(norm * Math.PI), 1.35);
    const fineHarmonic = 0.72 + 0.28 * Math.cos(index * 0.65);
    return 0.05 + arch * 0.14 * fineHarmonic;
  }

  function computeSyllabicPlaying(index, total, t) {
    const norm = total > 1 ? index / (total - 1) : 0.5;
    const centerBell = 0.28 + 0.72 * Math.pow(Math.sin(norm * Math.PI), 1.15);
    // Cadence mimics natural Urdu/English spoken phrases with brief pauses
    const phrasePulse = 0.52 + 0.48 * Math.sin(t * 3.1 + Math.sin(t * 1.15) * 0.9);
    const microPause = Math.max(0.18, phrasePulse);
    const syllableA = 0.5 + 0.5 * Math.sin(index * 0.42 - t * 8.4);
    const syllableB = 0.5 + 0.5 * Math.cos(index * 0.27 + t * 5.3);
    const crest = Math.max(0, Math.sin(t * 2.4 - norm * 4.5));
    return Math.min(0.96, 0.1 + centerBell * microPause * (0.42 * syllableA + 0.34 * syllableB + 0.24 * crest));
  }

  function drawFrame(ts) {
    if (!ctx) return;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    phase += dt;

    const reduced = getReducedMotion();
    const isIdle = state === "idle";
    const isError = state === "error";

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const midY = Math.round(cssH / 2) + 0.5;
    const padX = 6;
    const drawW = Math.max(40, cssW - padX * 2);
    const pitch = drawW / barCount;
    const barW = 1.5;
    const maxHalfH = Math.max(7, cssH * 0.42);

    // Delicate center baseline
    ctx.fillStyle = "rgba(244, 243, 234, 0.14)";
    ctx.fillRect(padX, midY - 0.5, drawW, 1);

    if (isIdle || isError || reduced) {
      for (let i = 0; i < barCount; i++) {
        let amp;
        if (isError) {
          amp = i % 3 === 0 ? 0.13 : 0.05;
        } else if (isIdle) {
          amp = idleAmplitudeAt(i, barCount);
        } else {
          // Poised static active profile when user manually enabled Reduce Motion
          const norm = barCount > 1 ? i / (barCount - 1) : 0.5;
          amp = 0.18 + 0.52 * Math.pow(Math.sin(norm * Math.PI), 1.2) * (0.65 + 0.35 * Math.cos(i * 0.5));
        }
        levels[i] = amp;

        const halfH = Math.max(1.5, amp * maxHalfH);
        const x = Math.round(padX + i * pitch) + 0.5;

        if (isError) {
          ctx.fillStyle = "rgba(240, 155, 134, 0.55)";
        } else if (isIdle) {
          ctx.fillStyle = "rgba(244, 243, 234, 0.28)";
        } else {
          ctx.fillStyle = amp > 0.45 ? "rgba(233, 183, 72, 0.85)" : "rgba(244, 243, 234, 0.58)";
        }
        ctx.fillRect(x, midY - halfH, barW, halfH * 2);
      }
      return;
    }

    if (state === "playing") {
      for (let i = 0; i < barCount; i++) {
        targets[i] = computeSyllabicPlaying(i, barCount, phase);
      }
    } else if (state === "call" || state === "speaking") {
      const liveAmp = readAudioAmplitude();
      const effectiveAmp = liveAmp > 0.04 ? Math.max(0.24, liveAmp) : 0.56 + 0.22 * Math.sin(phase * 3.8);
      for (let i = 0; i < barCount; i++) {
        const norm = barCount > 1 ? i / (barCount - 1) : 0.5;
        const centerBell = 0.32 + 0.68 * Math.sin(norm * Math.PI);
        const carrier = 0.5 + 0.5 * Math.sin(i * 0.34 - phase * 9.2);
        const harmonic = 0.5 + 0.5 * Math.cos(i * 0.19 + phase * 5.6);
        targets[i] = Math.min(0.98, 0.08 + effectiveAmp * centerBell * (0.62 * carrier + 0.38 * harmonic));
      }
    } else if (state === "processing") {
      const sweepPos = ((phase * 0.9) % 1) * barCount;
      for (let i = 0; i < barCount; i++) {
        const dist = Math.abs(i - sweepPos);
        targets[i] = dist < 11 ? 0.24 + (1 - dist / 11) * 0.62 : 0.11;
      }
    }

    const sweepIdx = state === "processing" ? ((phase * 0.9) % 1) * barCount : -99;

    for (let i = 0; i < barCount; i++) {
      const tgt = targets[i];
      const cur = levels[i];
      const rate = tgt > cur ? 0.38 : 0.16;
      const next = cur + (tgt - cur) * rate;
      levels[i] = next;

      const halfH = Math.max(1.5, next * maxHalfH);
      const x = Math.round(padX + i * pitch) + 0.5;

      if (state === "processing") {
        const inSweep = Math.abs(i - sweepIdx) < 9;
        ctx.fillStyle = inSweep
          ? "rgba(233, 183, 72, 0.92)"
          : `rgba(244, 243, 234, ${(0.22 + next * 0.45).toFixed(2)})`;
      } else {
        // Blend warm cream base bars with soft amber acoustic peaks
        const isPeak = next > 0.46;
        const alpha = Math.min(0.98, 0.34 + next * 0.64);
        ctx.fillStyle = isPeak
          ? `rgba(233, 183, 72, ${alpha.toFixed(2)})`
          : `rgba(244, 243, 234, ${(0.28 + next * 0.52).toFixed(2)})`;
      }

      ctx.fillRect(x, midY - halfH, barW, halfH * 2);
    }
  }

  function tick(ts) {
    if (!running) return;
    if (document.hidden || getReducedMotion() || !isActiveAnimatedState(state)) {
      rafId = null;
      running = false;
      drawFrame(ts);
      return;
    }
    drawFrame(ts);
    rafId = requestAnimationFrame(tick);
  }

  function syncLoop() {
    const shouldAnimate = isActiveAnimatedState(state) && !getReducedMotion() && !document.hidden;
    if (!shouldAnimate) {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      running = false;
      drawFrame(performance.now());
      return;
    }
    running = true;
    if (rafId === null) {
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function onVisibilityChange() {
    syncLoop();
  }

  document.addEventListener("visibilitychange", onVisibilityChange);
  if (typeof ResizeObserver !== "undefined") {
    resizeObs = new ResizeObserver(() => resize());
    resizeObs.observe(canvas);
  }
  resize();
  syncLoop();

  return {
    setState(nextState, nextAnalyser = null) {
      state = nextState || "idle";
      analyser = nextAnalyser;
      syncLoop();
    },
    refresh() {
      resize();
      syncLoop();
    },
    destroy() {
      running = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      analyser = null;
    },
  };
}
