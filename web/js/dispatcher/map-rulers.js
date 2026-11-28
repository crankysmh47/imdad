/**
 * Shared map chrome: coordinate ticks & live grid labels along all four edges,
 * architectural registration corners, metric scale bar, cursor coordinate readout,
 * custom accessible control cluster, and locating overlay (scan line + candidate reticles).
 * Shared cleanly between the 3D MapLibre map and the 2D Leaflet fallback.
 */

import { el, clearNode, formatCoord } from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t } from "../core/i18n.js";

export function createMapChrome({
  stageEl,
  onZoomIn = () => {},
  onZoomOut = () => {},
  onResetNorth = () => {},
  onToggle3d = () => {},
  onFitBounds = () => {},
  onSkipLocating = () => {},
  is3dActive = () => true,
} = {}) {
  // Top / bottom / left / right coordinate rulers
  const rulerTop = el("div", { className: "map-ruler-top", "aria-hidden": "true" });
  const rulerBottom = el("div", { className: "map-ruler-bottom", "aria-hidden": "true" });
  const rulerLeft = el("div", { className: "map-ruler-left", "aria-hidden": "true" });
  const rulerRight = el("div", { className: "map-ruler-right", "aria-hidden": "true" });

  // Four hairline registration corners
  const corners = [
    el("span", { className: "map-corner map-corner-tl", "aria-hidden": "true" }),
    el("span", { className: "map-corner map-corner-tr", "aria-hidden": "true" }),
    el("span", { className: "map-corner map-corner-bl", "aria-hidden": "true" }),
    el("span", { className: "map-corner map-corner-br", "aria-hidden": "true" }),
  ];

  // Top-left HUD (locating chip + subtle fallback/DEM notices + aria-live)
  const locatingLive = el("div", { className: "sr-only", "aria-live": "polite", "aria-atomic": "true" });
  const locatingChip = el("div", { className: "map-status-chip is-locating hidden" });
  const noticeChip = el("div", { className: "map-status-chip hidden" });
  const hudTop = el("div", { className: "map-hud-top" }, locatingLive, locatingChip, noticeChip);

  // Right custom map control cluster (>=44px keyboard-accessible buttons)
  const btn3d = el(
    "button",
    {
      type: "button",
      className: "map-ctrl-btn",
      "aria-label": t("mapToggle3d"),
      "aria-pressed": is3dActive() ? "true" : "false",
      title: t("mapToggle3d"),
      onClick: onToggle3d,
    },
    is3dActive() ? "3D" : "2D"
  );

  const controls = el(
    "div",
    { className: "map-controls", role: "group", "aria-label": "Map controls" },
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapZoomIn"), title: t("mapZoomIn"), onClick: onZoomIn }, icon("plus", { size: 16 })),
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapZoomOut"), title: t("mapZoomOut"), onClick: onZoomOut }, icon("minus", { size: 16 })),
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapResetNorth"), title: t("mapResetNorth"), onClick: onResetNorth }, icon("compass", { size: 16 })),
    btn3d,
    el("button", { type: "button", className: "map-ctrl-btn", "aria-label": t("mapFitBounds"), title: t("mapFitBounds"), onClick: onFitBounds }, icon("fitBounds", { size: 16 }))
  );

  // Bottom legend + scale bar + coordinate readout
  const legend = el(
    "div",
    { className: "map-legend" },
    el("span", { className: "legend-item" }, el("span", { className: "legend-swatch legend-swatch-scene" }), t("legendScene")),
    el("span", { className: "legend-item" }, el("span", { className: "legend-swatch legend-swatch-witness" }), t("legendWitness")),
    el("span", { className: "legend-item" }, el("span", { className: "legend-swatch legend-swatch-avail" }), t("legendAvailable")),
    el("span", { className: "legend-item" }, el("span", { className: "legend-swatch legend-swatch-busy" }), t("legendBusy")),
    el("span", { className: "legend-item" }, el("span", { className: "legend-swatch legend-swatch-rec" }), t("legendSelected"))
  );

  const scaleLine = el("span", { className: "map-scale-line" });
  const scaleText = el("span", { className: "mono" }, "1 km");
  const coordReadout = el("span", { className: "mono" }, "33.66444N, 73.08694E");
  const readout = el(
    "div",
    { className: "map-readout" },
    el("span", { className: "map-scale-bar" }, scaleLine, scaleText),
    coordReadout
  );

  const hudBottom = el("div", { className: "map-hud-bottom" }, legend, readout);

  // Locating choreography overlay layer (scanline + candidate corner-bracket reticles)
  const scanline = el("div", { className: "locating-scanline" });
  const reticlesContainer = el("div", {});
  const locatingLayer = el("div", { className: "locating-layer" }, scanline, reticlesContainer);

  stageEl.append(rulerTop, rulerBottom, rulerLeft, rulerRight, ...corners, hudTop, controls, hudBottom, locatingLayer);

  function updateBounds({ west, east, south, north, zoom = 12 }) {
    if (!Number.isFinite(west) || !Number.isFinite(east) || !Number.isFinite(south) || !Number.isFinite(north)) return;
    const hSteps = 5;
    const vSteps = 4;
    clearNode(rulerTop);
    clearNode(rulerBottom);
    for (let i = 0; i < hSteps; i++) {
      const lng = west + ((east - west) * i) / (hSteps - 1);
      const txt = `${lng.toFixed(3)}E`;
      rulerTop.appendChild(el("span", {}, txt));
      rulerBottom.appendChild(el("span", {}, txt));
    }
    clearNode(rulerLeft);
    clearNode(rulerRight);
    for (let i = 0; i < vSteps; i++) {
      const lat = north - ((north - south) * i) / (vSteps - 1);
      const txt = `${lat.toFixed(3)}N`;
      rulerLeft.appendChild(el("span", { className: "map-ruler-tick-v" }, txt));
      rulerRight.appendChild(el("span", { className: "map-ruler-tick-v" }, txt));
    }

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

  function set3dButtonState(active, disabled = false) {
    btn3d.textContent = active ? "3D" : "2D";
    btn3d.setAttribute("aria-pressed", active ? "true" : "false");
    btn3d.disabled = disabled;
  }

  function renderLocatingFrame(frame, projectFn) {
    if (!frame || frame.phase === "idle") {
      locatingChip.classList.add("hidden");
      scanline.style.opacity = "0";
      clearNode(reticlesContainer);
      return;
    }

    // Status chip + polite aria-live announcement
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
        ? `${t("locatingLocked")}: ${frame.target?.name || formatCoord(frame.target?.coords)}`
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

    // Scanline sweep during scanning phase
    if (frame.phase === "scanning" && !frame.reducedMotion) {
      const w = locatingLayer.clientWidth || 600;
      scanline.style.opacity = "0.85";
      scanline.style.transform = `translateX(${Math.round(frame.scanProgress * w)}px)`;
    } else {
      scanline.style.opacity = "0";
    }

    // Rolling coordinate decode during matching/converging
    if ((frame.phase === "scanning" || frame.phase === "matching") && frame.target?.coords && !frame.reducedMotion) {
      const [tlng, tlat] = frame.target.coords;
      const jitter = (1 - frame.progress) * 0.04;
      const rLat = tlat + Math.sin(frame.elapsed * 0.04) * jitter;
      const rLng = tlng + Math.cos(frame.elapsed * 0.03) * jitter;
      coordReadout.textContent = `${rLat.toFixed(5)}N, ${rLng.toFixed(5)}E`;
    } else if (frame.target?.coords && (frame.phase === "converging" || frame.phase === "locked")) {
      coordReadout.textContent = formatCoord(frame.target.coords, 5);
    }

    // Candidate corner-bracket reticles
    clearNode(reticlesContainer);
    if (frame.visibleCandidates && frame.visibleCandidates.length && typeof projectFn === "function" && !frame.reducedMotion) {
      const scale = frame.phase === "converging" ? Math.max(0.55, 1.25 - frame.convergeProgress * 0.65) : 1;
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
            cand.confidence != null ? `${cand.name} ${Math.round(cand.confidence * 100)}%` : cand.name
          )
        );
        ret.style.left = `${pt.x - 24}px`;
        ret.style.top = `${pt.y - 20}px`;
        ret.style.opacity = String(cand.opacity);
        ret.style.transform = `scale(${scale.toFixed(3)})`;
        reticlesContainer.appendChild(ret);
      }
    }
  }

  function destroy() {
    for (const node of [rulerTop, rulerBottom, rulerLeft, rulerRight, ...corners, hudTop, controls, hudBottom, locatingLayer]) {
      node.remove();
    }
  }

  return {
    updateBounds,
    updateReadout,
    setNotice,
    set3dButtonState,
    renderLocatingFrame,
    destroy,
  };
}
