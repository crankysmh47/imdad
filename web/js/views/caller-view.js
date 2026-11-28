/**
 * Caller Intake & Live Tracker View (#caller and /?track=...&case=...#caller).
 * Covers Milestone 1 (intake, SVG incident tiles radiogroup, desk auto-suggest + override,
 * Leaflet 2D map scene/witness pins, validation, double-submit protection, Urdu RTL)
 * and Milestone 3 (live tracker timeline, ETA, route map, simulated WhatsApp preview,
 * caller voice PTT + reconnect prompt, refresh persistence).
 */

import {
  el,
  clearNode,
  bdiMono,
  formatHumanCaseId,
  formatCoord,
  formatEta,
  formatTimestamp,
  suggestDeskFromPin,
  buildSimulatedRoute,
  uuid,
} from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t, tStatus } from "../core/i18n.js";
import { api } from "../core/api.js";
import { getState, setSession, pushToast } from "../core/store.js";
import { renderSharedHeader, renderSharedFooter } from "./landing-view.js";
import { createAudioCapture } from "../audio/audio-capture.js";
import { createAudioPlayback } from "../audio/audio-playback.js";
import { createVoiceClient } from "../audio/voice-client.js";

const SAMPLE_FAIZABAD_TEXT = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";
const SAMPLE_FAIZABAD_PIN = [73.08694, 33.66444];

const TIMELINE_STEPS = ["received", "under_review", "assigned", "en_route", "arrived"];

export function mountCallerView(container, routeInfo = {}) {
  let destroyed = false;
  let map = null;
  let sceneMarker = null;
  let witnessMarker = null;
  let routeGroup = null;
  let pollTimer = null;

  // Intake form state
  let incidentType = "crash";
  let desk = "rawalpindi";
  let manualDeskOverride = false;
  let detailsText = "";
  let scenePin = null;
  let witnessPin = null;
  let pinMode = "scene"; // scene | witness
  let submitting = false;
  let formError = "";

  // Tracker / Voice state
  let activeCaseView = null;
  let voiceConnected = false;
  let voiceListening = false;
  const capture = createAudioCapture();
  const playback = createAudioPlayback();
  const voiceClient = createVoiceClient({
    onReady: () => {
      voiceConnected = true;
      if (!destroyed) renderTrackerSection();
    },
    onAudio: (buf) => {
      if (!capture.isActive()) playback.enqueuePcm(buf);
    },
    onError: (detail) => {
      pushToast({ message: detail || t("voiceErrSocket"), tone: "rust" });
    },
    onStatus: (st) => {
      voiceConnected = st === "ready";
      if (!destroyed) renderTrackerSection();
    },
  });

  // Check if opened via scoped tracking link: /?track=...&case=...#caller
  const isTrackingLink = Boolean(routeInfo.track && routeInfo.caseId);
  if (isTrackingLink) {
    setSession("caller", { case_id: routeInfo.caseId, token: routeInfo.track, isTracking: true });
  }

  let trackerMountEl = null;

  function cleanupMap() {
    if (map) {
      map.off();
      map.remove();
      map = null;
    }
    sceneMarker = null;
    witnessMarker = null;
    routeGroup = null;
  }

  function cleanupPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function initLeafletMap(mapEl, { interactive = true, center = [33.66444, 73.08694], zoom = 12 } = {}) {
    cleanupMap();
    const L = window.L;
    if (!L || !mapEl) return;
    map = L.map(mapEl, { center, zoom, minZoom: 10, maxZoom: 18 });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
    }).addTo(map);
    routeGroup = L.layerGroup().addTo(map);

    if (interactive) {
      map.on("click", (evt) => {
        const pt = [Number(evt.latlng.lng.toFixed(5)), Number(evt.latlng.lat.toFixed(5))];
        if (pinMode === "witness") {
          witnessPin = pt;
          pinMode = "scene";
        } else {
          scenePin = pt;
          if (!manualDeskOverride) {
            desk = suggestDeskFromPin(pt);
          }
        }
        syncIntakeMapMarkers();
        syncIntakeReadouts();
      });
    }
    setTimeout(() => map && map.invalidateSize(false), 60);
  }

  function makeSimplePinIcon(color, border = "#11221B") {
    const L = window.L;
    return L.divIcon({
      className: "",
      html: `<div style="width:18px;height:18px;border-radius:50%;background:${color};border:2px solid ${border};"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
  }

  function syncIntakeMapMarkers() {
    if (!map || !window.L) return;
    if (sceneMarker) {
      map.removeLayer(sceneMarker);
      sceneMarker = null;
    }
    if (witnessMarker) {
      map.removeLayer(witnessMarker);
      witnessMarker = null;
    }
    if (scenePin) {
      sceneMarker = window.L.marker([scenePin[1], scenePin[0]], { icon: makeSimplePinIcon("#B53827", "#F5F2EA") }).addTo(map);
    }
    if (witnessPin) {
      witnessMarker = window.L.marker([witnessPin[1], witnessPin[0]], { icon: makeSimplePinIcon("#ECE8DD", "#11221B") }).addTo(map);
    }
  }

  let sceneReadoutEl = null;
  let witnessReadoutEl = null;
  let deskSelectEl = null;

  function syncIntakeReadouts() {
    if (sceneReadoutEl) sceneReadoutEl.textContent = scenePin ? formatCoord(scenePin, 5) : t("pinNotSet");
    if (witnessReadoutEl) witnessReadoutEl.textContent = witnessPin ? formatCoord(witnessPin, 5) : "--";
    if (deskSelectEl) deskSelectEl.value = desk;
  }

  function renderIntake() {
    cleanupPoll();
    voiceClient.disconnect();
    clearNode(container);

    const tileOptions = [
      { id: "crash", label: t("typeCrash"), iconName: "crash" },
      { id: "fire", label: t("typeFire"), iconName: "fire" },
      { id: "medical", label: t("typeMedical"), iconName: "medical" },
      { id: "other", label: t("typeOther"), iconName: "other" },
    ];

    const radioButtons = [];
    const selectTile = (id, focus = false) => {
      incidentType = id;
      radioButtons.forEach(({ id: rid, btn }) => {
        const checked = rid === id;
        btn.setAttribute("aria-checked", checked ? "true" : "false");
        btn.tabIndex = checked ? 0 : -1;
        if (checked && focus) btn.focus();
      });
    };

    const radioGroup = el(
      "div",
      { className: "incident-radiogroup", role: "radiogroup", "aria-label": t("incidentTypeLabel") },
      ...tileOptions.map((opt, idx) => {
        const btn = el(
          "button",
          {
            type: "button",
            role: "radio",
            className: "incident-tile",
            "aria-checked": incidentType === opt.id ? "true" : "false",
            tabindex: incidentType === opt.id ? "0" : "-1",
            onClick: () => selectTile(opt.id),
            onKeydown: (evt) => {
              if (evt.key === "ArrowRight" || evt.key === "ArrowDown") {
                evt.preventDefault();
                selectTile(tileOptions[(idx + 1) % tileOptions.length].id, true);
              } else if (evt.key === "ArrowLeft" || evt.key === "ArrowUp") {
                evt.preventDefault();
                selectTile(tileOptions[(idx - 1 + tileOptions.length) % tileOptions.length].id, true);
              }
            },
          },
          icon(opt.iconName, { size: 22 }),
          el("span", {}, opt.label)
        );
        radioButtons.push({ id: opt.id, btn });
        return btn;
      })
    );

    deskSelectEl = el(
      "select",
      {
        className: "select",
        id: "caller-desk-select",
        value: desk,
        onChange: (e) => {
          desk = e.target.value;
          manualDeskOverride = true;
        },
      },
      el("option", { value: "rawalpindi" }, t("deskRawalpindi")),
      el("option", { value: "islamabad" }, t("deskIslamabad"))
    );

    const textInput = el("textarea", {
      className: "textarea urdu-copy",
      id: "caller-details-input",
      dir: "auto",
      rows: "3",
      value: detailsText,
      placeholder: t("detailsPlaceholder"),
      onInput: (e) => {
        detailsText = e.target.value;
      },
    });

    const errBanner = el("div", { className: `notice notice-rust ${formError ? "" : "hidden"}`, role: "alert" }, formError);

    const submitBtn = el(
      "button",
      { type: "submit", className: "btn btn-primary", style: "width:100%;", disabled: submitting },
      submitting ? t("submitting") : t("submitReport")
    );

    const sampleBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-ghost",
        onClick: () => {
          incidentType = "crash";
          selectTile("crash");
          detailsText = SAMPLE_FAIZABAD_TEXT;
          textInput.value = detailsText;
          scenePin = [...SAMPLE_FAIZABAD_PIN];
          desk = "rawalpindi";
          manualDeskOverride = false;
          syncIntakeMapMarkers();
          syncIntakeReadouts();
          if (map) map.setView([scenePin[1], scenePin[0]], 14);
        },
      },
      t("useSampleCrash")
    );

    const form = el(
      "form",
      {
        className: "surface-panel",
        style: "display:flex;flex-direction:column;gap:16px;",
        onSubmit: async (evt) => {
          evt.preventDefault();
          if (submitting) return;
          formError = "";
          errBanner.classList.add("hidden");

          const cleanText = detailsText.trim();
          if (!scenePin && !cleanText) {
            formError = t("validationNeedPinOrText");
            errBanner.textContent = formError;
            errBanner.classList.remove("hidden");
            return;
          }

          // Preserve exact Urdu text for server parser; prepend type tag only if user typed English/other without keyword
          let finalText = cleanText || null;
          if (!finalText && incidentType) {
            finalText = incidentType === "crash" ? "Road crash reported" : incidentType === "fire" ? "Fire reported" : incidentType === "medical" ? "Medical emergency reported" : "Incident reported";
          }

          submitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = t("submitting");

          try {
            const { data } = await api.createCase({
              desk,
              pin: scenePin,
              witness_pin: witnessPin,
              text: finalText,
            });
            setSession("caller", { case_id: data.case_id, token: data.caller_token, isTracking: false });
            pushToast({ message: `Training case ${formatHumanCaseId(data.case_id, desk)} received.`, tone: "safe" });
            renderTrackerShell();
          } catch (err) {
            formError = err.detail || err.message;
            errBanner.textContent = formError;
            errBanner.classList.remove("hidden");
          } finally {
            submitting = false;
            submitBtn.disabled = false;
            submitBtn.textContent = t("submitReport");
          }
        },
      },
      el("div", { className: "chip chip-amber", style: "width:fit-content;" }, t("callerTrainingNote")),
      el("h1", { className: "display-title", style: "margin:0;font-size:1.75rem;" }, t("callerTitle")),
      errBanner,
      el("div", { className: "field" }, el("span", { className: "field-label" }, t("incidentTypeLabel")), radioGroup),
      el(
        "label",
        { className: "field" },
        el("span", { className: "field-label" }, t("deskLabel")),
        deskSelectEl,
        el("span", { className: "field-hint" }, t("deskAutoHint"))
      ),
      el("label", { className: "field" }, el("span", { className: "field-label" }, t("detailsLabel")), textInput),
      el("div", { style: "display:flex;flex-wrap:wrap;gap:8px;" }, submitBtn, sampleBtn)
    );

    // Map card for scene + witness pins
    const mapBox = el("div", { className: "caller-map-box", role: "region", "aria-label": t("scenePinLabel") });
    sceneReadoutEl = el("span", { className: "mono" }, scenePin ? formatCoord(scenePin, 5) : t("pinNotSet"));
    witnessReadoutEl = el("span", { className: "mono" }, witnessPin ? formatCoord(witnessPin, 5) : "--");

    const mapPanel = el(
      "div",
      { className: "surface-panel", style: "display:flex;flex-direction:column;gap:12px;" },
      el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
        el("strong", {}, t("scenePinLabel")),
        sceneReadoutEl
      ),
      el("div", { className: "field-hint" }, t("scenePinHint")),
      mapBox,
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;" },
        el(
          "div",
          { style: "display:flex;flex-wrap:wrap;gap:8px;" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-compact",
              onClick: () => {
                pinMode = "witness";
                pushToast({ message: "Tap the map to mark your witness position.", tone: "amber" });
              },
            },
            icon("witness", { size: 15 }),
            t("useWitnessBtn")
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-compact btn-ghost",
              onClick: () => {
                if (!navigator.geolocation) {
                  pushToast({ message: "Geolocation is unavailable in this browser.", tone: "amber" });
                  return;
                }
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    witnessPin = [Number(pos.coords.longitude.toFixed(5)), Number(pos.coords.latitude.toFixed(5))];
                    syncIntakeMapMarkers();
                    syncIntakeReadouts();
                    pushToast({ message: "Witness position set from device GPS.", tone: "safe" });
                  },
                  () => pushToast({ message: "Location permission denied. You can still place pins on the map.", tone: "amber" }),
                  { timeout: 6000 }
                );
              },
            },
            t("useGpsBtn")
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-compact btn-ghost",
              onClick: () => {
                witnessPin = null;
                syncIntakeMapMarkers();
                syncIntakeReadouts();
              },
            },
            t("clearWitnessBtn")
          )
        ),
        el("div", { style: "font-size:12px;color:var(--ink-2);" }, `${t("witnessPinLabel")}: `, witnessReadoutEl)
      )
    );

    const main = el("main", { className: "page-shell", id: "main-content", tabindex: "-1" }, el("div", { className: "caller-grid" }, form, mapPanel));
    container.append(renderSharedHeader("caller", () => renderCurrent()), main, renderSharedFooter());

    initLeafletMap(mapBox, { interactive: true });
    syncIntakeMapMarkers();
  }

  function renderTrackerShell() {
    clearNode(container);
    const mapBox = el("div", { className: "caller-map-box", style: "height:320px;" });
    trackerMountEl = el("div", { style: "display:flex;flex-direction:column;gap:16px;" });

    const main = el(
      "main",
      { className: "page-shell page-shell-narrow", id: "main-content", tabindex: "-1", style: "display:flex;flex-direction:column;gap:16px;" },
      trackerMountEl,
      el("div", { className: "surface-panel" }, mapBox)
    );
    container.append(renderSharedHeader("caller", () => renderCurrent()), main, renderSharedFooter());

    initLeafletMap(mapBox, { interactive: false });
    pollTracker();
    cleanupPoll();
    pollTimer = setInterval(pollTracker, 1500);
  }

  async function pollTracker() {
    const sess = getState().sessions.caller;
    if (!sess || !sess.case_id || !sess.token || destroyed) return;
    try {
      const { data } = await api.getCase(sess.case_id, sess.token);
      if (destroyed) return;
      activeCaseView = data;
      renderTrackerSection();
      updateTrackerMap(data);
    } catch (err) {
      if (destroyed || err?.code === "ABORTED") return;
      if (err?.status === 401 || err?.status === 403) {
        cleanupPoll();
        clearNode(trackerMountEl);
        trackerMountEl.appendChild(
          el(
            "div",
            { className: "notice notice-rust", role: "alert" },
            el("span", {}, err.detail || "Tracking link expired or invalid."),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-compact",
                onClick: () => {
                  setSession("caller", null);
                  renderIntake();
                },
              },
              t("startNewReport")
            )
          )
        );
      }
    }
  }

  function updateTrackerMap(cv) {
    if (!map || !window.L || !cv) return;
    if (routeGroup) routeGroup.clearLayers();
    const pts = [];

    if (Array.isArray(cv.pin)) {
      window.L.marker([cv.pin[1], cv.pin[0]], { icon: makeSimplePinIcon("#B53827", "#F5F2EA") }).addTo(routeGroup);
      pts.push([cv.pin[1], cv.pin[0]]);
    }
    if (Array.isArray(cv.witness_pin)) {
      window.L.marker([cv.witness_pin[1], cv.witness_pin[0]], { icon: makeSimplePinIcon("#ECE8DD", "#11221B") }).addTo(routeGroup);
      pts.push([cv.witness_pin[1], cv.witness_pin[0]]);
    }
    for (const a of cv.assignments || []) {
      if (Array.isArray(a.start)) {
        window.L.marker([a.start[1], a.start[0]], { icon: makeSimplePinIcon("#1C6B4B", "#F4F1E8") }).addTo(routeGroup);
        pts.push([a.start[1], a.start[0]]);
      }
      const rawCoords = a.route?.coordinates || (a.start && a.pin ? [a.start, a.pin] : null);
      if (rawCoords && rawCoords.length >= 2) {
        const lineCoords = rawCoords.length <= 2 ? buildSimulatedRoute(rawCoords[0], rawCoords[rawCoords.length - 1], 24) : rawCoords;
        window.L.polyline(
          lineCoords.map(([lng, lat]) => [lat, lng]),
          { color: "#1C6B4B", weight: 4, dashArray: a.source === "fixture" || rawCoords.length <= 2 ? "6 4" : undefined }
        ).addTo(routeGroup);
      }
    }
    if (pts.length >= 2) {
      map.fitBounds(pts, { padding: [44, 44], maxZoom: 15 });
    } else if (pts.length === 1) {
      map.setView(pts[0], 14);
    }
  }

  function renderTrackerSection() {
    if (!trackerMountEl || destroyed) return;
    clearNode(trackerMountEl);
    const sess = getState().sessions.caller;
    const cv = activeCaseView;

    if (!cv) {
      trackerMountEl.appendChild(el("div", { className: "surface-panel" }, "Loading case status..."));
      return;
    }

    const humanId = formatHumanCaseId(cv.case_id, cv.desk);
    const stepIdx = TIMELINE_STEPS.indexOf(cv.status);

    const card = el(
      "div",
      { className: "surface-panel", style: "display:flex;flex-direction:column;gap:14px;" },
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;" },
        el(
          "div",
          {},
          el("span", { className: "chip chip-amber" }, "TRAINING CASE"),
          el("h1", { className: "display-title", style: "margin:6px 0 0;font-size:1.7rem;" }, `${t("caseNumber")} `, bdiMono(humanId))
        ),
        el("span", { className: `chip ${cv.status === "en_route" || cv.status === "arrived" || cv.status === "assigned" ? "chip-safe" : "chip-amber"}` }, tStatus(cv.status))
      ),
      cv.status === "en_route" ? el("div", { className: "notice notice-safe", role: "status" }, el("strong", {}, t("helpOnTheWay"))) : null,
      cv.reconnect_requested
        ? el(
            "div",
            { className: "notice notice-amber", role: "alert" },
            el("span", {}, t("voiceReconnectAlert")),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-compact btn-primary",
                onClick: () => voiceClient.connect({ caseId: sess.case_id, token: sess.token }),
              },
              t("voiceRejoin")
            )
          )
        : null,
      el(
        "div",
        { className: "status-steps", role: "list", "aria-label": "Case progress" },
        ...TIMELINE_STEPS.map((stKey, idx) => {
          const cls = idx < stepIdx ? "status-step is-done" : idx === stepIdx ? "status-step is-current" : "status-step";
          return el("div", { className: cls, role: "listitem" }, tStatus(stKey));
        })
      ),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--ink-2);" },
        el("span", {}, "Desk: ", el("strong", {}, cv.desk), " | Pin: ", bdiMono(formatCoord(cv.pin, 5))),
        el("span", {}, "Updated: ", bdiMono(formatTimestamp(cv.updated_at)))
      )
    );

    // Assigned units list
    const unitsBox = el("div", { className: "surface-sub", style: "display:flex;flex-direction:column;gap:8px;" }, el("strong", {}, t("assignedUnits")));
    if (!cv.assignments || !cv.assignments.length) {
      unitsBox.appendChild(el("div", { style: "font-size:13px;color:var(--ink-2);" }, t("noUnitsYet")));
    } else {
      for (const a of cv.assignments) {
        unitsBox.appendChild(
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px;background:var(--bg-elevated);border:1px solid var(--line-subtle);" },
            el("div", {}, el("strong", {}, bdiMono(a.unit_id), ` (${a.capability})`), el("div", { style: "font-size:12px;color:var(--ink-2);" }, `${formatEta(a.eta_seconds) || t("etaUnavailable")} | ${a.source === "fixture" ? t("routeSimulatedLabel") : a.source}`)),
            el("span", { className: a.status === "declined" ? "chip chip-rust" : "chip chip-safe" }, tStatus(a.status))
          )
        );
      }
    }
    card.appendChild(unitsBox);

    // Simulated WhatsApp preview (caller only, never on tracking link)
    if (cv.whatsapp_preview) {
      const wa = cv.whatsapp_preview;
      const fullLink = `${window.location.origin}${wa.tracking_path}`;
      card.appendChild(
        el(
          "div",
          { className: "wa-preview" },
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" },
            el("strong", {}, t("whatsappTitle")),
            el("span", { className: "chip chip-safe mono" }, bdiMono(wa.receipt_id))
          ),
          el("div", { style: "font-size:14px;" }, wa.text),
          el("div", { style: "font-size:12px;color:var(--ink-2);" }, t("whatsappDisclaimer")),
          el(
            "div",
            { style: "display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;" },
            el("a", { href: wa.tracking_path, target: "_blank", rel: "noopener", className: "btn btn-compact btn-safe" }, t("whatsappOpenLink")),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-compact",
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(fullLink);
                    pushToast({ message: t("whatsappCopied"), tone: "safe" });
                  } catch {
                    pushToast({ message: fullLink, tone: "neutral" });
                  }
                },
              },
              t("whatsappCopyLink")
            )
          )
        )
      );
    }

    // Caller push-to-talk voice panel (only for primary caller, not tracking-only links per contract)
    if (!sess?.isTracking) {
      const pttBtn = el(
        "button",
        {
          type: "button",
          className: voiceListening ? "btn btn-danger" : "btn btn-primary",
          disabled: !voiceConnected,
          onPointerdown: async (e) => {
            e.preventDefault();
            if (!voiceConnected) return;
            try {
              await capture.start((buf) => voiceClient.sendPcm(buf));
              voiceClient.sendTurnStart();
              voiceListening = true;
              pttBtn.textContent = t("voiceListening");
            } catch {
              pushToast({ message: t("voiceErrDenied"), tone: "rust" });
            }
          },
          onPointerup: () => {
            if (!voiceListening) return;
            capture.stop();
            voiceClient.sendTurnEnd();
            voiceListening = false;
            pttBtn.textContent = t("voiceHold");
          },
        },
        icon("mic", { size: 16 }),
        t("voiceHold")
      );

      card.appendChild(
        el(
          "div",
          { className: "surface-sub", style: "display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;" },
          el("strong", {}, t("voiceCallerTitle")),
          el(
            "div",
            { style: "display:flex;gap:8px;flex-wrap:wrap;" },
            !voiceConnected
              ? el("button", { type: "button", className: "btn btn-compact", onClick: () => voiceClient.connect({ caseId: sess.case_id, token: sess.token }) }, t("voiceJoin"))
              : el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: () => voiceClient.disconnect() }, t("voiceLeave")),
            pttBtn
          )
        )
      );
    }

    // Footer actions
    card.appendChild(
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;" },
        el("button", { type: "button", className: "btn btn-compact", onClick: pollTracker }, icon("refresh", { size: 14 }), t("refreshStatus")),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              setSession("caller", null);
              activeCaseView = null;
              incidentType = "crash";
              desk = "rawalpindi";
              manualDeskOverride = false;
              detailsText = "";
              scenePin = null;
              witnessPin = null;
              formError = "";
              if (window.location.search) {
                window.history.replaceState(null, "", `${window.location.pathname}#caller`);
              }
              renderIntake();
            },
          },
          t("startNewReport")
        )
      )
    );

    trackerMountEl.appendChild(card);
  }

  function renderCurrent() {
    const sess = getState().sessions.caller;
    if (sess && sess.case_id && sess.token) {
      renderTrackerShell();
    } else {
      renderIntake();
    }
  }

  renderCurrent();

  return {
    destroy() {
      destroyed = true;
      cleanupPoll();
      cleanupMap();
      capture.stop();
      playback.destroy();
      voiceClient.disconnect();
    },
  };
}
