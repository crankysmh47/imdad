/**
 * Global Nida-Grid Shell matching the original screenshots:
 * 1. Deep-green topbar (#163632) with 2px bottom amber rule (#E9B748):
 *    - Left: square cross/node emblem + NIDA (cream) GRID (amber) wordmark
 *    - Tabs: Civilian & Rescue Team ONLY (active tab gets bottom amber underline)
 *    - Right: outlined TRAINING DEMO badge with 5x5 amber square
 * 2. Breadcrumb + PKT mono clock row + quiet outlined language toggle + 1px hairline rule
 * 3. Footer: Nida-Grid / Twin Cities dispatch on left; underlined Privacy, Demo terms, Credits,
 *    plus quiet Reduce motion toggle on right; subtle training disclaimer beneath.
 */

import { el, formatPktClock } from "../core/utils.js";
import { logoMark } from "../core/icons.js";
import { t } from "../core/i18n.js";
import { getState, updateLang, toggleReducedMotion, subscribe } from "../core/store.js";

export function renderShell({
  activeTab = "", // "" | "civilian" | "rescue"
  breadcrumb = "",
  onLangChange = () => {},
  fluid = false,
} = {}) {
  const st = getState();

  const topbar = el(
    "header",
    { className: "site-topbar" },
    el(
      "div",
      { className: `site-topbar-inner ${fluid ? "is-fluid" : ""}`.trim() },
      el(
        "div",
        { className: "site-topbar-left" },
        el(
          "a",
          { href: "#", className: "site-brand", "aria-label": "Nida-Grid home" },
          logoMark({ size: 24 }),
          el(
            "span",
            { className: "site-wordmark" },
            el("span", { className: "word-nida" }, "NIDA"),
            " ",
            el("span", { className: "word-grid" }, "GRID")
          )
        ),
        el(
          "nav",
          { className: "site-nav", "aria-label": "Primary navigation" },
          el(
            "a",
            {
              href: "#caller",
              className: "site-nav-link",
              "aria-current": activeTab === "civilian" ? "page" : null,
            },
            t("navCivilian")
          ),
          el(
            "a",
            {
              href: "#dispatcher",
              className: "site-nav-link",
              "aria-current": activeTab === "rescue" ? "page" : null,
            },
            t("navRescueTeam")
          )
        )
      ),
      el(
        "div",
        { className: "site-topbar-right" },
        el(
          "span",
          { className: "training-demo-badge" },
          el("span", { className: "training-demo-dot", "aria-hidden": "true" }),
          el("span", {}, t("trainingBadge"))
        )
      )
    )
  );

  const clockEl = el("span", { className: "site-clock mono" }, formatPktClock());
  const clockInterval = setInterval(() => {
    if (!clockEl.isConnected) {
      clearInterval(clockInterval);
      return;
    }
    clockEl.textContent = formatPktClock();
  }, 15000);

  const langBtn = el(
    "button",
    {
      type: "button",
      className: "subbar-lang-btn",
      "aria-label": st.lang === "en" ? "Switch to Urdu" : "Switch to English",
      onClick: () => {
        updateLang(getState().lang === "en" ? "ur" : "en");
        onLangChange();
      },
    },
    t("langToggle")
  );

  const subbar = el(
    "div",
    { className: `site-subbar ${fluid ? "is-fluid" : ""}`.trim() },
    el("div", { className: "site-breadcrumb" }, breadcrumb),
    el("div", { className: "site-subbar-right" }, clockEl, langBtn)
  );

  const motionBtn = el(
    "button",
    {
      type: "button",
      className: "underlined-action footer-motion-btn",
      "aria-pressed": st.reducedMotion ? "true" : "false",
      onClick: () => {
        toggleReducedMotion();

      },
    },
    st.reducedMotion ? `${t("reduceMotion")}: On` : `${t("reduceMotion")}: Off`
  );

  const updateMotion = () => {
    const reduced = getState().reducedMotion;
    motionBtn.setAttribute("aria-pressed", String(reduced));
    motionBtn.textContent = reduced ? t("reduceMotionOn") : t("reduceMotion");
  };
  const unsubscribe = subscribe((_state, topic) => { if (topic === "prefs") updateMotion(); });
  updateMotion();

  const theme = el("select", {
    className: "shell-theme", "aria-label": t("theme"),
    onChange: (event) => {
      document.documentElement.dataset.theme = event.target.value;
      try { localStorage.setItem("ng_theme", event.target.value); } catch {}
    },
  }, ...["system", "light", "dark"].map((value) => el("option", { value }, t("theme" + value[0].toUpperCase() + value.slice(1)))));
  theme.value = document.documentElement.dataset.theme || "system";

  const footer = el(
    "footer",
    { className: `site-footer ${fluid ? "is-fluid" : ""}`.trim() },
    el(
      "div",
      { className: "site-footer-row" },
      el("span", {}, "Nida-Grid  /  Twin Cities dispatch"),
      el(
        "div",
        { className: "site-footer-links" },
        el("label", {}, t("theme"), " ", theme),
        motionBtn,
        el("a", { href: "#privacy", className: "underlined-action" }, t("navPrivacy")),
        el("a", { href: "#terms", className: "underlined-action" }, t("navTerms")),
        el("a", { href: "#credits", className: "underlined-action" }, t("navCredits"))
      )
    ),
    el("div", { className: "site-footer-note" }, t("trainingDisclaimer"))
  );

  return {
    topbar,
    subbar,
    footer,
    destroy() {
      clearInterval(clockInterval);
      unsubscribe();
    },
  };
}
