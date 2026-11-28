/**
 * Central reactive store for Imdad.
 * Single source of truth for sessions, health, preferences, dispatcher state,
 * voice state, locating state, and transient toasts.
 */

import { safeJsonGet, safeJsonSet, safeStorageGet, safeStorageSet, uuid } from "./utils.js";
import { setLang } from "./i18n.js";

const STORAGE_KEYS = {
  lang: "imdad_lang",
  reducedMotion: "imdad_reduced_motion",
  dispatcherSession: "imdad_session_dispatcher",
  crewSession: "imdad_session_crew",
  callerSession: "imdad_session_caller",
  trackingSession: "imdad_session_tracking",
  paneWidths: "imdad_dispatcher_panes_v3",
};

for (const key of Object.values(STORAGE_KEYS)) {
  const storage = key.startsWith("imdad_session_") ? "sessionStorage" : "localStorage";
  const legacyKey = key.replace("imdad_", "ng_");
  const legacyValue = safeStorageGet(legacyKey, null, storage);
  if (legacyValue === null) continue;
  if (safeStorageGet(key, null, storage) === null) safeStorageSet(key, legacyValue, storage);
  if (safeStorageGet(key, null, storage) !== null) safeStorageSet(legacyKey, null, storage);
}

function restoreSession(role, legacyKey) {
  const key = STORAGE_KEYS[`${role}Session`];
  const current = safeJsonGet(key, null, "sessionStorage");
  const legacy = safeJsonGet(legacyKey, null, "sessionStorage");
  if (!legacy || (legacyKey === "ng.staff" && legacy.role !== role)) return current;
  const session = current || (role === "tracking" ? { ...legacy, isTracking: true } : legacy);
  safeJsonSet(key, session, "sessionStorage");
  safeJsonSet(legacyKey, null, "sessionStorage");
  return session;
}

function readInitialReducedMotion() {
  const saved = safeStorageGet(STORAGE_KEYS.reducedMotion, null);
  if (saved === "true") return true;
  if (saved === "false") return false;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

export function isManualReducedMotion() {
  return safeStorageGet(STORAGE_KEYS.reducedMotion, null) === "true";
}

const state = {
  health: { mode: "fixture", ready: false, checked: false, latencyMs: null, online: true },
  lang: safeStorageGet(STORAGE_KEYS.lang, "en") === "ur" ? "ur" : "en",
  reducedMotion: readInitialReducedMotion(),
  sessions: {
    dispatcher: restoreSession("dispatcher", "ng.staff"),
    crew: restoreSession("crew", "ng.staff"),
    caller: restoreSession("caller", "ng.caller"),
    tracking: restoreSession("tracking", "ng.tracking"),
  },
  // Dispatcher workbench state
  dispatcher: {
    cases: [],
    caseDetails: {},
    selectedCaseId: null,
    selectedUnitId: null,
    seenCaseIds: new Set(),
    newCaseIds: new Set(),
    localPins: {}, // caseId -> [lng, lat] local reference markers
    demoCallerTokens: {}, // fixture-only demo caseId -> caller_token for 60s walkthrough
    connectionStatus: "connected", // connected | reconnecting | disconnected
    lastLatencyMs: null,
    lastPollAt: null,
    conflict: null, // { message, code, action }
  },
  voice: {
    state: "idle", // idle | listening | processing | speaking | error
    errorDetail: null,
    provisionalText: "",
    finalText: "",
    highlightedPhrase: null,
    wsConnected: false,
  },
  locating: {
    active: false,
    phase: "idle", // idle | interpreting | matching | locked | unresolved
    phrase: "",
    target: null, // { name, coords, source, confidence }
  },
  toasts: [],
};

const listeners = new Set();

function emit(topic = "*") {
  for (const fn of listeners) {
    try {
      fn(state, topic);
    } catch (err) {
      console.error("Store listener error:", err);
    }
  }
}

export function getState() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function initPreferences() {
  setLang(state.lang);
  applyReducedMotionDom(state.reducedMotion);
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener("change", () => {
    state.reducedMotion = readInitialReducedMotion();
    applyReducedMotionDom(state.reducedMotion);
    emit("prefs");
  });
}

function applyReducedMotionDom(flag) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.reducedMotion = flag ? "true" : "false";
  }
}

export function updateLang(lang) {
  state.lang = setLang(lang);
  safeStorageSet(STORAGE_KEYS.lang, state.lang);
  emit("prefs");
}

export function toggleReducedMotion(force) {
  state.reducedMotion = typeof force === "boolean" ? force : !state.reducedMotion;
  safeStorageSet(STORAGE_KEYS.reducedMotion, state.reducedMotion ? "true" : "false");
  applyReducedMotionDom(state.reducedMotion);
  emit("prefs");
}


export function setHealth(patch) {
  state.health = { ...state.health, ...patch };
  emit("health");
}

export function setSession(role, sessionObj) {
  state.sessions[role] = sessionObj;
  const key = STORAGE_KEYS[`${role}Session`];
  if (key) safeJsonSet(key, sessionObj, "sessionStorage");
  if (role === "dispatcher" && !sessionObj) {
    state.dispatcher.cases = [];
    state.dispatcher.caseDetails = {};
    state.dispatcher.selectedCaseId = null;
    state.dispatcher.selectedUnitId = null;
    state.dispatcher.conflict = null;
  }
  emit("session");
}

export function patchDispatcher(patch) {
  Object.assign(state.dispatcher, patch);
  emit("dispatcher");
}

export function setCaseDetail(caseView) {
  if (!caseView || !caseView.case_id) return;
  state.dispatcher.caseDetails[caseView.case_id] = caseView;
  emit("caseDetail");
}

export function patchVoice(patch) {
  Object.assign(state.voice, patch);
  emit("voice");
}

export function patchLocating(patch) {
  Object.assign(state.locating, patch);
  emit("locating");
}

export function getSavedPaneWidths() {
  return safeJsonGet(STORAGE_KEYS.paneWidths, { left: 310, right: 340 });
}

export function savePaneWidths(widths) {
  safeJsonSet(STORAGE_KEYS.paneWidths, widths);
}

export function pushToast({ message, tone = "neutral", actionLabel = null, onAction = null, durationMs = 5000 }) {
  const id = uuid();
  const item = { id, message, tone, actionLabel, onAction };
  state.toasts = [...state.toasts.slice(-3), item];
  emit("toasts");
  if (durationMs > 0) {
    setTimeout(() => dismissToast(id), durationMs);
  }
  return id;
}

export function dismissToast(id) {
  const next = state.toasts.filter((item) => item.id !== id);
  if (next.length !== state.toasts.length) {
    state.toasts = next;
    emit("toasts");
  }
}
