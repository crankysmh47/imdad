/**
 * Shared light-theme header/footer + Landing View (#) for Nida-Grid.
 */

import { el, clearNode } from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t } from "../core/i18n.js";
import { getState, updateLang, toggleReducedMotion } from "../core/store.js";
import { navigate } from "../core/router.js";
import { runSixtySecondDemo } from "../demo/walkthrough.js";

export function renderSharedHeader(activeRoute, onRerender) {
  const st = getState();
  const modeLabel = !st.health.online
    ? t("modeOffline")
    : st.health.mode === "live"
    ? t("modeLive")
    : t("modeFixture");

  const navItems = [
    ["caller", t("navCaller")],
    ["dispatcher", t("navDispatcher")],
    ["crew", t("navCrew")],
    ["credits", t("navCredits")],
  ];

  const ribbon = el(
    "div",
    { className: "demo-ribbon" },
    el("span", {}, t("trainingBanner")),
    el("span", { className: "mono" }, modeLabel)
  );

  const header = el(
    "header",
    { className: "app-header" },
    el(
      "div",
      { className: "app-header-inner" },
      el("a", { href: "#", className: "brand-link" }, icon("logo", { size: 22 }), t("appName")),
      el(
        "nav",
        { className: "app-nav", "aria-label": "Primary navigation" },
        ...navItems.map(([route, label]) =>
          el(
            "a",
            {
              href: `#${route}`,
              className: "nav-link",
              "aria-current": activeRoute === route ? "page" : null,
            },
            label
          )
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            style: "color:#ECE8DD;border-color:rgba(236,232,221,0.28);",
            onClick: () => {
              toggleReducedMotion();
              if (onRerender) onRerender();
            },
          },
          st.reducedMotion ? t("reduceMotionOn") : t("reduceMotion")
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-primary",
            onClick: () => {
              updateLang(st.lang === "en" ? "ur" : "en");
              if (onRerender) onRerender();
            },
          },
          t("langToggle")
        )
      )
    )
  );

  const emergencyBar = el(
    "a",
    { className: "emergency-strip", href: "tel:1122" },
    icon("phone", { size: 16 }),
    el("span", {}, t("call1122"))
  );

  const wrap = document.createDocumentFragment();
  wrap.append(ribbon, header, emergencyBar);
  return wrap;
}

export function renderSharedFooter() {
  return el(
    "footer",
    { className: "app-footer" },
    el(
      "div",
      { className: "app-footer-inner" },
      el("span", {}, "Nida-Grid Training Prototype (Rawalpindi & Islamabad)"),
      el(
        "div",
        { style: "display:flex;gap:16px;flex-wrap:wrap;" },
        el("a", { href: "#credits" }, t("navCredits")),
        el("a", { href: "#privacy" }, t("navPrivacy")),
        el("a", { href: "#terms" }, t("navTerms"))
      )
    )
  );
}

export function mountLandingView(container) {
  function draw() {
    clearNode(container);
    const st = getState();

    const demoBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-primary",
        onClick: async () => {
          demoBtn.disabled = true;
          try {
            if (st.health.mode === "fixture") {
              await runSixtySecondDemo();
            }
            navigate("dispatcher");
          } catch {
            navigate("dispatcher");
          } finally {
            demoBtn.disabled = false;
          }
        },
      },
      icon("play", { size: 16 }),
      t("runDemo60")
    );

    const hero = el(
      "section",
      { className: "hero-block" },
      el(
        "div",
        { style: "display:flex;flex-direction:column;gap:14px;" },
        el("span", { className: "chip chip-amber", style: "width:fit-content;" }, "TRAINING DEMO"),
        el("h1", { className: "display-title", style: "margin:0;font-size:2.2rem;" }, t("landingTitle")),
        el("p", { style: "margin:0;color:var(--ink-1);max-width:56ch;" }, t("landingLead")),
        el(
          "div",
          { style: "display:flex;flex-wrap:wrap;gap:10px;padding-top:4px;" },
          demoBtn,
          el("a", { href: "#caller", className: "btn" }, t("openCaller")),
          el("a", { href: "#dispatcher", className: "btn" }, t("openDispatcher"))
        )
      ),
      el(
        "div",
        { className: "surface-sub", style: "display:flex;flex-direction:column;gap:8px;justify-content:center;" },
        el("div", { className: "display-title", style: "font-size:1rem;color:var(--ink-1);" }, "FAIZABAD DEMO PHRASE"),
        el("div", { className: "urdu-transcript", dir: "rtl", lang: "ur", style: "font-size:1.15rem;" }, "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔"),
        el("div", { style: "font-size:12px;color:var(--ink-2);" }, "Fixture passcode: ", el("bdi", { className: "mono" }, "fixture"), " | Desks: ", el("bdi", { className: "mono" }, "rawalpindi, islamabad"))
      )
    );

    const roles = el(
      "section",
      { className: "role-list", "aria-label": "Role views" },
      el(
        "div",
        { className: "role-row" },
        el("div", {}, el("h2", { className: "display-title", style: "margin:0 0 4px;font-size:1.25rem;" }, t("navCaller")), el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, t("roleCallerDesc"))),
        el("a", { href: "#caller", className: "btn" }, t("openCaller"))
      ),
      el(
        "div",
        { className: "role-row" },
        el("div", {}, el("h2", { className: "display-title", style: "margin:0 0 4px;font-size:1.25rem;" }, t("navDispatcher")), el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, t("roleDispatcherDesc"))),
        el("a", { href: "#dispatcher", className: "btn btn-primary" }, t("openDispatcher"))
      ),
      el(
        "div",
        { className: "role-row" },
        el("div", {}, el("h2", { className: "display-title", style: "margin:0 0 4px;font-size:1.25rem;" }, t("navCrew")), el("p", { style: "margin:0;font-size:14px;color:var(--ink-1);" }, t("roleCrewDesc"))),
        el("a", { href: "#crew", className: "btn" }, t("openCrew"))
      )
    );

    const main = el("main", { className: "page-shell", id: "main-content", tabindex: "-1" }, hero, roles);
    container.append(renderSharedHeader("", draw), main, renderSharedFooter());
  }

  draw();
  return { destroy() {} };
}
