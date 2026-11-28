/**
 * Clean 3-column "Incoming reports" queue table pane for Nida-Grid dispatcher:
 * Columns: Case (mono ticket + subtle type subline), Status chip, Elapsed timer.
 * Fits cleanly in 310px without horizontal scroll or crowding.
 */

import { el, clearNode, bdiMono, formatHumanCaseId, formatElapsed } from "../core/utils.js";
import { icon } from "../core/icons.js";
import { t, tStatus } from "../core/i18n.js";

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
    if ((sa > 0) !== (sb > 0)) return sa > 0 ? -1 : 1;
    if (Boolean(a.call_waiting) !== Boolean(b.call_waiting)) return a.call_waiting ? -1 : 1;
    const ua = URGENCY_WEIGHT[da?.assessment?.urgency] ?? 0;
    const ub = URGENCY_WEIGHT[db?.assessment?.urgency] ?? 0;
    if (ua !== ub) return ub - ua;
    if (sa !== sb) return sb - sa;
    return Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0);
  });
}

function statusChipClass(status) {
  if (status === "received") return "status-chip status-chip-amber";
  if (status === "under_review" || status === "assigned" || status === "en_route" || status === "arrived") {
    return "status-chip";
  }
  return "status-chip status-chip-neutral";
}

export function createQueuePane({
  onSelectCase = () => {},
  onToggleCollapse = () => {},
  onCreateSample = null,
} = {}) {
  let collapsed = false;
  let lastCount = 0;

  const liveRegion = el("div", { className: "sr-only", "aria-live": "polite" });
  const titleEl = el("h2", { className: "section-heading" }, t("queueTitle"));
  const countBadge = el("span", { className: "status-chip status-chip-neutral mono" }, "0");
  const collapseBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-compact",
      "aria-label": "Collapse incoming reports",
      "aria-expanded": "true",
      onClick: () => {
        collapsed = !collapsed;
        root.classList.toggle("is-collapsed", collapsed);
        collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
        titleEl.classList.toggle("hidden", collapsed);
        countBadge.classList.toggle("hidden", collapsed);
        tableWrap.classList.toggle("hidden", collapsed);
        clearNode(collapseBtn);
        collapseBtn.appendChild(icon(collapsed ? "chevronRight" : "chevronLeft", { size: 14 }));
        onToggleCollapse(collapsed);
      },
    },
    icon("chevronLeft", { size: 14 })
  );

  const head = el(
    "div",
    { className: "disp-queue-head" },
    el("div", { style: "display:flex;align-items:center;gap:8px;min-width:0;" }, titleEl, countBadge),
    collapseBtn
  );

  const tbody = el("tbody", {});
  const thTicket = el("th", { scope: "col" }, t("queueColTicket"));
  const thStatus = el("th", { scope: "col" }, t("queueColStatus"));
  const thElapsed = el("th", { scope: "col", style: "text-align:end;" }, t("queueColReceived"));

  const table = el(
    "table",
    { className: "reports-table", "aria-label": t("queueTitle") },
    el("thead", {}, el("tr", {}, thTicket, thStatus, thElapsed)),
    tbody
  );

  const tableWrap = el("div", { className: "disp-queue-scroll" }, table);
  const root = el("aside", { className: "disp-pane disp-pane-left", "aria-label": t("queueTitle") }, liveRegion, head, tableWrap);

  function render({ cases = [], detailsMap = {}, selectedCaseId = null, newCaseIds = new Set() }) {
    titleEl.textContent = t("queueTitle");
    thTicket.textContent = t("queueColTicket");
    thStatus.textContent = t("queueColStatus");
    thElapsed.textContent = t("queueColReceived");

    const sorted = sortCasesByUrgency(cases, detailsMap);
    countBadge.textContent = String(sorted.length);

    if (sorted.length > lastCount && lastCount > 0) {
      liveRegion.textContent = `${sorted.length - lastCount} new case received in incoming reports`;
    }
    lastCount = sorted.length;

    clearNode(tbody);
    if (!sorted.length) {
      const emptyBox = el(
        "div",
        { className: "queue-empty-box" },
        el("div", { className: "queue-empty-text" }, t("queueEmpty")),
        typeof onCreateSample === "function"
          ? el(
              "button",
              {
                type: "button",
                className: "underlined-action queue-sample-link",
                onClick: onCreateSample,
              },
              t("createSampleCaseLink")
            )
          : null
      );
      tbody.appendChild(el("tr", { className: "queue-empty-row" }, el("td", { colspan: "3" }, emptyBox)));
      return;
    }

    const nowMs = Date.now();
    for (const item of sorted) {
      const detail = detailsMap[item.case_id];
      const tags = detail?.assessment?.tags || [];
      const humanId = formatHumanCaseId(item.case_id, item.desk);
      const isSelected = item.case_id === selectedCaseId;
      const isNew = newCaseIds.has(item.case_id);
      const typeLabel = detail?.operator_details?.category ? t("type_" + detail.operator_details.category) : tags.join(" · ");

      const caseCell = el(
        "td",
        {},
        el("div", { className: "queue-case-id" }, bdiMono(humanId)),
        typeLabel ? el("div", { className: "queue-case-type" }, typeLabel) : null
      );

      const tr = el(
        "tr",
        {
          className: isNew ? "is-new" : "",
          "aria-selected": isSelected ? "true" : "false",
          tabindex: "0",
          dataset: { caseId: item.case_id },
          onClick: () => onSelectCase(item.case_id),
          onKeydown: (evt) => {
            if (evt.key === "Enter" || evt.key === " ") {
              evt.preventDefault();
              onSelectCase(item.case_id);
            }
          },
        },
        caseCell,
        el("td", {}, el("span", { className: item.call_waiting ? "status-chip status-chip-amber" : statusChipClass(item.status) }, item.call_waiting ? t("dispatcherCallWaitingShort") : tStatus(item.status))),
        el(
          "td",
          { style: "text-align:end;" },
          el(
            "span",
            { className: "mono", style: "font-size:0.78rem;color:var(--ink-2);", dataset: { createdAt: item.created_at } },
            formatElapsed(item.created_at, nowMs)
          )
        )
      );
      tbody.appendChild(tr);
    }
  }

  function tickTimers() {
    const nowMs = Date.now();
    tbody.querySelectorAll("[data-created-at]").forEach((node) => {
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
