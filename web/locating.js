import { translate } from "./language.js";
export function locatingPhase(elapsed) {
  return elapsed < 300
    ? "interpreting"
    : elapsed < 1100
      ? "overview"
      : elapsed < 2000
        ? "matching"
        : elapsed < 3000
          ? "converging"
          : "locked";
}
export function mountLocating(el, map, reduced) {
  el.innerHTML =
    '<div class="locating-status" role="status" aria-live="polite"></div><div class="locating-scan" aria-hidden="true"></div><div class="locating-reticle" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
  const status = el.querySelector("[role=status]");
  const media = matchMedia("(prefers-reduced-motion:reduce)");
  let frame = 0,
    start = 0,
    phase = "",
    target,
    dead = false;
  const motion = () => media.matches || reduced();
  function finish() {
    cancelAnimationFrame(frame);
    if (!target) return;
    phase = "locked";
    el.dataset.phase = phase;
    status.textContent = target.point
      ? translate("Locked") +
        " · " +
        target.name +
        " · " +
        target.point[1].toFixed(4) +
        "° N, " +
        target.point[0].toFixed(4) +
        "° E · " +
        target.source
      : translate("Location not resolved. Ask the caller to drop a pin.");
    map.locate?.(target, { phase: "locked", reduced: motion() });
  }
  function tick(now) {
    if (dead) return;
    const next = locatingPhase(now - start);
    if (next !== phase) {
      phase = next;
      el.dataset.phase = phase;
      status.textContent =
        translate(
          phase === "matching"
            ? "Matching candidates"
            : "Interpreting location",
        ) + (target?.name ? " · " + target.name : "");
      map.locate?.(target, { phase, reduced: false });
    }
    if (now - start >= 3600) finish();
    else frame = requestAnimationFrame(tick);
  }
  const skip = () => {
    if (frame) finish();
  };
  const hidden = () => {
    if (document.hidden) finish();
  };
  document.addEventListener("keydown", skip);
  el.parentElement.addEventListener("pointerdown", skip);
  document.addEventListener("visibilitychange", hidden);
  return {
    run(value) {
      cancelAnimationFrame(frame);
      target = value;
      if (motion()) {
        finish();
        return;
      }
      phase = "";
      start = performance.now();
      frame = requestAnimationFrame(tick);
    },
    destroy() {
      dead = true;
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", skip);
      el.parentElement.removeEventListener("pointerdown", skip);
      document.removeEventListener("visibilitychange", hidden);
    },
  };
}
