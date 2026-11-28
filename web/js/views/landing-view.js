/**
 * Restored Landing View ("Imdad") matching the original split screenshot:
 * - Sentence-case heading "Imdad" + subtitle
 * - One soft-amber "Run the 60-second demo" button directly under subtitle (+ inline plain status line)
 * - Left stacked deep-green blocks ("Rescue Team" #21463E + "Civilian" #163631)
 * - Right large muted Twin Cities map with "Rawalpindi / Islamabad · © OpenStreetMap · OpenFreeMap" strip
 */

import { el, clearNode } from "../core/utils.js";
import { t } from "../core/i18n.js";
import { getState, patchDispatcher } from "../core/store.js";
import { navigate } from "../core/router.js";
import { initBrandLeafletMap } from "../core/brand-map-2d.js";
import { runSixtySecondDemo } from "../demo/walkthrough.js";
import { renderShell } from "./shell.js";

export function mountLandingView(container) {
  let destroyed = false;
  let shellHandle = null;
  let mapHandle = null;

  function teardown() {
    if (mapHandle) {
      mapHandle.destroy();
      mapHandle = null;
    }
    if (shellHandle) {
      shellHandle.destroy();
      shellHandle = null;
    }
  }

  function draw() {
    teardown();
    clearNode(container);

    const st = getState();
    shellHandle = renderShell({
      activeTab: "",
      breadcrumb: t("bcLanding"),
      onLangChange: draw,
      onMotionChange: draw,
    });

    const demoStatusEl = el("span", { className: "landing-demo-status", role: "status", "aria-live": "polite" }, "");
    const demoBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-amber",
        hidden: st.health.mode !== "fixture",
        onClick: async () => {
          demoBtn.disabled = true;
          try {
            if (st.health.mode === "fixture") {
              const demo = await runSixtySecondDemo({
                onStepNotice: (msg) => {
                  demoStatusEl.textContent = `Demo data: ${msg}`;
                },
              });
              if (destroyed) return;
              patchDispatcher({ selectedCaseId: demo.case_id, selectedUnitId: null, conflict: null });
            }
            if (!destroyed) navigate("dispatcher");
          } catch {
            if (!destroyed) navigate("dispatcher");
          } finally {
            demoBtn.disabled = false;
          }
        },
      },
      t("runDemo60")
    );

    const head = el(
      "div",
      { className: "landing-head" },
      el("h1", { className: "page-title page-title-hero" }, t("landingTitle")),
      el("p", { className: "page-subtitle" }, t("landingLead")),
      st.health.mode === "fixture" && st.health.ready
        ? el("div", { className: "landing-demo-row" }, demoBtn, demoStatusEl)
        : null
    );

    const leftStack = el(
      "div",
      { className: "landing-left-stack" },
      el(
        "section",
        { className: "landing-block landing-block-rescue", "aria-label": t("landingRescueTitle") },
        el("h2", { className: "landing-block-title" }, t("landingRescueTitle")),
        el("p", { className: "landing-block-desc" }, t("landingRescueDesc")),
        el("a", { href: "#dispatcher", className: "landing-block-link" }, t("landingRescueLink"))
      ),
      el(
        "section",
        { className: "landing-block landing-block-civilian", "aria-label": t("landingCivilianTitle") },
        el("h2", { className: "landing-block-title" }, t("landingCivilianTitle")),
        el("p", { className: "landing-block-desc" }, t("landingCivilianDesc")),
        el("a", { href: "#caller", className: "landing-block-link" }, t("landingCivilianLink"))
      )
    );

    const mapCanvas = el("div", { className: "landing-map-canvas", "aria-label": "Twin Cities map" });
    const mapWrap = el(
      "div",
      { className: "landing-map-wrap" },
      mapCanvas,
      el(
        "div",
        { className: "landing-map-attr" },
        "Rawalpindi / Islamabad · ",
        el("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "© OpenStreetMap"),
        " · ",
        el("a", { href: "https://openfreemap.org", target: "_blank", rel: "noopener" }, "OpenFreeMap")
      )
    );

    const split = el("div", { className: "landing-split" }, leftStack, mapWrap);
    const main = el("main", { className: "page-container", id: "main-content", tabindex: "-1" }, head, split);

    container.append(shellHandle.topbar, shellHandle.subbar, main, shellHandle.footer);

    mapHandle = initBrandLeafletMap(mapCanvas, {
      center: [33.662, 73.065],
      zoom: 11.4,
      zoomControl: false,
      scaleControl: false,
      attributionControl: false,
      interactive: true,
    });
  }

  draw();

  return {
    destroy() {
      destroyed = true;
      teardown();
    },
  };
}
