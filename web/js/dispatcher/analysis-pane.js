/**
 * Restored Right-Pane Incident Analysis & Dispatch Panel (Section 3 & E7) on light #F4F3EA ground:
 * - Thick dark 2px top rule (.analysis-head) matching the Civilian form column
 * - Sentence-case Barlow Condensed headings, Courier Prime mono ticket & coordinates
 * - Bordered status/severity/hazard chips, #FBFBF3 hairline evidence quotes linked to voice & map
 * - Ranked units (#163632 2px selected border; RWP-A3 / ISB-A3 clearly disabled as busy)
 * - Single soft-amber "Dispatch rescue team" button (.btn-amber) + override/close/refer/reopen + conflict banners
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
  suggestedDispatchUnit,
} from "../core/utils.js";
import { mediaControl } from "../core/case-media.js";
import { icon, iconForCapability } from "../core/icons.js";
import { t, tStatus, tUrgency, tHazardKey, tHazardVal } from "../core/i18n.js";
import { nearestLandmark, sceneMapPoint } from "./gazetteer.js";

const FIXTURE_BUSY_ROSTER = {
  rawalpindi: [{ unit_id: "RWP-A3", capability: "ambulance", start: [73.069, 33.6247], eta_seconds: 180, busy: true }],
  islamabad: [{ unit_id: "ISB-A3", capability: "ambulance", start: [73.0715, 33.6991], eta_seconds: 180, busy: true }],
};

export function createAnalysisPane({
  getMode = () => "fixture",
  getGazetteer = () => [],
  onOperatorDetails = () => {},
  onTransfer = () => {},
  onReadback = () => {},
  onConfirmPin = () => {},
  onReviewNewInfo = () => {},
  onRequestReconnect = () => {},
  onReplayLocating = () => {},
  onSelectUnit = () => {},
  onDispatch = () => {},
  onDisposition = () => {},
  onSetLocalPin = () => {},
  onPickMapPin = () => {},
  onHoverEvidence = () => {},
  onRefreshCase = () => {},
  onClose = () => {},
  onLinkCase = () => {},
  onOpenCase = () => {},
} = {}) {
  let overrideReasonText = "";
  let dispositionReasonText = "";
  let showManualPinForm = false;
  let sendingDispatch = false;
  let currentTimerNode = null;
  let lastWrittenSeq = 0;
  let lastUnitSelection = null;
  let currentCreatedAt = null;

  const headTitle = el("h2", { className: "section-heading" }, t("analysisTitle"));
  const headBadge = el("span", { className: "status-chip status-chip-neutral mono hidden" }, "");
  const closeBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-compact hidden",
      "aria-label": t("closeCasePanel"),
      title: t("closeCasePanel"),
      onClick: () => onClose(),
    },
    icon("close", { size: 13 })
  );
  const headActions = el("div", { style: "display:flex;align-items:center;gap:6px;" }, headBadge, closeBtn);
  const head = el("div", { className: "analysis-head" }, headTitle, headActions);
  const scroll = el("div", { className: "analysis-scroll" });
  const root = el("section", { className: "disp-pane disp-pane-right", "aria-label": t("analysisTitle") }, head, scroll);

  function render({ caseView = null, loading = false, token = "", selectedUnitId = null, localPin = null, conflict = null, locatingTarget = null }) {
    headTitle.textContent = t("analysisTitle");
    closeBtn.setAttribute("aria-label", t("closeCasePanel"));
    closeBtn.setAttribute("title", t("closeCasePanel"));
    const sameCase = scroll.dataset.caseId === caseView?.case_id;
    if (sameCase && scroll.querySelector(".readback-editor:focus-within, .desk-intake-form:focus-within")) return;
    const expanded = new Set(sameCase ? [...scroll.querySelectorAll("details[open][data-panel]")].map((node) => node.dataset.panel) : []);
    const previousIntakeOpen = sameCase ? scroll.querySelector('details[data-panel="intake"]')?.open : undefined;
    scroll.dataset.caseId = caseView?.case_id || "";
    clearNode(scroll);
    currentTimerNode = null;
    currentCreatedAt = caseView?.created_at || null;

    if (!sameCase) { lastWrittenSeq = 0; lastUnitSelection = null; }
    if (!caseView) {
      headBadge.classList.add("hidden");
      closeBtn.classList.add("hidden");
      if (loading) scroll.append(el("p", { className: "field-hint", role: "status" }, t("loadingCase")));
      return;
    }

    const humanId = formatHumanCaseId(caseView.case_id, caseView.desk);
    headBadge.textContent = humanId;
    headBadge.classList.remove("hidden");
    closeBtn.classList.remove("hidden");

    const assessment = caseView.assessment || null;
    const hasNewCallerTurn = (caseView.turns || []).some(
      (turn) => turn.role === "caller" && turn.seq > (assessment?.through_seq ?? 0)
    );
    const tags = assessment?.tags || [];
    const gaz = getGazetteer();
    const landmarkEntry = caseView.pin ? nearestLandmark(caseView.pin, gaz) : null;
    const scenePin = sceneMapPoint(caseView, localPin, locatingTarget);
    const canEditScene = caseView.status !== "closed" && caseView.status !== "referred";
    const canConfirmScene = canEditScene && scenePin && (!caseView.pin_confirmed || localPin);
    const confirmSceneButton = () => el(
      "button",
      { type: "button", className: "btn btn-compact btn-amber", onClick: () => onConfirmPin(scenePin) },
      t("confirmPinBtn")
    );
    const pickOnMapButton = () => el(
      "button", { type: "button", className: "btn btn-compact", onClick: onPickMapPin }, t("pickMapPin")
    );
    const location = caseView.location_suggestion;
    const suggestion = !caseView.pin_confirmed && location;
    const suggestedLabel = [caseView.spoken_scene, suggestion?.qualifier].filter(Boolean).join(" · ");
    const placeLabel =
      caseView.operator_details?.landmark ||
      suggestedLabel ||
      assessment?.place_text ||
      locatingTarget?.name ||
      landmarkEntry?.name ||
      (caseView.pin ? formatCoord(caseView.pin, 4) : t("locatingUnresolved"));
    const locationSourceLabel = suggestion?.name
      ? t(caseView.pin ? "sourceGazetteer" : "locationApproximate")
      : caseView.pin
      ? t("sourceApi")
      : locatingTarget?.source === "gazetteer"
      ? t("sourceGazetteer")
      : localPin
      ? t("sourceLocalPin")
      : "";

    if (conflict) {
      scroll.appendChild(
        el(
          "div",
          { className: "notice notice-rust", role: "alert" },
          el("div", {}, el("strong", {}, `${t("conflictTitle")}: `), el("span", {}, conflict.message)),
          el("button", { type: "button", className: "underlined-action", onClick: onRefreshCase }, t("conflictRefreshBtn"))
        )
      );
    }

    if (caseView.outside_coverage) scroll.append(el("p", { className: "notice notice-amber" }, "Scene outside the Twin Cities demo area. Review the pin or refer the case."));

    // 1. Case summary header
    currentTimerNode = el("span", { className: "mono", style: "font-size:0.875rem;color:var(--ink-1);" }, formatElapsed(caseView.created_at));
    const headerSec = el(
      "div",
      { className: "analysis-section" },
      el(
        "div",
        { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;" },
        el(
          "div",
          { style: "display:flex;align-items:center;gap:8px;" },
          el("strong", { className: "section-heading" }, bdiMono(humanId)),
          el("span", { className: `status-chip ${caseView.status === "received" ? "status-chip-amber" : caseView.status === "closed" || caseView.status === "referred" ? "status-chip-neutral" : ""}` }, tStatus(caseView.status))
        ),
        currentTimerNode
      ),
      el(
        "div",
        { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.78rem;color:var(--ink-2);" },
        el("span", {}, "Ticket: ", bdiMono(caseView.case_id)),
        el("span", { className: caseView.pin_confirmed ? "status-chip" : "status-chip status-chip-amber" }, caseView.pin_confirmed ? t("pinConfirmedBadge") : t("pinUnconfirmedBadge"))
      ),
      el(
        "div",
        { style: "padding:8px 10px;background:var(--bg-page);border:1px solid var(--line-soft);display:flex;flex-direction:column;gap:3px;" },
        el("div", { style: "font-weight:600;font-size:0.875rem;" }, placeLabel),
        el(
          "div",
          { style: "display:flex;justify-content:space-between;gap:8px;font-size:0.75rem;color:var(--ink-2);" },
          bdiMono(formatCoord(scenePin, 5)),
          el("span", {}, locationSourceLabel)
        ),
        localPin ? el("div", { style: "font-size:0.75rem;color:var(--rust);" }, t("manualPinNote")) : null,
        suggestion?.evidence ? el("div", { className: "field-hint", dir: "auto" }, suggestion.evidence) : null,
        suggestion?.boundary_sensitive ? el("div", { className: "field-hint" }, t("locationConfirmSide")) : null,
        suggestion?.candidates?.length > 1 && !suggestion.name ? el("div", { className: "field-hint" },
          t("locationMultiple") + " " + suggestion.candidates.map(({name, evidence}) => name + " (“" + evidence + "”)").join(" · ")) : null
      ),
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:8px;align-items:center;" },
        canConfirmScene ? confirmSceneButton() : null,
        canEditScene ? pickOnMapButton() : null,
        el("button", { type: "button", className: "btn btn-compact", onClick: onReplayLocating }, t("replayLocating")),
        el(
          "button",
          {
            type: "button",
            className: "underlined-action",
            style: "font-size:0.8125rem;",
            onClick: () => {
              showManualPinForm = !showManualPinForm;
              render({ caseView, token, selectedUnitId, localPin, conflict, locatingTarget });
            },
          },
          t("manualPinToggle")
        )
      )
    );

    if (showManualPinForm) {
      const [lng = "", lat = ""] = scenePin || [];
      const latInput = el("input", { className: "input mono", type: "number", step: "0.0001", required: true, value: String(lat), "aria-label": "Latitude" });
      const lngInput = el("input", { className: "input mono", type: "number", step: "0.0001", required: true, value: String(lng), "aria-label": "Longitude" });
      headerSec.appendChild(
        el(
          "form",
          {
            style: "display:grid;grid-template-columns:1fr 1fr auto;gap:6px;align-items:end;padding-top:8px;border-top:1px solid var(--line-soft);",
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
          el("button", { type: "submit", className: "btn btn-compact btn-amber" }, "Set")
        )
      );
    }
    scroll.appendChild(headerSec);

    const previous = caseView.operator_details;
    const openCase = !["closed", "referred"].includes(caseView.status);
    const waiting = Boolean(caseView.call_waiting);
    const media = caseView.media || [];
    if (media.length && token) {
      const counts = { photo: 0, voice: 0 };
      scroll.append(el("details", { className: "analysis-section", dataset: { panel: "media" }, open: expanded.has("media") },
        el("summary", {}, t("caseAttachments") + " (" + media.length + ")"),
        ...media.map((item) => mediaControl(caseView.case_id, token, item,
          t(item.kind === "voice" ? "playRecording" : "viewScenePhoto") + " " + ++counts[item.kind]))));
    }

    if (openCase || previous) {
      const field = (key, input) => {
        input.setAttribute("aria-label", t(key));
        return el("label", { className: "field" }, el("span", { className: "field-label" }, t(key)), input);
      };
      const category = el("select", { className: "input", disabled: !openCase },
        el("option", { value: "" }, t("categoryUnknown")),
        ...["crash", "medical", "fire", "rescue", "other"].map((value) => el("option", { value }, t("type_" + value))));
      category.value = previous?.category || "";
      const landmark = el("input", { className: "input", dir: "auto", maxlength: 180, value: previous?.landmark || "", disabled: !openCase });
      const access = el("input", { className: "input", dir: "auto", maxlength: 180, value: previous?.access || "", disabled: !openCase });
      const affected = el("input", { className: "input", type: "number", min: 0, max: 999, value: previous?.affected ?? "", disabled: !openCase });
      const notes = el("textarea", { className: "textarea", dir: "auto", rows: 3, maxlength: 1500, value: previous?.notes || "", disabled: !openCase });
      const save = el("button", { type: "submit", className: "btn btn-compact btn-green" }, t("saveOperatorDetails"));
      const form = el("form", { className: "desk-intake-form", onSubmit: async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        const updated = await onOperatorDetails({ category: category.value, landmark: landmark.value,
          access: access.value, affected: affected.value === "" ? null : Number(affected.value), notes: notes.value });
        save.disabled = false;
        if (updated && scroll.dataset.caseId === updated.case_id) {
          document.activeElement?.blur();
          render({ caseView: updated, token, selectedUnitId, localPin, conflict, locatingTarget });
        }
      } },
        field("operatorCategory", category), field("operatorLandmark", landmark), field("operatorAccess", access),
        field("affectedLabel", affected), field("operatorNotes", notes), openCase ? save : null);
      scroll.append(el("details", { className: "analysis-section desk-intake", dataset: { panel: "intake" },
        open: previousIntakeOpen ?? (waiting || !assessment) },
        el("summary", {}, t("operatorDetails"), previous ? el("span", {className: "field-hint"}, " · " + t("detailsSaved")) : null),
        form));
    }


    // 2. Detected incident & hazards
    const kvItems = [
      el(
        "div",
        { className: "analysis-kv" },
        el("div", { className: "analysis-kv-label" }, t("detectedIncident")),
        el(
          "div",
          { className: "analysis-kv-val", style: "display:flex;flex-wrap:wrap;gap:4px;" },
          tags.length
            ? tags.map((tag) => el("span", { className: tag === "fire" || tag === "crash" ? "status-chip status-chip-rust" : "status-chip status-chip-amber" }, tag))
            : el("span", { className: "status-chip status-chip-neutral" }, t("urgency_unknown"))
        )
      ),
      el(
        "div",
        { className: "analysis-kv" },
        el("div", { className: "analysis-kv-label" }, t("severityLabel")),
        el(
          "div",
          { className: "analysis-kv-val" },
          el(
            "span",
            { className: assessment?.urgency === "prompt_review" ? "status-chip status-chip-rust" : assessment?.urgency === "standard_review" ? "status-chip status-chip-amber" : "status-chip status-chip-neutral" },
            tUrgency(assessment?.urgency || "unknown")
          )
        )
      ),
    ];
    if (assessment && assessment.affected !== null && assessment.affected !== undefined) {
      kvItems.push(
        el(
          "div",
          { className: "analysis-kv" },
          el("div", { className: "analysis-kv-label" }, t("affectedLabel")),
          el("div", { className: "analysis-kv-val mono" }, bdiMono(String(assessment.affected)))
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
            const cls = val === "reported" ? "status-chip status-chip-rust" : val === "denied" ? "status-chip" : "status-chip status-chip-neutral";
            return el("span", { className: cls }, `${tHazardKey(hk)}: ${tHazardVal(val)}`);
          })
        )
      : null;

    let resList = assessment?.resources || [];
    let derivedFromUnits = false;
    if (!resList.length && Array.isArray(caseView.candidates) && caseView.candidates.length) {
      derivedFromUnits = true;
      resList = [...new Set(caseView.candidates.map((c) => c.capability))];
    }
    const resCounts = {};
    for (const r of resList) resCounts[r] = (resCounts[r] || 0) + 1;

    scroll.appendChild(
      el(
        "div",
        { className: "analysis-section" },
        el(
          "div",
          { className: "analysis-section-head" },
          el("span", {}, t("analysisTitle")),
          assessment ? el("span", { className: "mono", style: "font-size:0.75rem;color:var(--ink-2);" }, `rev ${assessment.revision}`) : null
        ),
        el("div", { className: "analysis-kv-grid" }, ...kvItems),
        hazardRow,
        resList.length
          ? el(
              "div",
              { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;" },
              el(
                "div",
                { style: "display:flex;flex-wrap:wrap;gap:6px;" },
                ...Object.entries(resCounts).map(([cap, count]) =>
                  el("span", { className: "status-chip status-chip-amber" }, icon(iconForCapability(cap), { size: 13 }), `${cap} x`, bdiMono(String(count)))
                )
              ),
              derivedFromUnits ? el("span", { className: "field-hint" }, t("derivedResourcesNote")) : null
            )
          : null,
        el(
          "div",
          { style: "display:flex;gap:12px;flex-wrap:wrap;padding-top:4px;" },
          el("button", {
            type: "button",
            className: "btn btn-compact",
            disabled: !hasNewCallerTurn || caseView.status === "closed" || caseView.status === "referred",
            onClick: onReviewNewInfo,
          }, t("reviewNewInfoBtn")),
          el("button", { type: "button", className: "underlined-action", style: "font-size:0.8125rem;", onClick: onRequestReconnect }, t("requestReconnectBtn"))
        )
      )
    );

    const writtenUpdates = (caseView.turns || []).filter((turn) =>
      turn.role === "caller" && turn.source === "text" && turn.seq > 1);
    if (writtenUpdates.length) {
      scroll.append(el("section", {className: "analysis-section", "aria-label": t("writtenUpdates")},
        el("h3", {className: "section-heading"}, t("writtenUpdates")),
        ...writtenUpdates.slice(-5).reverse().map((turn) => el("div", {
          className: sameCase && turn.seq > lastWrittenSeq ? "notice motion-new-update" : "notice",
        },
          turn.seq > (assessment?.through_seq || 0) ? el("strong", {}, t("unreviewedUpdate")) : null,
          el("p", {dir: "auto"}, turn.text)))));
    }

    lastWrittenSeq = writtenUpdates.at(-1)?.seq ?? 0;

    // 3. Linked evidence quotes
    const evidence = assessment?.evidence || [];
    const evSec = el(
      "div",
      { className: "analysis-section" },
      el("div", { className: "analysis-section-head" }, el("span", {}, t("evidenceTitle")), bdiMono(String(evidence.length)))
    );
    if (!evidence.length) {
      evSec.appendChild(el("div", { className: "field-hint" }, t("noEvidence")));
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
              { style: "display:flex;justify-content:space-between;width:100%;font-size:0.72rem;color:var(--ink-2);" },
              el("span", {}, item.field),
              bdiMono(`turn #${item.seq}`)
            ),
            el("div", { className: "urdu-transcript", style: "font-size:0.95rem;line-height:2;width:100%;text-align:start;" }, item.quote)
          )
        );
      }
    }
    scroll.append(el("details", { className: "analysis-section", dataset: { panel: "evidence" }, open: expanded.has("evidence") },
      el("summary", {}, t("evidenceTitle") + " (" + evidence.length + ")"), evSec));

    // 4. Ranked units + one primary soft-amber Dispatch CTA
    const candidates = caseView.candidates || [];
    const wanted = { crash: "ambulance", medical: "ambulance", fire: "fire", rescue: "rescue" }[caseView.operator_details?.category];
    const recommendedUnit = (wanted && candidates.find((unit) => unit.capability === wanted)) || suggestedDispatchUnit(caseView);
    const effectiveSelectedId =
      candidates.some((c) => c.unit_id === selectedUnitId) ? selectedUnitId : recommendedUnit?.unit_id || null;
    const selectedUnit = candidates.find((c) => c.unit_id === effectiveSelectedId) || null;

    const changedSelection = sameCase && effectiveSelectedId !== lastUnitSelection;
    lastUnitSelection = effectiveSelectedId;

    const needsManualReason =
      !assessment ||
      assessment.revision == null ||
      (selectedUnit && !assessment?.resources?.includes(selectedUnit.capability));

    const unitsSec = el(
      "div",
      { className: "analysis-section" },
      el("div", { className: "analysis-section-head" }, el("span", {}, t("unitsTitle")), bdiMono(String(candidates.length)))
    );

    if (!caseView.pin_confirmed || localPin) {
      unitsSec.appendChild(el("div", { className: "field-hint", style: "color:var(--rust);" }, t("unitsNeedPin")));
      if (canEditScene) unitsSec.appendChild(canConfirmScene ? confirmSceneButton() : pickOnMapButton());
    } else if (!candidates.length) {
      unitsSec.appendChild(el("div", { className: "field-hint" }, "No eligible available units at this desk."));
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
              className: isSel && changedSelection ? "unit-row motion-unit-pick" : "unit-row",
              "aria-pressed": isSel ? "true" : "false",
              onClick: () => onSelectUnit(unit.unit_id),
            },
            el(
              "div",
              { className: "unit-row-left" },
              icon(iconForCapability(unit.capability), { size: 16 }),
              el(
                "div",
                {},
                el(
                  "div",
                  { style: "display:flex;align-items:center;gap:6px;" },
                  el("strong", {}, bdiMono(unit.unit_id)),
                  isRec ? el("span", { className: "status-chip status-chip-amber" }, t("recommendedBadge")) : null
                ),
                el("div", { style: "font-size:0.75rem;color:var(--ink-2);" }, `${unit.capability} (${unit.source})`)
              )
            ),
            el(
              "div",
              { className: "unit-row-right" },
              el("strong", { className: "mono", style: "font-size:0.85rem;" }, etaStr || t("etaUnavailable")),
              airKm !== null ? el("span", { className: "mono", style: "font-size:0.7rem;color:var(--ink-2);" }, `~${airKm.toFixed(1)} km air`) : null
            )
          )
        );
      }
    }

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
        el("div", { className: "field-hint", style: "padding-top:4px;border-top:1px solid var(--line-soft);" }, t("unavailableUnitsTitle"))
      );
      for (const bu of unavailableUnits) {
        unitsSec.appendChild(
          el(
            "button",
            { type: "button", className: "unit-row", disabled: true },
            el("div", { className: "unit-row-left" }, icon(iconForCapability(bu.capability), { size: 15 }), bdiMono(bu.unit_id)),
            el("span", { className: "status-chip status-chip-neutral" }, bu.reason)
          )
        );
      }
    }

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
    if (needsManualReason && selectedUnit) unitsSec.appendChild(
      el(
        "label",
        { className: "field", style: "margin-top:4px;" },
        el("span", { className: "field-label", style: "font-size:0.8125rem;" }, needsManualReason ? `${t("manualOverrideLabel")} *` : t("manualOverrideLabel")),
        reasonInput
      )
    );

    const canDispatch =
      Boolean(selectedUnit) &&
      !localPin &&
      caseView.pin_confirmed &&
      caseView.status !== "closed" &&
      caseView.status !== "referred" &&
      !sendingDispatch;

    unitsSec.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "btn btn-amber",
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
        sendingDispatch ? t("dispatching") : `${t("dispatchBtn")}${selectedUnit ? ` (${selectedUnit.unit_id})` : ""}`
      )
    );
    scroll.appendChild(unitsSec);

    // 5. Active assignments
    if (Array.isArray(caseView.assignments) && caseView.assignments.length) {
      const assignSec = el(
        "div",
        { className: "analysis-section" },
        el("div", { className: "analysis-section-head" }, el("span", {}, t("assignedUnits")), bdiMono(String(caseView.assignments.length)))
      );
      for (const a of caseView.assignments) {
        const isDeclined = a.status === "declined";
        assignSec.appendChild(
          el(
            "div",
            { style: "padding:8px 10px;background:var(--bg-page);border:1px solid var(--line-soft);display:flex;flex-direction:column;gap:4px;" },
            el(
              "div",
              { style: "display:flex;justify-content:space-between;align-items:center;" },
              el("strong", {}, bdiMono(a.unit_id), ` (${a.capability})`),
              el("span", { className: isDeclined ? "status-chip status-chip-rust" : "status-chip" }, tStatus(a.status))
            ),
            el(
              "div",
              { style: "display:flex;justify-content:space-between;font-size:0.75rem;color:var(--ink-2);" },
              el("span", {}, formatEta(a.eta_seconds) || t("etaUnavailable"), ` / ${a.source}`),
              bdiMono(formatTimestamp(a.updated_at))
            ),
            a.dispatch_receipt_id
              ? el("div", { style: "font-size:0.72rem;color:var(--ink-2);" }, `${t("crewReceipt")}: `, bdiMono(a.dispatch_receipt_id))
              : null
          )
        );
      }
      scroll.appendChild(assignSec);
    }

    // 6. Case disposition (collapsed by default unless already closed/referred)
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
    const dispDetails = el(
      "details",
      { className: "analysis-section" },
      el("summary", { className: "analysis-section-head", style: "cursor:pointer;" }, el("span", {}, t("secondaryActions"))),
      dispInput,
      el(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:8px;" },
        !isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact", onClick: () => onDisposition("close", dispositionReasonText.trim()) }, t("closeCaseBtn"))
          : null,
        !isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact", onClick: () => onDisposition("refer", dispositionReasonText.trim()) }, t("referCaseBtn"))
          : null,
        isClosedOrReferred
          ? el("button", { type: "button", className: "btn btn-compact btn-amber", onClick: () => onDisposition("reopen", dispositionReasonText.trim()) }, t("reopenCaseBtn"))
          : null
      )
    );
    if (!isClosedOrReferred && !caseView.assignments?.length && !caseView.linked_to && !caseView.linked_cases?.length) {
      const desk = caseView.desk === "rawalpindi" ? "islamabad" : "rawalpindi";
      dispDetails.append(el("button", { type: "button", className: "btn btn-compact", onClick: () => onTransfer(desk, dispositionReasonText.trim()) },
        "Transfer to " + (desk === "rawalpindi" ? "Rawalpindi" : "Islamabad")));
    }
    if (isClosedOrReferred) dispDetails.open = true;
    scroll.appendChild(dispDetails);

    const related = [
      ...(caseView.linked_to ? [caseView.linked_to] : []),
      ...(caseView.linked_cases || []),
    ];
    const callerTurns = (caseView.turns || []).filter((turn) => turn.role === "caller");
    const latestReadback = caseView.readbacks?.at(-1);
    if (latestReadback) {
      scroll.append(el("div", { className: "notice notice-amber" },
        el("strong", {}, "Urdu readback · " + latestReadback.state.replaceAll("_", " ")),
        el("div", { dir: "auto" }, latestReadback.original),
        el("div", { dir: "rtl", lang: "ur", className: "urdu-copy" }, latestReadback.script)));
    }
    if (callerTurns.length && !isClosedOrReferred) {
      const seq = el("select", { className: "input", "aria-label": "Source caller turn" },
        ...callerTurns.map((turn) => el("option", { value: turn.seq }, String(turn.seq))));
      seq.value = String(callerTurns.at(-1).seq);
      const original = el("p", { dir: "auto", className: "urdu-copy" }, callerTurns.at(-1).text);
      seq.addEventListener("change", () => { original.textContent = callerTurns.find((turn) => turn.seq === Number(seq.value)).text; });
      const field = el("select", { className: "input", "aria-label": "Corrected field" },
        ...Object.entries({place_text: "Landmark", incident_detail: "Incident detail", affected: "Affected count", injury: "Injury", fire: "Fire", trapped: "Entrapment"})
          .map(([value, label]) => el("option", { value }, label)));
      const value = el("input", { className: "input", dir: "auto", required: true, maxlength: 240, "aria-label": "Corrected value", placeholder: "Corrected value" });
      const hazard = el("select", { className: "input hidden", "aria-label": "Corrected hazard" },
        ...["unknown", "reported", "denied"].map((option) => el("option", { value: option }, tHazardVal(option))));
      field.addEventListener("change", () => {
        const isHazard = ["injury", "fire", "trapped"].includes(field.value);
        hazard.classList.toggle("hidden", !isHazard);
        value.classList.toggle("hidden", isHazard);
        value.required = !isHazard;
        value.type = field.value === "affected" ? "number" : "text";
        value.min = 0;
        value.max = 999;
      });
      const script = el("textarea", { className: "input urdu-copy", dir: "auto", maxlength: 320, required: true,
        "aria-label": "Readback wording", placeholder: "Enter the wording in English or Urdu" });
      const form = el("form", { className: "field", onSubmit: (event) => {
        event.preventDefault();
        document.activeElement?.blur();
        onReadback({seq: Number(seq.value), field: field.value,
          value: !hazard.classList.contains("hidden") ? hazard.value : field.value === "affected" ? Number(value.value) : value.value,
          script: script.value, revision: assessment?.revision ?? null, previous: latestReadback?.id ?? null});
      } }, seq, original, field, value, hazard, script, el("button", { className: "btn btn-amber", type: "submit" }, "Send readback"));
      scroll.append(el("details", { className: "readback-editor analysis-section" },
        el("summary", {}, "Correct report and read back"), form));
    }

    const duplicates = caseView.linked_to ? [] : caseView.possible_duplicates || [];
    if (related.length || duplicates.length) {
      scroll.appendChild(el("details", { className: "analysis-section" },
        el("summary", {}, "Related reports"),
        ...related.map((id) => el("div", {},
          el("button", { type: "button", className: "underlined-action", onClick: () => onOpenCase(id) },
            formatHumanCaseId(id, caseView.desk)))),
        ...duplicates.map(({ case_id, distance_meters }) => el("div", {},
          el("button", { type: "button", className: "underlined-action", onClick: () => onLinkCase(case_id) },
            `Link ${formatHumanCaseId(case_id, caseView.desk)} (${distance_meters} m)`))),
      ));
    }

    // 7. Audit event history
    if (Array.isArray(caseView.events) && caseView.events.length) {
      const evList = el("div", { style: "display:flex;flex-direction:column;gap:4px;font-size:0.75rem;" });
      for (const ev of [...caseView.events].reverse().slice(0, 12)) {
        evList.appendChild(
          el(
            "div",
            { style: "display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--line-soft);" },
            el("span", {}, `${ev.type} (${ev.actor})${ev.detail?.reason ? `: ${ev.detail.reason}` : ""}`),
            bdiMono(formatTimestamp(ev.at))
          )
        );
      }
      scroll.appendChild(
        el(
          "details",
          { className: "analysis-section" },
          el("summary", { className: "analysis-section-head", style: "cursor:pointer;" }, el("span", {}, t("auditTimeline")), bdiMono(String(caseView.events.length))),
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
