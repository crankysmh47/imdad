/**
 * Right-pane incident analysis and dispatch controls for Nida-Grid dispatcher (Section E7).
 * Strictly honors contracts/v1.md: omits missing fields, labels derived/training data explicitly,
 * keeps busy fixture units non-assignable, links evidence quotes to voice strip & map,
 * handles 409/conflict recovery inline, and supports manual override/close/refer/reopen with reasons.
 */

import {
  el,
  clearNode,
  bdiMono,
  formatHumanCaseId,
  formatElapsed,
  formatCoord,
  formatEta,
  formatTimestamp,
  haversineKm,
} from "../core/utils.js";
import { icon, iconForIncident, iconForCapability } from "../core/icons.js";
import { t, tStatus, tUrgency, tHazardKey, tHazardVal } from "../core/i18n.js";
import { nearestLandmark } from "./gazetteer.js";

const FIXTURE_BUSY_ROSTER = {
  rawalpindi: [{ unit_id: "RWP-A3", capability: "ambulance", start: [73.069, 33.6247], eta_seconds: 180, busy: true }],
  islamabad: [{ unit_id: "ISB-A3", capability: "ambulance", start: [73.0715, 33.6991], eta_seconds: 180, busy: true }],
};

export function createAnalysisPane({
  getMode = () => "fixture",
  getGazetteer = () => [],
  onConfirmPin = () => {},
  onReviewNewInfo = () => {},
  onRequestReconnect = () => {},
  onReplayLocating = () => {},
  onSelectUnit = () => {},
  onDispatch = () => {},
  onDisposition = () => {},
  onSetLocalPin = () => {},
  onHoverEvidence = () => {},
  onRefreshCase = () => {},
  onRunDemo = () => {},
} = {}) {
  let overrideReasonText = "";
  let dispositionReasonText = "";
  let showManualPinForm = false;
  let sendingDispatch = false;
  let currentTimerNode = null;
  let currentCreatedAt = null;

  const headTitle = el("h2", { className: "pane-head-title" }, t("analysisTitle"));
  const headBadge = el("span", { className: "chip chip-neutral mono hidden" }, "");
  const head = el("div", { className: "pane-head" }, headTitle, headBadge);
  const scroll = el("div", { className: "analysis-scroll" });
  const root = el("section", { className: "ops-pane ops-pane-right", "aria-label": t("analysisTitle") }, head, scroll);

  function render({ caseView = null, selectedUnitId = null, localPin = null, conflict = null, locatingTarget = null }) {
    headTitle.textContent = t("analysisTitle");
    clearNode(scroll);
    currentTimerNode = null;
    currentCreatedAt = caseView?.created_at || null;

    if (!caseView) {
      headBadge.classList.add("hidden");
      scroll.appendChild(
        el(
          "div",
          { className: "ops-section", style: "text-align:center;padding:24px 16px;" },
          el("p", { style: "margin:0 0 12px;color:var(--ink-1);font-size:14px;" }, t("selectCasePrompt")),
          el(
            "button",
            { type: "button", className: "btn btn-primary", onClick: onRunDemo },
            icon("play", { size: 15 }),
            t("runDemo60")
          )
        )
      );
      return;
    }

    const humanId = formatHumanCaseId(caseView.case_id, caseView.desk);
    headBadge.textContent = humanId;
    headBadge.classList.remove("hidden");

    const assessment = caseView.assessment || null;
    const tags = assessment?.tags || [];
    const gaz = getGazetteer();
    const landmarkEntry = caseView.pin ? nearestLandmark(caseView.pin, gaz) : null;
    const placeLabel =
      assessment?.place_text ||
      locatingTarget?.name ||
      landmarkEntry?.name ||
      (caseView.pin ? formatCoord(caseView.pin, 4) : t("locatingUnresolved"));
    const locationSourceLabel = caseView.pin
      ? t("sourceApi")
      : locatingTarget?.source === "gazetteer"
      ? t("sourceGazetteer")
      : localPin
      ? t("sourceLocalPin")
      : "";

    // 1. Conflict alert (never silent!)
    if (conflict) {
      scroll.appendChild(
        el(
          "div",
          { className: "notice notice-rust", role: "alert" },
          el(
            "div",
            {},
            el("strong", {}, `${t("conflictTitle")}: `),
            el("span", {}, conflict.message)
          ),
          el(
            "button",
            { type: "button", className: "btn btn-compact btn-ghost", onClick: onRefreshCase },
            t("conflictRefreshBtn")
          )
        )
      );
    }

    // 2. Case header card
    currentTimerNode = el("span", { className: "mono" }, formatElapsed(caseView.created_at));
    const headerSec = el(
      "div",
      { className: "ops-section" },
      el(
        "div",
        { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;" },
        el(
          "div",
          { style: "display:flex;align-items:center;gap:8px;" },
          icon(iconForIncident(tags), { size: 20 }),
          el("strong", { className: "display-title", style: "font-size:1.25rem;" }, bdiMono(humanId)),
          el("span", { className: `chip ${caseView.status === "closed" || caseView.status === "referred" ? "chip-neutral" : caseView.status === "received" || caseView.status === "under_review" ? "chip-amber" : "chip-safe"}` }, tStatus(caseView.status))
        ),
        currentTimerNode
      ),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--ink-2);" },
        el("span", {}, "ID: ", bdiMono(caseView.case_id)),
        el("span", { className: caseView.pin_confirmed ? "chip chip-safe" : "chip chip-amber" }, caseView.pin_confirmed ? t("pinConfirmedBadge") : t("pinUnconfirmedBadge"))
      ),
      // Accessible location text block + actions
      el(
        "div",
        { style: "padding:8px;background:var(--bg-1);border:1px solid var(--line-subtle);display:flex;flex-direction:column;gap:4px;" },
        el("div", { style: "font-weight:600;font-size:13px;" }, placeLabel),
        el(
          "div",
          { style: "display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--ink-2);" },
          bdiMono(formatCoord(caseView.pin || localPin || locatingTarget?.coords, 5)),
          el("span", {}, locationSourceLabel)
        ),
        localPin ? el("div", { style: "font-size:11px;color:var(--amber-text);" }, t("manualPinNote")) : null
      ),
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:6px;" },
        !caseView.pin_confirmed && caseView.pin && caseView.status !== "closed" && caseView.status !== "referred"
          ? el("button", { type: "button", className: "btn btn-compact btn-primary", onClick: onConfirmPin }, icon("check", { size: 14 }), t("confirmPinBtn"))
          : null,
        el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: onReplayLocating }, icon("reticle", { size: 14 }), t("replayLocating")),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-compact btn-ghost",
            onClick: () => {
              showManualPinForm = !showManualPinForm;
              render({ caseView, selectedUnitId, localPin, conflict, locatingTarget });
            },
          },
          icon("pin", { size: 14 }),
          t("manualPinToggle")
        )
      )
    );

    if (showManualPinForm) {
      const defPin = localPin || caseView.pin || [73.08694, 33.66444];
      const latInput = el("input", { className: "input mono", type: "number", step: "0.0001", value: String(defPin[1]), "aria-label": "Latitude" });
      const lngInput = el("input", { className: "input mono", type: "number", step: "0.0001", value: String(defPin[0]), "aria-label": "Longitude" });
      headerSec.appendChild(
        el(
          "form",
          {
            style: "display:grid;grid-template-columns:1fr 1fr auto;gap:6px;align-items:end;padding-top:6px;border-top:1px solid var(--line-subtle);",
            onSubmit: (evt) => {
              evt.preventDefault();
              const lat = Number(latInput.value);
              const lng = Number(lngInput.value);
              if (Number.isFinite(lat) && Number.isFinite(lng)) {
                onSetLocalPin([lng, lat]);
                showManualPinForm = false;
              }
            },
          },
          el("label", { className: "field" }, el("span", { className: "field-label" }, "Lat"), latInput),
          el("label", { className: "field" }, el("span", { className: "field-label" }, "Lng"), lngInput),
          el("button", { type: "submit", className: "btn btn-compact btn-primary" }, "Set")
        )
      );
    }
    scroll.appendChild(headerSec);

    // 3. Detected incident, severity/priority, hazards, affected (omit null fields!)
    const kvItems = [
      el(
        "div",
        { className: "ops-kv" },
        el("div", { className: "ops-kv-label" }, t("detectedIncident")),
        el(
          "div",
          { className: "ops-kv-val", style: "display:flex;flex-wrap:wrap;gap:4px;" },
          tags.length
            ? tags.map((tag) => el("span", { className: tag === "fire" || tag === "crash" ? "chip chip-rust" : "chip chip-amber" }, icon(iconForIncident([tag]), { size: 13 }), tag))
            : el("span", { className: "chip chip-neutral" }, t("urgency_unknown"))
        )
      ),
      el(
        "div",
        { className: "ops-kv" },
        el("div", { className: "ops-kv-label" }, t("severityLabel")),
        el(
          "div",
          { className: "ops-kv-val" },
          el(
            "span",
            { className: assessment?.urgency === "prompt_review" ? "chip chip-rust" : assessment?.urgency === "standard_review" ? "chip chip-amber" : "chip chip-neutral" },
            tUrgency(assessment?.urgency || "unknown")
          )
        )
      ),
    ];
    if (assessment && assessment.affected !== null && assessment.affected !== undefined) {
      kvItems.push(
        el(
          "div",
          { className: "ops-kv" },
          el("div", { className: "ops-kv-label" }, t("affectedLabel")),
          el("div", { className: "ops-kv-val mono" }, bdiMono(String(assessment.affected)))
        )
      );
    }

    const hazards = assessment?.hazards || null;
    const hazardRow = hazards
      ? el(
          "div",
          { style: "display:flex;flex-wrap:wrap;gap:6px;" },
          ...["injury", "fire", "trapped"].map((hk) => {
            const val = hazards[hk] || "unknown";
            const cls = val === "reported" ? "chip chip-rust" : val === "denied" ? "chip chip-safe" : "chip chip-neutral";
            return el("span", { className: cls }, `${tHazardKey(hk)}: ${tHazardVal(val)}`);
          })
        )
      : null;

    // Required resources (from assessment.resources or derived from candidates)
    let resList = assessment?.resources || [];
    let derivedFromUnits = false;
    if (!resList.length && Array.isArray(caseView.candidates) && caseView.candidates.length) {
      derivedFromUnits = true;
      resList = [...new Set(caseView.candidates.map((c) => c.capability))];
    }
    const resCounts = {};
    for (const r of resList) resCounts[r] = (resCounts[r] || 0) + 1;

    const analysisSec = el(
      "div",
      { className: "ops-section" },
      el(
        "div",
        { className: "ops-section-head" },
        el("span", {}, t("analysisTitle")),
        assessment ? el("span", { className: "mono", style: "font-size:11px;color:var(--ink-2);" }, `rev ${assessment.revision}`) : null
      ),
      el("div", { className: "ops-kv-grid" }, ...kvItems),
      hazardRow,
      resList.length
        ? el(
            "div",
            { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:4px;" },
            el(
              "div",
              { style: "display:flex;flex-wrap:wrap;gap:6px;" },
              ...Object.entries(resCounts).map(([cap, count]) =>
                el("span", { className: "chip chip-amber" }, icon(iconForCapability(cap), { size: 13 }), `${cap} x`, bdiMono(String(count)))
              )
            ),
            derivedFromUnits ? el("span", { style: "font-size:11px;color:var(--ink-2);" }, t("derivedResourcesNote")) : null
          )
        : null,
      el(
        "div",
        { style: "display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;" },
        el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: onReviewNewInfo }, icon("refresh", { size: 13 }), t("reviewNewInfoBtn")),
        el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: onRequestReconnect }, icon("phone", { size: 13 }), t("requestReconnectBtn"))
      )
    );
    scroll.appendChild(analysisSec);

    // 4. Linked evidence quotes
    const evidence = assessment?.evidence || [];
    const evSec = el(
      "div",
      { className: "ops-section" },
      el("div", { className: "ops-section-head" }, el("span", {}, t("evidenceTitle")), bdiMono(String(evidence.length)))
    );
    if (!evidence.length) {
      evSec.appendChild(el("div", { style: "font-size:12px;color:var(--ink-2);" }, t("noEvidence")));
    } else {
      for (const item of evidence) {
        evSec.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "evidence-quote",
              onMouseenter: () => onHoverEvidence(item),
              onFocus: () => onHoverEvidence(item),
              onMouseleave: () => onHoverEvidence(null),
              onBlur: () => onHoverEvidence(null),
              onClick: () => onHoverEvidence(item, true),
            },
            el(
              "div",
              { style: "display:flex;justify-content:space-between;width:100%;font-size:11px;color:var(--ink-2);" },
              el("span", {}, item.field),
              bdiMono(`turn #${item.seq}`)
            ),
            el("div", { className: "urdu-transcript", style: "font-size:0.95rem;line-height:2;width:100%;text-align:start;" }, item.quote)
          )
        );
      }
    }
    scroll.appendChild(evSec);

    // 5. Ranked units + primary dispatch CTA
    const candidates = caseView.candidates || [];
    const recommendedCap = assessment?.resources?.[0] || null;
    const recommendedUnit =
      (recommendedCap && candidates.find((c) => c.capability === recommendedCap)) || candidates[0] || null;
    const effectiveSelectedId =
      candidates.some((c) => c.unit_id === selectedUnitId) ? selectedUnitId : recommendedUnit?.unit_id || null;
    const selectedUnit = candidates.find((c) => c.unit_id === effectiveSelectedId) || null;

    const needsManualReason =
      !assessment ||
      assessment.revision == null ||
      (selectedUnit && !(assessment.resources || []).includes(selectedUnit.capability));

    const unitsSec = el(
      "div",
      { className: "ops-section" },
      el("div", { className: "ops-section-head" }, el("span", {}, t("unitsTitle")), bdiMono(String(candidates.length)))
    );

    if (!caseView.pin_confirmed) {
      unitsSec.appendChild(el("div", { style: "font-size:12px;color:var(--amber-text);" }, t("unitsNeedPin")));
    } else if (!candidates.length) {
      unitsSec.appendChild(el("div", { style: "font-size:12px;color:var(--ink-2);" }, "No eligible available units at this desk."));
    } else {
      for (const unit of candidates) {
        const isRec = recommendedUnit && unit.unit_id === recommendedUnit.unit_id;
        const isSel = unit.unit_id === effectiveSelectedId;
        const etaStr = formatEta(unit.eta_seconds);
        const airKm = caseView.pin && unit.start ? haversineKm(unit.start, caseView.pin) : null;

        unitsSec.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "unit-row",
              "aria-pressed": isSel ? "true" : "false",
              onClick: () => onSelectUnit(unit.unit_id),
            },
            el(
              "div",
              { className: "unit-row-left" },
              icon(iconForCapability(unit.capability), { size: 17 }),
              el(
                "div",
                {},
                el(
                  "div",
                  { style: "display:flex;align-items:center;gap:6px;" },
                  el("strong", {}, bdiMono(unit.unit_id)),
                  isRec ? el("span", { className: "chip chip-amber" }, t("recommendedBadge")) : null
                ),
                el("div", { style: "font-size:11px;color:var(--ink-2);" }, `${unit.capability} (${unit.source})`)
              )
            ),
            el(
              "div",
              { className: "unit-row-right" },
              el("strong", { className: "mono", style: "font-size:13px;" }, etaStr || t("etaUnavailable")),
              airKm !== null ? el("span", { className: "mono", style: "font-size:10px;color:var(--ink-2);" }, `~${airKm.toFixed(1)} km air`) : null
            )
          )
        );
      }
    }

    // Clearly labeled unavailable / busy units (fixture busy units + declined units)
    const unavailableUnits = [];
    if (getMode() === "fixture") {
      for (const bu of FIXTURE_BUSY_ROSTER[caseView.desk] || []) {
        if (!candidates.some((c) => c.unit_id === bu.unit_id)) {
          unavailableUnits.push({ ...bu, reason: t("busyBadge") });
        }
      }
    }
    for (const a of caseView.assignments || []) {
      if (a.status === "declined" && !unavailableUnits.some((u) => u.unit_id === a.unit_id)) {
        unavailableUnits.push({ unit_id: a.unit_id, capability: a.capability, eta_seconds: a.eta_seconds, reason: tStatus("declined") });
      }
    }

    if (unavailableUnits.length) {
      unitsSec.appendChild(
        el("div", { style: "font-size:11px;color:var(--ink-2);padding-top:4px;border-top:1px solid var(--line-subtle);" }, t("unavailableUnitsTitle"))
      );
      for (const bu of unavailableUnits) {
        unitsSec.appendChild(
          el(
            "button",
            { type: "button", className: "unit-row", disabled: true },
            el(
              "div",
              { className: "unit-row-left" },
              icon(iconForCapability(bu.capability), { size: 15 }),
              bdiMono(bu.unit_id)
            ),
            el("span", { className: "chip chip-neutral" }, bu.reason)
          )
        );
      }
    }

    // Override / manual decision reason input
    const reasonInput = el("input", {
      type: "text",
      className: "input",
      value: overrideReasonText,
      placeholder: t("manualOverridePlaceholder"),
      "aria-label": t("manualOverrideLabel"),
      onInput: (evt) => {
        overrideReasonText = evt.target.value;
      },
    });
    unitsSec.appendChild(
      el(
        "label",
        { className: "field", style: "margin-top:4px;" },
        el("span", { className: "field-label" }, needsManualReason ? `${t("manualOverrideLabel")} *` : t("manualOverrideLabel")),
        reasonInput
      )
    );

    // One primary amber dispatch CTA
    const canDispatch =
      Boolean(selectedUnit) &&
      caseView.pin_confirmed &&
      caseView.status !== "closed" &&
      caseView.status !== "referred" &&
      !sendingDispatch;

    const dispatchBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-primary",
        style: "width:100%;",
        disabled: !canDispatch,
        onClick: () => {
          if (!selectedUnit) return;
          onDispatch({
            unit: selectedUnit,
            revision: assessment && !needsManualReason ? assessment.revision : null,
            reason: overrideReasonText.trim() || null,
            needsReason: needsManualReason,
          });
        },
      },
      icon("route", { size: 16 }),
      sendingDispatch ? t("dispatching") : `${t("dispatchBtn")}${selectedUnit ? ` (${selectedUnit.unit_id})` : ""}`
    );
    unitsSec.appendChild(dispatchBtn);
    scroll.appendChild(unitsSec);

    // 6. Active assignments
    if (Array.isArray(caseView.assignments) && caseView.assignments.length) {
      const assignSec = el(
        "div",
        { className: "ops-section" },
        el("div", { className: "ops-section-head" }, el("span", {}, t("assignedUnits")), bdiMono(String(caseView.assignments.length)))
      );
      for (const a of caseView.assignments) {
        const isDeclined = a.status === "declined";
        assignSec.appendChild(
          el(
            "div",
            { style: "padding:8px;background:var(--bg-1);border:1px solid var(--line-subtle);display:flex;flex-direction:column;gap:4px;" },
            el(
              "div",
              { style: "display:flex;justify-content:space-between;align-items:center;" },
              el("strong", {}, bdiMono(a.unit_id), ` (${a.capability})`),
              el("span", { className: isDeclined ? "chip chip-rust" : "chip chip-safe" }, tStatus(a.status))
            ),
            el(
              "div",
              { style: "display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2);" },
              el("span", {}, formatEta(a.eta_seconds) || t("etaUnavailable"), ` / ${a.source}`),
              bdiMono(formatTimestamp(a.updated_at))
            ),
            a.dispatch_receipt_id
              ? el("div", { style: "font-size:10px;color:var(--ink-2);" }, `${t("crewReceipt")}: `, bdiMono(a.dispatch_receipt_id))
              : null
          )
        );
      }
      scroll.appendChild(assignSec);
    }

    // 7. Secondary actions (Close / Refer / Reopen)
    const dispInput = el("input", {
      type: "text",
      className: "input",
      value: dispositionReasonText,
      placeholder: t("dispositionReasonPlaceholder"),
      "aria-label": t("secondaryActions"),
      onInput: (evt) => {
        dispositionReasonText = evt.target.value;
      },
    });
    const isClosedOrReferred = caseView.status === "closed" || caseView.status === "referred";
    const dispSec = el(
      "div",
      { className: "ops-section" },
      el("div", { className: "ops-section-head" }, el("span", {}, t("secondaryActions"))),
      dispInput,
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:6px;" },
        !isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: () => onDisposition("close", dispositionReasonText.trim()) }, t("closeCaseBtn"))
          : null,
        !isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact btn-ghost", onClick: () => onDisposition("refer", dispositionReasonText.trim()) }, t("referCaseBtn"))
          : null,
        isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact btn-primary", onClick: () => onDisposition("reopen", dispositionReasonText.trim()) }, t("reopenCaseBtn"))
          : null
      )
    );
    scroll.appendChild(dispSec);

    // 8. Audit event history
    if (Array.isArray(caseView.events) && caseView.events.length) {
      const evList = el("div", { style: "display:flex;flex-direction:column;gap:4px;font-size:11px;" });
      for (const ev of [...caseView.events].reverse().slice(0, 12)) {
        evList.appendChild(
          el(
            "div",
            { style: "display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--line-subtle);" },
            el("span", {}, `${ev.type} (${ev.actor})${ev.detail?.reason ? `: ${ev.detail.reason}` : ""}`),
            bdiMono(formatTimestamp(ev.at))
          )
        );
      }
      scroll.appendChild(
        el(
          "details",
          { className: "ops-section" },
          el("summary", { className: "ops-section-head", style: "cursor:pointer;" }, el("span", {}, t("auditTimeline")), bdiMono(String(caseView.events.length))),
          evList
        )
      );
    }
  }

  return {
    element: root,
    render,
    setSendingDispatch(flag) {
      sendingDispatch = Boolean(flag);
    },
    clearReasons() {
      overrideReasonText = "";
      dispositionReasonText = "";
    },
    tickTimer() {
      if (currentTimerNode && currentCreatedAt) {
        currentTimerNode.textContent = formatElapsed(currentCreatedAt);
      }
    },
  };
}
