import { api } from "./api.js";
import { caseReference, display, esc, eta, time } from "./ui.js";
import { translate } from "./language.js";
import { findLandmarks } from "./dispatch-display.js";

let rowsByToken = new Map();
const priority = { prompt_review: 0, standard_review: 1, unknown: 2 };
const inactive = new Set(["closed", "referred"]);
export function resetQueue() {
  rowsByToken.clear();
}

export async function getQueue(token, current) {
  const { cases } = await api("/cases", token);
  const seen = rowsByToken.get(token) || new Map();
  rowsByToken = new Map([[token, seen]]);
  const latest = cases
    .toSorted(
      (a, b) =>
        Number(inactive.has(a.status)) - Number(inactive.has(b.status)) ||
        b.created_at.localeCompare(a.created_at),
    )
    .slice(0, 24);
  const live = new Set(latest.map((row) => row.case_id));
  for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
  if (current)
    seen.set(current.case_id, {
      value: current,
      fetched: Date.now(),
      status: current.status,
    });
  const stale = latest.filter(
    (row) =>
      !inactive.has(row.status) &&
      row.case_id !== current?.case_id &&
      (seen.get(row.case_id)?.status !== row.status ||
        Date.now() - seen.get(row.case_id).fetched > 12000),
  );
  await Promise.allSettled(
    stale.slice(0, 4).map(async (row) => {
      const data = await api(
        "/cases/" + encodeURIComponent(row.case_id),
        token,
      );
      seen.set(row.case_id, {
        value: data,
        fetched: Date.now(),
        status: row.status,
      });
    }),
  );
  return {
    total: cases.length,
    cases: latest
      .map((row) => {
        const c = seen.get(row.case_id)?.value;
        const last = c?.turns?.filter((t) => t.role === "caller").at(-1);
        return {
          ...row,
          urgency: c?.assessment?.urgency || "unknown",
          tag: c?.assessment?.tags?.[0],
          place:
            c?.assessment?.place_text ||
            findLandmarks(last?.text || "")[0]?.name,
          pin: c?.pin,
          linked_to: c?.linked_to,
          assignments: c?.assignments || [],
        };
      })
      .sort(
        (a, b) =>
          Number(inactive.has(a.status)) - Number(inactive.has(b.status)) ||
          (priority[a.urgency] ?? 2) - (priority[b.urgency] ?? 2) ||
          Number(a.status !== "received") - Number(b.status !== "received") ||
          b.created_at.localeCompare(a.created_at),
      ),
  };
}

export function queuePanel() {
  return '<aside class="work-queue" aria-label="Incoming reports"><div class="work-heading"><h2>Incoming reports</h2><span id="queue-count"></span></div><p class="queue-sort">Priority, then newest</p><div id="queue-new" class="visually-hidden" aria-live="polite"></div><div id="case-rows"><div class="skeleton queue-skeleton" aria-label="Loading reports"></div></div></aside>';
}

export function renderQueue(data, caseId) {
  const el = document.querySelector("#case-rows");
  if (!el) return [];
  const known = new Set(
    [...el.querySelectorAll("[data-case]")].map((row) => row.dataset.case),
  );
  const previous = el.dataset.loaded === "true";
  const focused = el.contains(document.activeElement)
    ? document.activeElement.dataset.case
    : null;
  const rows = data.cases;
  const primary = rows.filter(
    (row) =>
      !row.linked_to ||
      !rows.some((primary) => primary.case_id === row.linked_to),
  );
  const ordered = primary.flatMap((row) => [
    row,
    ...rows.filter((child) => child.linked_to === row.case_id),
  ]);
  const newRows = previous
    ? rows.filter((row) => row.status === "received" && !known.has(row.case_id))
    : [];
  const content = ordered
    .map((row) => {
      const current = row.case_id === caseId;
      const labels =
        row.place ||
        (row.pin
          ? row.pin[1].toFixed(3) + "°N · " + row.pin[0].toFixed(3) + "°E"
          : "Location pending");
      return (
        '<a class="queue-row' +
        (newRows.includes(row) ? " new-arrival" : "") +
        (row.linked_to ? " linked-report" : "") +
        '" data-case="' +
        esc(row.case_id) +
        '" href="#desk/' +
        encodeURIComponent(row.case_id) +
        '" ' +
        (current ? 'aria-current="page"' : "") +
        '><span class="row-topic"><strong>' +
        (row.tag ? display(row.tag) : "New report") +
        '</strong><span class="mono" data-age="' +
        esc(row.created_at) +
        '"></span></span>' +
        '<span class="row-area" dir="auto">' +
        esc(labels) +
        '</span><span class="row-meta"><bdi class="mono">' +
        esc(caseReference(row.case_id, row.desk)) +
        '</bdi><span class="queue-priority" data-priority="' +
        esc(row.urgency) +
        '">' +
        (row.urgency === "prompt_review"
          ? "Prompt review"
          : display(row.status)) +
        "</span></span></a>"
      );
    })
    .join("");
  el.innerHTML =
    content ||
    '<p class="empty">Waiting for reports. New tickets appear here automatically.</p>';
  el.dataset.loaded = "true";
  document.querySelector("#queue-count").textContent = String(data.total);
  if (newRows.length)
    document.querySelector("#queue-new").textContent = translate(
      "New report received.",
    );
  if (focused)
    [...el.querySelectorAll("[data-case]")]
      .find((a) => a.dataset.case === focused)
      ?.focus({ preventScroll: true });
  tickAges();
  return newRows;
}

export function tickAges() {
  for (const el of document.querySelectorAll("[data-age]")) {
    const seconds = Math.max(
      0,
      Math.floor((Date.now() - Date.parse(el.dataset.age)) / 1000),
    );
    if (!Number.isFinite(seconds)) continue;
    const minutes = Math.floor(seconds / 60);
    const value =
      minutes >= 60
        ? Math.floor(minutes / 60) + "h " + (minutes % 60) + "m"
        : minutes >= 1
          ? minutes + "m"
          : seconds + "s";
    if (el.textContent !== value) el.textContent = value;
    el.dataset.band = minutes >= 10 ? "old" : "fresh";
  }
}

export function shiftSummary({ cases }) {
  const records = cases
    .flatMap((row) => row.assignments)
    .filter((a) => Number.isFinite(a.eta_seconds));
  const estimates = records.map((a) => a.eta_seconds).sort((a, b) => a - b);
  const middle = Math.floor(estimates.length / 2);
  const median =
    estimates.length % 2
      ? estimates[middle]
      : (estimates[middle - 1] + estimates[middle]) / 2;
  const groups = Map.groupBy(cases, (row) => row.tag || "other");
  return (
    '<dl class="shift-metrics"><dt>Open reports</dt><dd>' +
    cases.filter((row) => !inactive.has(row.status)).length +
    "</dd><dt>Median assigned drive estimate</dt><dd>" +
    esc(eta({ eta_seconds: Number.isFinite(median) ? median : null })) +
    "</dd></dl>" +
    '<div class="shift-plot" aria-label="Reports by incident type">' +
    [...groups]
      .map(
        ([tag, rows]) =>
          "<div><span>" +
          display(tag) +
          '</span><meter min="0" max="' +
          cases.length +
          '" value="' +
          rows.length +
          '">' +
          rows.length +
          '</meter><span class="mono">' +
          rows.length +
          "</span></div>",
      )
      .join("") +
    "</div>"
  );
}
