/**
 * Urgency-sorted collapsible case queue pane for Nida-Grid dispatcher (Section E3).
 */

import { el, clearNode, bdiMono, formatHumanCaseId, formatElapsed, formatCoord } from "../core/utils.js";
import { icon, iconForIncident } from "../core/icons.js";
import { t, tStatus } from "../core/i18n.js";
import { nearestLandmark } from "./gazetteer.js";

const STATUS_WEIGHT = {
  received: 5,
  under_review: 4,
  assigned: 3,
  en_route: 2,
  arrived: 1,
  closed: 0,
  referred: 0,
};

const URGENCY_WEIGHT = {
  prompt_review: 3,
  standard_review: 2,
  unknown: 1,
};

export function sortCasesByUrgency(cases, detailsMap) {
  return [...cases].sort((a, b) => {
    const da = detailsMap[a.case_id];
    const db = detailsMap[b.case_id];
    const sa = STATUS_WEIGHT[a.status] ?? 1;
    const sb = STATUS_WEIGHT[b.status] ?? 1;
    // Active cases above closed/referred
    if ((sa > 0) !== (sb > 0)) return sa > 0 ? -1 : 1;
    const ua = URGENCY_WEIGHT[da?.assessment?.urgency] ?? 0;
    const ub = URGENCY_WEIGHT[db?.assessment?.urgency] ?? 0;
    if (ua !== ub) return ub - ua;
    if (sa !== sb) return sb - sa;
    return Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0);
  });
}

function statusChipClass(status) {
  if (status === "received" || status === "under_review") return "chip chip-amber";
  if (status === "assigned" || status === "en_route" || status === "arrived") return "chip chip-safe";
  return "chip chip-neutral";
}

export function createQueuePane({
  onSelectCase = () => {},
  onToggleCollapse = () => {},
  getGazetteer = () => [],
} = {}) {
  let collapsed = false;
  let lastCount = 0;

  const liveRegion = el("div", { className: "sr-only", "aria-live": "polite" });
  const titleEl = el("h2", { className: "pane-head-title" }, t("queueTitle"));
  const countBadge = el("span", { className: "chip chip-neutral mono" }, "0");
  const collapseBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-compact btn-ghost",
      "aria-label": "Collapse queue",
      "aria-expanded": "true",
      onClick: () => {
        collapsed = !collapsed;
        root.classList.toggle("is-collapsed", collapsed);
        collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
        titleEl.classList.toggle("hidden", collapsed);
        countBadge.classList.toggle("hidden", collapsed);
        listEl.classList.toggle("hidden", collapsed);
        clearNode(collapseBtn);
        collapseBtn.appendChild(icon(collapsed ? "chevronRight" : "chevronLeft", { size: 15 }));
        onToggleCollapse(collapsed);
      },
    },
    icon("chevronLeft", { size: 15 })
  );

  const head = el("div", { className: "pane-head" }, el("div", { style: "display:flex;align-items:center;gap:8px;min-width:0;" }, titleEl, countBadge), collapseBtn);
  const listEl = el("div", { className: "queue-list", role: "listbox", "aria-label": t("queueTitle") });

  const root = el("aside", { className: "ops-pane ops-pane-left", "aria-label": t("queueTitle") }, liveRegion, head, listEl);

  function render({ cases = [], detailsMap = {}, selectedCaseId = null, newCaseIds = new Set() }) {
    titleEl.textContent = t("queueTitle");
    const sorted = sortCasesByUrgency(cases, detailsMap);
    countBadge.textContent = String(sorted.length);

    if (sorted.length > lastCount && lastCount > 0) {
      liveRegion.textContent = `${sorted.length - lastCount} new case received in queue`;
    }
    lastCount = sorted.length;

    clearNode(listEl);
    if (!sorted.length) {
      listEl.appendChild(
        el("div", { style: "padding:16px;font-size:13px;color:var(--ink-2);text-align:center;" }, t("queueEmpty"))
      );
      return;
    }

    const nowMs = Date.now();
    const gaz = getGazetteer();

    for (const item of sorted) {
      const detail = detailsMap[item.case_id];
      const tags = detail?.assessment?.tags || [];
      const humanId = formatHumanCaseId(item.case_id, item.desk);
      const landmark =
        detail?.assessment?.place_text ||
        (detail?.pin ? nearestLandmark(detail.pin, gaz)?.name : null) ||
        (detail?.pin ? formatCoord(detail.pin, 4) : t("pinUnconfirmedBadge"));

      const isSelected = item.case_id === selectedCaseId;
      const isNew = newCaseIds.has(item.case_id);

      const btn = el(
        "button",
        {
          type: "button",
          role: "option",
          className: `queue-item ${isNew ? "is-new" : ""}`.trim(),
          "aria-selected": isSelected ? "true" : "false",
          dataset: { caseId: item.case_id },
          onClick: () => onSelectCase(item.case_id),
        },
        el(
          "div",
          { className: "queue-item-top" },
          el(
            "span",
            { className: "queue-item-id" },
            icon(iconForIncident(tags), { size: 15 }),
            bdiMono(humanId)
          ),
          el(
            "div",
            { style: "display:flex;align-items:center;gap:4px;" },
            isNew ? el("span", { className: "chip chip-rust" }, t("queueNewCase")) : null,
            el("span", { className: statusChipClass(item.status) }, tStatus(item.status))
          )
        ),
        el("div", { className: "queue-item-place" }, landmark),
        el(
          "div",
          { className: "queue-item-foot" },
          el("span", {}, detail?.assessment?.urgency === "prompt_review" ? t("urgency_prompt_review") : item.desk),
          el("span", { className: "mono", dataset: { createdAt: item.created_at } }, formatElapsed(item.created_at, nowMs))
        )
      );
      listEl.appendChild(btn);
    }
  }

  function tickTimers() {
    const nowMs = Date.now();
    listEl.querySelectorAll("[data-created-at]").forEach((node) => {
      node.textContent = formatElapsed(node.dataset.createdAt, nowMs);
    });
  }

  function setDrawerOpen(open) {
    root.classList.toggle("is-drawer-open", Boolean(open));
  }

  return {
    element: root,
    render,
    tickTimers,
    setDrawerOpen,
    isCollapsed: () => collapsed,
  };
}
