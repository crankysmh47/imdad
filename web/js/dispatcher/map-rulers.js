/**
 * Clean map chrome for the Imdad dispatcher Incident map:
 * Edge-to-edge full-bleed map stage with metric scale bar, coordinate readout,
 * accessible control cluster, and locating choreography overlay (scan line + candidate reticles).
 */

import { el, clearNode, formatCoord } from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t } from "../core/i18n.js";

export function createMapChrome({
  stageEl,
  onZoomIn = () => {},
  onZoomOut = () => {},
  onFitBounds = () => {},
  onReturnArea = () => {},
  onSkipLocating = () => {},
} = {}) {
  // Top-left HUD (locating chip + subtle fallback/DEM notices + aria-live)
  const locatingLive = el("div", { className: "sr-only", "aria-live": "polite", "aria-atomic": "true" });
  const locatingChip = el("div", { className: "map-status-chip is-locating hidden" });
  const noticeChip = el("div", { className: "map-status-chip motion-status-in hidden", role: "status" });
  const hudTop = el("div", { className: "map-hud-top" }, locatingLive, locatingChip, noticeChip);

  // Right custom map control cluster
  const controls = el(
    "div",
    { className: "map-controls", role: "group", "aria-label": "Map controls" },
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapZoomIn"), title: t("mapZoomIn"), onClick: onZoomIn }, icon("plus", { size: 15 })),
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapZoomOut"), title: t("mapZoomOut"), onClick: onZoomOut }, icon("minus", { size: 15 })),
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapFitBounds"), title: t("mapFitBounds"), onClick: onFitBounds }, icon("fitBounds", { size: 15 })),
    el("button", { type: "button", className: "map-ctrl-btn map-area-btn", "aria-label": t("mapReturnArea"), title: t("mapReturnArea"), onClick: onReturnArea }, icon("pin", { size: 15 }))
  );

  // Bottom-left compact scale + coordinate readout
  const scaleLine = el("span", { className: "map-scale-line" });
  const scaleText = el("span", { className: "mono" }, "1 km");
  const coordReadout = el("span", { className: "mono" }, "33.66444N, 73.08694E");
  const readout = el(
    "div",
    { className: "map-readout" },
    el("span", { className: "map-scale-bar" }, scaleLine, scaleText),
    coordReadout
  );

  const hudBottom = el("div", { className: "map-hud-bottom" }, readout);

  // Full-bleed locating choreography overlay layer (scanline + candidate reticles)
  const scanline = el("div", { className: "locating-scanline" });
  const reticlesContainer = el("div", {});
  const locatingLayer = el("div", { className: "locating-layer" }, scanline, reticlesContainer);

  stageEl.append(hudTop, controls, hudBottom, locatingLayer);
  let locatingPhase = "";
  let scanAnimation = null;

  function updateBounds({ west, east, south, north, zoom = 12 }) {
    if (!Number.isFinite(west) || !Number.isFinite(east) || !Number.isFinite(south) || !Number.isFinite(north)) return;
    // Approximate metric scale bar at Twin Cities latitude (~33.66 deg)
    const metersPerPixel = (156543.03392 * Math.cos((33.66 * Math.PI) / 180)) / Math.pow(2, zoom);
    const targetMeters = metersPerPixel * 72;
    const niceSteps = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    const chosen = niceSteps.find((s) => s >= targetMeters) || 20000;
    const px = Math.max(36, Math.min(110, Math.round(chosen / Math.max(0.01, metersPerPixel))));
    scaleLine.style.width = `${px}px`;
    scaleText.textContent = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  }

  function updateReadout(pin) {
    if (Array.isArray(pin) && pin.length === 2) {
      coordReadout.textContent = formatCoord(pin, 5);
    }
  }

  function setNotice(message) {
    if (!message) {
      noticeChip.classList.add("hidden");
      noticeChip.textContent = "";
    } else {
      noticeChip.textContent = message;
      noticeChip.classList.remove("hidden");
    }
  }

  function renderLocatingFrame(frame, projectFn) {
    const phase = frame?.phase || "idle";
    if (phase === locatingPhase) return;
    locatingPhase = phase;
    scanAnimation?.cancel();
    scanAnimation = null;
    if (!frame || frame.phase === "idle") {
      locatingChip.classList.add("hidden");
      scanline.style.opacity = "0";
      clearNode(reticlesContainer);
      locatingLive.textContent = "";
      return;
    }

    clearNode(locatingChip);
    locatingChip.classList.remove("hidden");

    const statusText =
      frame.phase === "interpreting"
        ? `${t("locatingInterpreting")}: ${frame.phrase || "..."}`
        : frame.phase === "scanning" || frame.phase === "matching"
        ? `${t("locatingMatching")}: ${frame.phrase || "..."}`
        : frame.phase === "converging"
        ? `${t("locatingMatching")}: ${frame.target?.name || frame.phrase}`
        : frame.phase === "locked"
        ? `${t(frame.target?.confirmed ? "locatingLocked" : "sourceGazetteer")}: ${frame.target?.name || formatCoord(frame.target?.coords)}`
        : t("locatingUnresolved");

    locatingChip.appendChild(icon("reticle", { size: 14 }));
    locatingChip.appendChild(el("span", {}, statusText));

    if (frame.phase !== "locked" && frame.phase !== "unresolved") {
      const skipBtn = el(
        "button",
        {
          type: "button",
          className: "btn btn-compact btn-ghost",
          style: "min-height:24px;padding:0 6px;font-size:11px;",
          onClick: onSkipLocating,
        },
        "Skip"
      );
      locatingChip.appendChild(skipBtn);
    }

    if (locatingLive.textContent !== statusText) {
      locatingLive.textContent = statusText;
    }

    if (frame.phase === "scanning" && !frame.reducedMotion && scanline.animate) {
      scanAnimation = scanline.animate([
        { opacity: 0.65, transform: "translateX(0)" },
        { opacity: 0, transform: `translateX(${locatingLayer.clientWidth}px)` },
      ], { duration: 150, easing: "ease-out" });
    }

    if (frame.target?.confirmed && frame.target?.coords && frame.phase === "locked") {
      coordReadout.textContent = formatCoord(frame.target.coords, 5);
    }

    clearNode(reticlesContainer);
    if (frame.visibleCandidates && frame.visibleCandidates.length && typeof projectFn === "function" && !frame.reducedMotion) {
      for (const cand of frame.visibleCandidates) {
        if (!cand.coords || cand.opacity <= 0.02) continue;
        const pt = projectFn(cand.coords);
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        const ret = el(
          "div",
          { className: "locating-reticle" },
          el("span", { className: "reticle-bracket reticle-tl" }),
          el("span", { className: "reticle-bracket reticle-tr" }),
          el("span", { className: "reticle-bracket reticle-bl" }),
          el("span", { className: "reticle-bracket reticle-br" }),
          el(
            "span",
            { className: "reticle-label mono" },
            cand.name
          )
        );
        ret.style.left = `${pt.x}px`;
        ret.style.top = `${pt.y}px`;
        reticlesContainer.appendChild(ret);
      }
    }
  }

  function destroy() {
    scanAnimation?.cancel();
    for (const node of [hudTop, controls, hudBottom, locatingLayer]) {
      node.remove();
    }
  }

  return {
    updateBounds,
    updateReadout,
    setNotice,
    renderLocatingFrame,
    destroy,
  };
}
