/**
 * Crafted Canvas 2D hairline waveform renderer for the Nida-Grid voice strip.
 * Zero per-frame allocations, devicePixelRatio crisp hairlines, mirrored around
 * center axis with edge ruler ticks, attack/release smoothing, leftward scroll
 * while listening, and static stepped meter in reduced-motion mode.
 */

const MAX_BARS = 256;

export function createWaveformRenderer(canvas, { getReducedMotion = () => false } = {}) {
  const ctx = canvas.getContext("2d");
  const levels = new Float32Array(MAX_BARS);
  const targets = new Float32Array(MAX_BARS);
  const timeBuf = new Uint8Array(256);

  let state = "idle"; // idle | listening | processing | speaking | error
  let analyser = null;
  let rafId = null;
  let running = false;
  let barCount = 64;
  let cssW = 300;
  let cssH = 56;
  let dpr = 1;
  let scrollAccum = 0;
  let lastTs = 0;
  let phase = 0;
  let resizeObs = null;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    cssW = Math.max(120, Math.floor(rect.width || 300));
    cssH = Math.max(36, Math.floor(rect.height || 56));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    const pitch = 4; // 4px CSS pitch
    barCount = Math.max(24, Math.min(MAX_BARS, Math.floor((cssW - 16) / pitch)));
    if (getReducedMotion()) {
      drawFrame(performance.now());
    }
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
    return Math.min(1, rms * 3.4);
  }

  function drawFrame(ts) {
    if (!ctx) return;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    phase += dt;

    const reduced = getReducedMotion();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const midY = Math.round(cssH / 2) + 0.5;
    const padX = 8;
    const drawW = cssW - padX * 2;
    const pitch = drawW / barCount;
    const barW = Math.max(1, Math.min(2, Math.round(1.5 * dpr) / dpr));
    const maxHalfH = Math.max(8, cssH * 0.42);

    // Subtle edge tick marks matching map rulers
    ctx.fillStyle = "rgba(236, 232, 221, 0.22)";
    ctx.fillRect(0, 2, 4, 1);
    ctx.fillRect(0, cssH - 3, 4, 1);
    ctx.fillRect(cssW - 4, 2, 4, 1);
    ctx.fillRect(cssW - 4, cssH - 3, 4, 1);

    // Center hairline
    ctx.fillStyle = "rgba(236, 232, 221, 0.14)";
    ctx.fillRect(padX, midY - 0.5, drawW, 1);

    if (reduced) {
      // Static stepped level meter (no animation loops, no scrolling)
      const amp = state === "listening" || state === "speaking" ? Math.max(0.2, readAudioAmplitude()) : state === "processing" ? 0.55 : 0.08;
      const steps = 16;
      const activeSteps = Math.max(1, Math.round(amp * steps));
      const stepW = drawW / steps;
      for (let i = 0; i < steps; i++) {
        const filled = i < activeSteps;
        const x = padX + i * stepW + 2;
        const w = Math.max(2, stepW - 4);
        const h = filled ? 10 : 4;
        ctx.fillStyle =
          state === "listening"
            ? filled
              ? "#E5A024"
              : "rgba(229, 160, 36, 0.2)"
            : state === "error"
            ? "rgba(212, 75, 55, 0.5)"
            : filled
            ? "#ECE8DD"
            : "rgba(236, 232, 221, 0.16)";
        ctx.fillRect(x, midY - h / 2, w, h);
      }
      return;
    }

    if (state === "listening") {
      // Real microphone amplitude scrolling leftward over time
      scrollAccum += dt * 28;
      const amp = Math.max(0.06, readAudioAmplitude());
      if (scrollAccum >= 1) {
        const shifts = Math.min(4, Math.floor(scrollAccum));
        scrollAccum -= shifts;
        for (let s = 0; s < shifts; s++) {
          for (let i = 0; i < barCount - 1; i++) {
            targets[i] = targets[i + 1];
          }
          // Slight natural variation around real RMS level
          const jitter = 0.85 + 0.3 * Math.sin(phase * 17 + s);
          targets[barCount - 1] = Math.min(1, amp * jitter);
        }
      } else {
        targets[barCount - 1] = Math.max(targets[barCount - 1], amp);
      }
    } else if (state === "speaking") {
      const amp = Math.max(0.08, readAudioAmplitude());
      for (let i = 0; i < barCount; i++) {
        const wave = 0.55 + 0.45 * Math.sin(i * 0.24 - phase * 6.5);
        targets[i] = Math.min(1, amp * wave);
      }
    } else if (state === "processing") {
      const sweepPos = ((phase * 0.85) % 1) * barCount;
      for (let i = 0; i < barCount; i++) {
        const dist = Math.abs(i - sweepPos);
        const crest = dist < 10 ? 0.22 + (1 - dist / 10) * 0.58 : 0.14;
        targets[i] = crest;
      }
    } else if (state === "error") {
      for (let i = 0; i < barCount; i++) {
        targets[i] = i % 3 === 0 ? 0.12 : 0.04;
      }
    } else {
      // Idle: calm low-amplitude breathing baseline
      for (let i = 0; i < barCount; i++) {
        const env = 0.45 + 0.55 * Math.sin((i / barCount) * Math.PI);
        const breath = 0.08 + 0.06 * Math.sin(phase * 1.4 + i * 0.12);
        targets[i] = breath * env;
      }
    }

    const sweepIdx = state === "processing" ? ((phase * 0.85) % 1) * barCount : -99;

    // Attack/release smoothing & hairline bar rendering
    for (let i = 0; i < barCount; i++) {
      const tgt = targets[i];
      const cur = levels[i];
      const rate = tgt > cur ? 0.42 : 0.14; // fast attack, slow release
      const next = cur + (tgt - cur) * rate;
      levels[i] = next;

      const halfH = Math.max(1.5, next * maxHalfH);
      const x = Math.round(padX + i * pitch) + 0.5;
      const alpha = Math.min(1, 0.25 + next * 0.75);

      if (state === "listening") {
        ctx.fillStyle = `rgba(229, 160, 36, ${alpha.toFixed(2)})`;
      } else if (state === "processing") {
        const inSweep = Math.abs(i - sweepIdx) < 9;
        ctx.fillStyle = inSweep
          ? `rgba(229, 160, 36, ${alpha.toFixed(2)})`
          : `rgba(236, 232, 221, ${(0.18 + next * 0.35).toFixed(2)})`;
      } else if (state === "speaking") {
        ctx.fillStyle = `rgba(108, 199, 156, ${alpha.toFixed(2)})`;
      } else if (state === "error") {
        ctx.fillStyle = "rgba(212, 75, 55, 0.55)";
      } else {
        ctx.fillStyle = `rgba(236, 232, 221, ${(0.22 + next * 0.65).toFixed(2)})`;
      }

      ctx.fillRect(x, midY - halfH, barW, halfH * 2);
    }
  }

  function tick(ts) {
    if (!running) return;
    if (document.hidden) {
      rafId = null;
      return;
    }
    drawFrame(ts);
    if (!getReducedMotion()) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
    }
  }

  function startLoop() {
    if (running && rafId !== null) return;
    running = true;
    lastTs = 0;
    if (getReducedMotion()) {
      drawFrame(performance.now());
      return;
    }
    if (!document.hidden && rafId === null) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    running = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else if (running && !getReducedMotion() && rafId === null) {
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  document.addEventListener("visibilitychange", onVisibilityChange);
  if (typeof ResizeObserver !== "undefined") {
    resizeObs = new ResizeObserver(() => resize());
    resizeObs.observe(canvas);
  }
  resize();
  startLoop();

  return {
    setState(nextState, nextAnalyser = null) {
      state = nextState || "idle";
      analyser = nextAnalyser;
      if (getReducedMotion()) {
        drawFrame(performance.now());
      } else if (running && !document.hidden && rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    },
    refresh() {
      resize();
      if (getReducedMotion()) {
        drawFrame(performance.now());
      } else {
        startLoop();
      }
    },
    destroy() {
      stopLoop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      analyser = null;
    },
  };
}
