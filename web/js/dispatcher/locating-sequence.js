/**
 * Single-timeline locating choreography controller for Imdad (Section E6).
 * A short map-reference animation. Reduced motion applies the result immediately.
 * Skippable via skip(), cancellable via cancel(), and 100% pure/testable with injectable clock/rAF.
 */

export const LOCATING_PHASES = {
  INTERPRETING_END: 80,
  SCAN_END: 230,
  MATCH_END: 420,
  CONVERGE_END: 590,
  TOTAL_MS: 760,
};

export function createLocatingController({
  now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  raf = (cb) => (typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame(cb) : setTimeout(() => cb(now()), 16)),
  cancelRaf = (id) => (typeof cancelAnimationFrame !== "undefined" ? cancelAnimationFrame(id) : clearTimeout(id)),
  onFrame = () => {},
  onPhaseChange = () => {},
  onComplete = () => {},
} = {}) {
  let rafId = null;
  let activeRun = null;

  function stopLoop() {
    if (rafId !== null) {
      cancelRaf(rafId);
      rafId = null;
    }
  }

  function emitPhase(run, nextPhase) {
    if (run.lastPhase !== nextPhase) {
      run.lastPhase = nextPhase;
      onPhaseChange(nextPhase, run);
    }
  }

  /**
   * Start a locating sequence.
   * @param {{
   *   phrase?: string,
   *   target?: { name: string, coords: [number, number], source: string, confidence?: number|null } | null,
   *   candidates?: Array<{ name: string, coords: [number, number], confidence?: number|null, isTarget?: boolean }>,
   *   reducedMotion?: boolean,
   *   variant?: "full" | "brief"
   * }} config
   */
  function start(config) {
    cancel();

    const reducedMotion = Boolean(config.reducedMotion);
    const variant = config.variant === "brief" ? "brief" : "full";
    const resolved = Boolean(config.target && Array.isArray(config.target.coords));
    const totalMs = variant === "brief" ? 350 : resolved ? LOCATING_PHASES.TOTAL_MS : LOCATING_PHASES.MATCH_END;

    const run = {
      id: Math.random().toString(36).slice(2),
      phrase: config.phrase || config.target?.name || "",
      target: config.target || null,
      candidates: Array.isArray(config.candidates) ? config.candidates : [],
      reducedMotion,
      variant,
      resolved,
      totalMs,
      startedAt: now(),
      lastPhase: null,
      completed: false,
    };
    activeRun = run;

    if (reducedMotion) {
      const endPhase = resolved ? "locked" : "unresolved";
      emitPhase(run, endPhase);
      onFrame({
        elapsed: totalMs,
        progress: 1,
        phase: endPhase,
        scanProgress: 0,
        convergeProgress: 1,
        rippleProgress: 1,
        visibleCandidates: [],
        resolved,
        target: run.target,
        phrase: run.phrase,
        reducedMotion: true,
      });
      run.completed = true;
      activeRun = null;
      onComplete(run);
      return run;
    }

    function step(ts) {
      if (activeRun !== run) return;
      const elapsed = Math.max(0, ts - run.startedAt);
      const progress = Math.min(1, elapsed / run.totalMs);

      let phase = "interpreting";
      let scanProgress = 0;
      let convergeProgress = 0;
      let rippleProgress = 0;
      let visibleCandidates = [];

      if (variant === "brief") {
        phase = elapsed < 130 ? "matching" : resolved ? "locked" : "unresolved";
        rippleProgress = elapsed >= 130 ? Math.min(1, (elapsed - 130) / 220) : 0;
      } else if (!resolved) {
        if (elapsed < LOCATING_PHASES.INTERPRETING_END) {
          phase = "interpreting";
        } else if (elapsed < LOCATING_PHASES.SCAN_END) {
          phase = "scanning";
          scanProgress = (elapsed - LOCATING_PHASES.INTERPRETING_END) / (LOCATING_PHASES.SCAN_END - LOCATING_PHASES.INTERPRETING_END);
        } else {
          phase = "unresolved";
        }
      } else if (elapsed < LOCATING_PHASES.INTERPRETING_END) {
        phase = "interpreting";
      } else if (elapsed < LOCATING_PHASES.SCAN_END) {
        phase = "scanning";
        scanProgress = (elapsed - LOCATING_PHASES.INTERPRETING_END) / (LOCATING_PHASES.SCAN_END - LOCATING_PHASES.INTERPRETING_END);
      } else if (elapsed < LOCATING_PHASES.MATCH_END) {
        phase = "matching";
        const matchT = (elapsed - LOCATING_PHASES.SCAN_END) / (LOCATING_PHASES.MATCH_END - LOCATING_PHASES.SCAN_END);
        // Drop non-matching candidates one by one as matchT advances
        visibleCandidates = run.candidates.map((cand, idx) => {
          const dropAt = cand.isTarget ? 1.1 : 0.35 + idx * 0.22;
          const opacity = matchT >= dropAt ? Math.max(0, 1 - (matchT - dropAt) * 4) : 1;
          return { ...cand, opacity };
        });
      } else if (elapsed < LOCATING_PHASES.CONVERGE_END) {
        phase = "converging";
        convergeProgress = (elapsed - LOCATING_PHASES.MATCH_END) / (LOCATING_PHASES.CONVERGE_END - LOCATING_PHASES.MATCH_END);
        visibleCandidates = run.candidates.filter((c) => c.isTarget).map((c) => ({ ...c, opacity: 1 }));
      } else {
        phase = "locked";
        convergeProgress = 1;
        rippleProgress = Math.min(1, (elapsed - LOCATING_PHASES.CONVERGE_END) / (LOCATING_PHASES.TOTAL_MS - LOCATING_PHASES.CONVERGE_END));
      }

      emitPhase(run, phase);
      onFrame({
        elapsed,
        progress,
        phase,
        scanProgress,
        convergeProgress,
        rippleProgress,
        visibleCandidates,
        resolved,
        target: run.target,
        phrase: run.phrase,
        reducedMotion: false,
      });

      if (elapsed >= run.totalMs) {
        run.completed = true;
        activeRun = null;
        rafId = null;
        onComplete(run);
        return;
      }
      rafId = raf(step);
    }

    rafId = raf(step);
    return run;
  }

  function skip() {
    if (!activeRun) return false;
    const run = activeRun;
    stopLoop();
    run.skipped = true;
    const endPhase = run.resolved ? "locked" : "unresolved";
    emitPhase(run, endPhase);
    onFrame({
      elapsed: run.totalMs,
      progress: 1,
      phase: endPhase,
      scanProgress: 0,
      convergeProgress: 1,
      rippleProgress: 1,
      visibleCandidates: [],
      resolved: run.resolved,
      target: run.target,
      phrase: run.phrase,
      reducedMotion: run.reducedMotion,
      skipped: true,
    });
    run.completed = true;
    activeRun = null;
    onComplete(run);
    return true;
  }

  function cancel() {
    stopLoop();
    activeRun = null;
  }

  return {
    start,
    skip,
    cancel,
    isActive: () => Boolean(activeRun),
  };
}
