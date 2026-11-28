/**
 * Clean 3-column "Incoming reports" queue table pane for Nida-Grid dispatcher:
 * Columns: Case (mono ticket + subtle type subline), Status chip, Elapsed timer.
 * Fits cleanly in 310px without horizontal scroll or crowding.
 */

import { el, clearNode, bdiMono, formatHumanCaseId, formatElapsed } from "../core/utils.js";
import { getState } from "../core/store.js";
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
  let lastOrder = "";
  const rows = new Map();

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
      liveRegion.textContent = t("queueNewReports") + " " + (sorted.length - lastCount);
    }
    lastCount = sorted.length;

    const order = sorted.map(({ case_id }) => case_id).join(",");
    const animateOrder = order !== lastOrder && !getState().reducedMotion && tableWrap.clientHeight > 0 && !document.hidden;
    const before = animateOrder ? new Map([...rows].map(([id, { tr }]) => [id, tr.getBoundingClientRect().top])) : null;
    lastOrder = order;
    const selectedRow = document.activeElement;
    const active = new Set(sorted.map(({ case_id }) => case_id));
    for (const [id, row] of rows) {
      if (!active.has(id)) { row.tr.remove(); rows.delete(id); }
    }

    if (!sorted.length) {
      if (tbody.childElementCount) return;
      const emptyBox = el("div", { className: "queue-empty-box" },
        el("div", { className: "queue-empty-text" }, t("queueEmpty")),
        typeof onCreateSample === "function"
          ? el("button", { type: "button", className: "underlined-action queue-sample-link", onClick: onCreateSample }, t("createSampleCaseLink"))
          : null);
      tbody.append(el("tr", { className: "queue-empty-row" }, el("td", { colspan: "3" }, emptyBox)));
      return;
    }

    tbody.querySelector(".queue-empty-row")?.remove();
    const now = Date.now();
    let waitingTicket = "";
    for (const [index, item] of sorted.entries()) {
      const id = item.case_id;
      const detail = detailsMap[id];
      const humanId = formatHumanCaseId(id, item.desk);
      let row = rows.get(id);
      if (!row) {
        const ticket = el("div", { className: "queue-case-id" }, bdiMono(humanId));
        const type = el("div", { className: "queue-case-type hidden" });
        const status = el("span");
        const elapsed = el("span", { className: "mono queue-elapsed", dataset: { createdAt: item.created_at } });
        const tr = el("tr", {
          tabindex: "0", dataset: { caseId: id },
          onClick: () => onSelectCase(id),
          onKeydown: (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelectCase(id);
            }
          },
        }, el("td", {}, ticket, type), el("td", {}, status), el("td", { style: "text-align:end" }, elapsed));
        row = { tr, type, status, elapsed, waiting: false };
        rows.set(id, row);
        if (newCaseIds.has(id) && !item.call_waiting) tr.classList.add("motion-incoming-row");
      }
      const type = detail?.operator_details?.category
        ? t("type_" + detail.operator_details.category) : (detail?.assessment?.tags || []).join(" · ");
      if (row.type.textContent !== type) row.type.textContent = type;
      row.type.classList.toggle("hidden", !type);
      row.tr.classList.toggle("is-new", newCaseIds.has(id));
      row.tr.setAttribute("aria-selected", String(id === selectedCaseId));
      const waiting = Boolean(item.call_waiting);
      const statusText = waiting ? t("dispatcherCallWaitingShort") : tStatus(item.status);
      if (row.status.textContent !== statusText) row.status.textContent = statusText;
      row.status.className = waiting ? "status-chip status-chip-amber" : statusChipClass(item.status);
      if (waiting !== row.waiting) {
        row.waiting = waiting;
        row.tr.classList.toggle("motion-incoming-call", waiting);
        if (waiting) waitingTicket = humanId;
      }
      row.elapsed.textContent = formatElapsed(item.created_at, now);
      if (tbody.children[index] !== row.tr) tbody.insertBefore(row.tr, tbody.children[index] || null);
    }
    if (waitingTicket) liveRegion.textContent = t("dispatcherCallWaitingShort") + " " + waitingTicket;
    if (tbody.contains(selectedRow) && document.activeElement !== selectedRow) selectedRow.focus({ preventScroll: true });
    if (before) {
      for (const [id, row] of rows) {
        if (!before.has(id)) continue;
        row.movement?.cancel();
        const offset = before.get(id) - row.tr.getBoundingClientRect().top;
        if (typeof row.tr.animate === "function" && Math.abs(offset) > 1 && Math.abs(offset) < tableWrap.clientHeight) {
          row.movement = row.tr.animate([{ transform: "translateY(" + offset + "px)" }, { transform: "none" }], {
            duration: 210, easing: "cubic-bezier(.2,.8,.2,1)",
          });
        }
      }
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
    stopMotion: () => rows.forEach((row) => row.movement?.cancel()),
    render,
    tickTimers,
    setDrawerOpen,
    isCollapsed: () => collapsed,
  };
}
