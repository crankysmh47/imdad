/**
 * Imdad Frontend Application Entry Point.
 * Wires hash routing, API health checks, toast stack, global keyboard shortcuts,
 * and strict view teardown + request abort on navigation.
 */

import { el, clearNode, safeJsonGet, safeJsonSet } from "./core/utils.js";
import { api } from "./core/api.js";
import {
  getState,
  subscribe,
  initPreferences,
  setHealth,
  updateLang,
  toggleReducedMotion,
  dismissToast,
  pushToast,
  setSession,
} from "./core/store.js";
import { parseRoute, onRouteChange, navigate } from "./core/router.js";
import { mountLandingView } from "./views/landing-view.js";
import { mountCallerView } from "./views/caller-view.js";
import { mountCrewView } from "./views/crew-view.js";
import { mountLegalView } from "./views/legal-views.js";
import { mountDispatcherView } from "./dispatcher/dispatcher-view.js";
import { openCommandPalette, openShortcutsSheet } from "./views/command-palette.js";

const appRoot = document.getElementById("app-root");
const toastRoot = document.getElementById("toast-root");

let activeView = null;
let activeRouteName = "";
let flushingDraft = false;
let submittedDraft = null;

async function sendOfflineDraft() {
  const draft = safeJsonGet("imdad.outbox", null, "sessionStorage") || safeJsonGet("ng.outbox", null, "sessionStorage");
  if (!draft || flushingDraft || !navigator.onLine) return;
  flushingDraft = true;
  safeJsonSet("imdad.outbox", null, "sessionStorage");
  safeJsonSet("ng.outbox", null, "sessionStorage");
  try {
    const { data } = await api.createCase(draft);
    setSession("caller", { case_id: data.case_id, token: data.caller_token, isTracking: false });
    submittedDraft = { caseId: data.case_id, desk: draft.desk };
    navigate("caller", { replace: true });
  } catch {
    safeJsonSet("imdad.outbox-unconfirmed", draft, "sessionStorage");
    pushToast({ message: "Delivery could not be confirmed. Your draft is saved. Check the desk before sending again.", tone: "rust" });
  } finally {
    flushingDraft = false;
  }
}

window.addEventListener("online", sendOfflineDraft);
document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("main-content")?.focus();
});

const toastNodes = new Map();

function renderToasts() {
  if (!toastRoot) return;
  const toasts = getState().toasts;
  const active = new Set(toasts.map((item) => item.id));
  for (const [id, node] of toastNodes) {
    if (!active.has(id)) { node.remove(); toastNodes.delete(id); }
  }
  for (const item of toasts) {
    if (toastNodes.has(item.id)) continue;
    const node = el(
      "div",
      { className: `toast toast-${item.tone || "neutral"} motion-toast-in`, role: "status" },
      el("span", {}, item.message),
      el(
        "div",
        { style: "display:flex;gap:6px;align-items:center;" },
        item.actionLabel && item.onAction
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-compact btn-amber",
                onClick: () => {
                  dismissToast(item.id);
                  item.onAction();
                },
              },
              item.actionLabel
            )
          : null,
        el(
          "button",
          {
            type: "button",
            className: "underlined-action",
            style: "color:#F4F3EA;font-size:0.8rem;",
            "aria-label": "Dismiss notification",
            onClick: () => dismissToast(item.id),
          },
          "Dismiss"
        )
      )
    );
    toastNodes.set(item.id, node);
    toastRoot.appendChild(node);
  }
}

function showPalette() {
  const commands = [
    { label: "Go to Dispatcher desk", shortcut: "#dispatcher", run: () => navigate("dispatcher") },
    { label: "Go to Civilian portal", shortcut: "#caller", run: () => navigate("caller") },
    { label: "Go to Crew workspace", shortcut: "#crew", run: () => navigate("crew") },
    { label: "Go to Home", shortcut: "#", run: () => navigate("") },
    { label: "Toggle English / Urdu (RTL)", run: () => { updateLang(getState().lang === "en" ? "ur" : "en"); mountRoute(parseRoute()); } },
    { label: "Toggle Reduce motion", run: () => toggleReducedMotion() },
    { label: "Open Credits", run: () => navigate("credits") },
  ];

  if (activeRouteName === "dispatcher" && activeView?.triggerAction) {
    commands.unshift(
      { label: "Replay locating animation", run: () => activeView.triggerAction("replay_locating") },
      { label: "Fit incident and unit on map", run: () => activeView.triggerAction("fit_map") },
      { label: "Replay caller voice message", run: () => activeView.triggerAction("replay_voice") }
    );
  }
  openCommandPalette({ commands });
}

function mountRoute(routeInfo) {
  api.abortPendingNavigation();
  if (activeView && typeof activeView.destroy === "function") {
    activeView.destroy();
    activeView = null;
  }
  clearNode(appRoot);
  activeRouteName = routeInfo.route;

  if (routeInfo.route === "dispatcher") {
    activeView = mountDispatcherView(appRoot, {
      onOpenPalette: showPalette,
      onOpenShortcuts: () => openShortcutsSheet(),
    });
  } else if (routeInfo.route === "caller") {
    const submittedReport = submittedDraft;
    submittedDraft = null;
    activeView = mountCallerView(appRoot, { ...routeInfo, submittedReport });
  } else if (routeInfo.route === "crew") {
    activeView = mountCrewView(appRoot);
  } else if (routeInfo.route === "credits" || routeInfo.route === "privacy" || routeInfo.route === "terms") {
    activeView = mountLegalView(appRoot, routeInfo.route);
  } else {
    activeView = mountLandingView(appRoot);
  }
}

async function checkHealth() {
  try {
    const { data, latencyMs } = await api.health({ retries: 1 });
    setHealth({
      mode: data.mode || "fixture",
      ready: Boolean(data.ready),
      checked: true,
      online: true,
      latencyMs,
    });
  } catch {
    setHealth({ ready: false, checked: true, online: false });
  }
}

// Global shortcuts: Cmd/Ctrl+K for command palette, ? for shortcut sheet
window.addEventListener("keydown", (evt) => {
  if ((evt.metaKey || evt.ctrlKey) && evt.key.toLowerCase() === "k") {
    evt.preventDefault();
    showPalette();
    return;
  }
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (evt.key === "?" && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
    evt.preventDefault();
    openShortcutsSheet();
  }
});

initPreferences();
subscribe((_state, topic) => {
  if (topic === "toasts") renderToasts();
});

checkHealth().finally(() => {
  mountRoute(parseRoute());
  if (getState().health.ready) void sendOfflineDraft();
});

onRouteChange((routeInfo) => {
  mountRoute(routeInfo);
});
