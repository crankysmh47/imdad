import { api } from "./api.js";
import {
  $,
  esc,
  label,
  display,
  badge,
  time,
  eta,
  caseReference,
  panel,
  button,
  mapBox,
  coord,
  assignments,
  facts,
} from "./ui.js";
import {
  getQueue,
  queuePanel,
  renderQueue,
  shiftSummary,
} from "./work-queue.js";
import { mountResizers } from "./work-resize.js";
import { findLandmarks, voiceMeter } from "./dispatch-display.js";

export function queue({
  staff,
  title,
  logout,
  mode,
  initMap,
  setMap,
  watch,
  cleanup,
  isCurrent,
}) {
  title(
    "Rescue Team / Dispatcher",
    label(staff.desk) + " dispatch desk",
    "Reports, scene location and response decisions.",
    logout(),
  );
  $("#body").innerHTML =
    '<div class="workstation">' +
    queuePanel() +
    '<div class="work-resizer" data-resize="queue" tabindex="0" role="separator" aria-label="Resize report queue" aria-orientation="vertical"></div>' +
    '<div class="work-map">' +
    mapBox("Desk coverage") +
    "</div>" +
    '<div class="work-resizer" data-resize="detail" tabindex="0" role="separator" aria-label="Resize case details" aria-orientation="vertical"></div>' +
    '<div class="work-detail">' +
    panel(
      "Case details",
      '<p class="empty">Select a report to see its location, transcript and proposed response.</p>',
    ) +
    '<details><summary>Shift summary</summary><div id="shift-summary"></div><div id="handover"></div></details></div></div>';
  cleanup.push(mountResizers($(".workstation")));
  initMap({ desk: staff.desk, editable: false });
  $("#mapdesk").textContent = label(staff.desk);
  $("#map-foot").textContent = "Select a report";
  let handoverAt = 0;
  watch(
    () => getQueue(staff.token),
    (data) => {
      const newly = renderQueue(data, null);
      const arrival = newly.find((row) => row.pin);
      if (arrival)
        setMap({ arrival: { id: arrival.case_id, pin: arrival.pin } });
      $("#shift-summary").innerHTML = shiftSummary(data);
      if (mode !== "live" || Date.now() - handoverAt < 12000) return;
      handoverAt = Date.now();
      api("/handover", staff.token)
        .then(({ open_cases }) => {
          if (!isCurrent()) return;
          $("#handover").innerHTML = open_cases
            .map(
              (c) =>
                '<p><a href="#desk/' +
                encodeURIComponent(c.case_id) +
                '">' +
                esc(caseReference(c.case_id, staff.desk)) +
                "</a> · " +
                esc(c.unresolved_questions.map(label).join(", ")) +
                "</p>",
            )
            .join("");
        })
        .catch(() => {});
    },
  );
}

const explanations = {
  fixture_crash: "The caller reports a collision.",
  fixture_fire: "The caller reports an active fire.",
  crash_with_injury: "The caller reports a collision with an injury.",
  reported_collision: "The caller reports a collision.",
  medical_emergency: "The caller reports an urgent medical need.",
  active_fire: "The caller reports an active fire.",
  reported_entrapment: "The caller reports someone is trapped.",
  explicit_referral: "The caller requests a referral.",
  explicit_non_emergency: "The report is marked for non-emergency review.",
  insufficient_detail: "The report needs more detail before review.",
};
const fixtureTranslation = new Map([
  [
    "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔",
    "A car and a motorcycle collided near Faizabad Bridge. One person is injured.",
  ],
  ["اب گاڑی میں آگ لگ گئی ہے۔", "The vehicle is now on fire."],
]);
function evidenceQuotes(evidence) {
  if (!evidence.length) return "";
  const preferred =
    [...evidence].reverse().find(({ field }) => field.startsWith("hazards.")) ??
    evidence[0];
  const quote = ({ field, seq, quote }) =>
    "<div><small>" +
    display(field.replace(/^(tags|hazards)\./, "")) +
    ' · <button class="textbtn" data-turn="' +
    Number(seq) +
    '">Turn ' +
    Number(seq) +
    '</button></small><blockquote dir="auto" lang="ur">' +
    esc(quote) +
    "</blockquote></div>";
  const remaining = evidence.filter((item) => item !== preferred);
  return (
    quote(preferred) +
    (remaining.length
      ? '<details class="evidence-more"><summary>All evidence</summary>' +
        remaining.map(quote).join("") +
        "</details>"
      : "")
  );
}

export function desk(
  {
    staff,
    title,
    logout,
    initMap,
    setMap,
    watch,
    cleanup,
    voice,
    writeCase,
    error,
    toast,
  },
  id,
) {
  let active = null;
  const who = { case_id: id, token: staff.token };
  title(
    label(staff.desk) + " desk / Case",
    "Incident workstation",
    caseReference(id, staff.desk),
    logout(),
  );
  $("#body").innerHTML =
    '<section class="dispatch-voice" aria-label="Incident voice channel"><div class="dispatch-voice-heading"><h2>Voice channel</h2><span data-voice-activity></span></div>' +
    '<div class="waveform" id="waveform" aria-hidden="true"></div><div class="voice-zone" id="voice"></div>' +
    '<p id="partial" lang="ur" dir="auto" aria-live="polite"></p><p id="voice-last" dir="auto"></p></section>' +
    '<div class="workstation desk-layout">' +
    queuePanel() +
    '<div class="work-resizer" data-resize="queue" tabindex="0" role="separator" aria-label="Resize report queue" aria-orientation="vertical"></div><div class="work-map">' +
    mapBox("Scene and response") +
    '<div class="actions" id="pin-actions"></div>' +
    '<div id="spoken-place" class="spoken-place" hidden></div>' +
    '<details id="transcript-panel"><summary>Full transcript</summary><div id="turns"></div></details>' +
    '<details><summary>Decision history</summary><div id="events"></div></details>' +
    '</div><div class="work-resizer" data-resize="detail" tabindex="0" role="separator" aria-label="Resize case details" aria-orientation="vertical"></div><div class="work-detail">' +
    panel(
      "Incident brief",
      '<div id="assess" class="skeleton"></div><div id="review"></div>',
    ) +
    '<section class="panel assignment-panel"><div class="split"><h2>Assign a unit</h2>' +
    button("Approve dispatch", "approve", "gold") +
    '</div><div id="ranked-summary"></div><details id="candidate-options"><summary>Ranked units and manual selection</summary><div id="units"></div><label class="field"><span>Decision reason</span><input id="reason" placeholder="Required for a manual decision or override"></label><label class="checkline"><input type="checkbox" id="manual"> Manual decision</label></details></section>' +
    panel("Assigned units", '<div id="assigned"></div>') +
    '<details><summary>Case actions</summary><div id="linked"></div><label class="field"><span>Disposition reason</span><input id="disposition"></label><div id="case-actions" class="actions"></div></details>' +
    "</div></div>";
  cleanup.push(mountResizers($(".workstation")));
  initMap({ desk: staff.desk, editable: false });
  $('[data-act="approve"]').disabled = true;
  const meter = voiceMeter($("#waveform"));
  let provisional = "",
    knownLandmarks = [],
    selectedLandmark = null;
  function renderSpokenPlace() {
    const heard = findLandmarks(provisional);
    const options = heard.length ? heard : knownLandmarks;
    const selected =
      options.find((x) => x.name === selectedLandmark) || options[0];
    setMap({ suggested: selected || null });
    const place = $("#spoken-place");
    place.hidden = !selected;
    if (!selected) return;
    place.innerHTML =
      "<strong>Suggested scene</strong><span>" +
      esc(selected.name) +
      "</span>" +
      (options.length > 1
        ? '<div class="actions">' +
          options.map((x) => button(x.name, "landmark/" + x.name)).join("") +
          "</div>"
        : "") +
      (active?.pin_confirmed
        ? ""
        : "<small>Check the landmark with the caller before confirming the incident pin.</small>");
  }
  voice(id, staff.token, {
    onSignal: meter.draw,
    onDisconnect: meter.reset,
    onTranscript: (t) => {
      provisional = t;
      renderSpokenPlace();
    },
  });
  cleanup.push(meter.reset);
  let opened = false,
    chosenUnit = null;
  watch(
    async () => {
      const selected = await api(
        "/cases/" + encodeURIComponent(id),
        staff.token,
      );
      return { selected, queue: await getQueue(staff.token, selected) };
    },
    ({ selected: c, queue }) => {
      const arrival = renderQueue(queue, id).find((row) => row.pin);
      active = c;
      if (!opened && c.status === "received") {
        opened = true;
        void writeCase(who, "open_review");
      }
      const done = ["closed", "referred"].includes(c.status),
        a = c.assessment;
      setMap({
        pin: c.pin,
        witness: c.witness_pin,
        assignments: c.assignments,
        candidates: c.candidates,
        ...(arrival
          ? { arrival: { id: arrival.case_id, pin: arrival.pin } }
          : {}),
      });
      $("#mapdesk").textContent = label(c.desk);
      $("#map-foot").textContent = coord(c.pin);
      const lastCaller = c.turns
        .filter((turn) => turn.role === "caller")
        .at(-1);
      const recent = [...c.turns]
        .reverse()
        .find(
          (turn) => turn.role === "caller" && findLandmarks(turn.text).length,
        );
      knownLandmarks = findLandmarks(recent?.text || a?.place_text || "");
      $("#voice-last").textContent = lastCaller
        ? lastCaller.text
        : "Awaiting caller audio or report.";
      $("#voice-last").lang =
        lastCaller && /[\u0600-\u06ff]/u.test(lastCaller.text) ? "ur" : "en";
      renderSpokenPlace();
      $("#pin-actions").innerHTML =
        badge(c.status) +
        (c.pin_confirmed
          ? "Scene confirmed"
          : c.status === "received"
            ? button("Start review", "open_review")
            : c.pin && !done
              ? button("Confirm incident pin", "confirm_pin")
              : "Awaiting scene pin");
      $("#turns").innerHTML =
        c.turns
          .map(
            (t) =>
              '<article class="detail" id="turn-' +
              Number(t.seq) +
              '" tabindex="-1"><small>' +
              display(t.role) +
              " · " +
              display(t.source) +
              " · Turn " +
              Number(t.seq) +
              (t.start_ms != null
                ? " · " + (t.start_ms / 1000).toFixed(1) + " s"
                : "") +
              '</small><p dir="auto" lang="ur">' +
              esc(t.text) +
              "</p>" +
              (fixtureTranslation.has(t.text)
                ? '<small lang="en" data-raw>Training translation · ' +
                  esc(fixtureTranslation.get(t.text)) +
                  "</small>"
                : "") +
              "</article>",
          )
          .join("") || "Awaiting a final caller report.";
      $("#assess").className = "";
      $("#assess").innerHTML = a
        ? '<div class="split"><h3>' +
          display(a.action) +
          '</h3><span class="mono">REV ' +
          esc(a.revision) +
          "</span></div>" +
          facts({
            incident: a.tags.map(label).join(", ") || "Unknown",
            location: a.place_text || knownLandmarks[0]?.name,
            people_affected: a.affected,
            priority:
              a.urgency === "prompt_review"
                ? "Needs prompt review"
                : label(a.urgency),
            ...a.hazards,
            resources: a.resources.join(", ") || "None",
            why:
              a.rules
                .map((rule) => explanations[rule] || label(rule))
                .join(" ") || "Unknown",
          }) +
          evidenceQuotes(a.evidence)
        : "<p>Awaiting assessment. Manual dispatch is available after pin confirmation.</p>";
      $("#review").innerHTML = done
        ? ""
        : (lastCaller && a && lastCaller.seq > a.through_seq
            ? '<p class="new-info">New information from caller</p>'
            : "") +
          '<div class="actions">' +
          button("Review new information", "review_new_info") +
          button("Request reconnect", "request_reconnect") +
          "</div>";
      const staffed = new Set(
        c.assignments
          .filter((x) => !["cleared", "declined"].includes(x.status))
          .map((x) => x.capability),
      );
      const requested =
        a?.resources.filter((resource) => !staffed.has(resource)) || [];
      const preferred =
        c.candidates.find((u) => u.unit_id === chosenUnit) ||
        c.candidates.find((u) => requested.includes(u.capability)) ||
        c.candidates.find((u) => a?.resources.includes(u.capability)) ||
        c.candidates[0];
      $("#units").innerHTML =
        c.candidates
          .map(
            (u) =>
              '<label class="unitrow"><input type="radio" name="unit" value="' +
              esc(u.unit_id) +
              '" ' +
              (u === preferred ? "checked" : "") +
              "><strong>" +
              esc(u.unit_id) +
              "</strong> · " +
              display(u.capability) +
              " · " +
              eta(u) +
              " <small>(" +
              display(u.source) +
              ")</small></label>",
          )
          .join("") || "<p>No eligible units for this scene yet.</p>";
      $("[data-act=approve]").disabled =
        done || !c.pin_confirmed || !preferred || !!c.linked_to;
      const showPreferred = (unit) => {
        $("#ranked-summary").innerHTML = unit
          ? '<div class="preferred-unit"><strong>' +
            esc(unit.unit_id) +
            "</strong><span>" +
            display(unit.capability) +
            "</span><span>" +
            eta(unit) +
            "</span><small>" +
            display(unit.source) +
            "</small></div>"
          : '<p class="fine muted">' +
            (c.pin_confirmed
              ? "No eligible units."
              : "Confirm the incident pin to rank units.") +
            "</p>";
      };
      showPreferred(preferred);
      $("#units").onchange = (e) => {
        chosenUnit = e.target.value;
        showPreferred(c.candidates.find((u) => u.unit_id === chosenUnit));
      };
      $("#assigned").innerHTML = assignments(c.assignments);
      $("#events").innerHTML = [...c.events]
        .reverse()
        .map(
          (v) =>
            '<div class="detail"><b>' +
            display(v.type) +
            "</b> · " +
            display(v.actor) +
            " <small>" +
            time(v.at) +
            '</small><div class="fine">' +
            Object.entries(v.detail || {})
              .filter(([, x]) => x != null)
              .map(([k, x]) => display(k) + " · " + esc(x))
              .join(" / ") +
            "</div></div>",
        )
        .join("");
      $("#linked").innerHTML =
        (c.linked_to
          ? '<a href="#desk/' +
            encodeURIComponent(c.linked_to) +
            '">Open primary case</a>'
          : "") +
        (c.linked_cases || [])
          .map(
            (key) =>
              '<p>Linked ticket <a href="#desk/' +
              encodeURIComponent(key) +
              '">' +
              esc(key) +
              "</a></p>",
          )
          .join("") +
        (c.possible_duplicates || [])
          .map(
            (v) =>
              "<p>Possible related report · " +
              esc(v.distance_meters) +
              " m " +
              button("Link " + v.case_id, "link/" + v.case_id) +
              "</p>",
          )
          .join("");
      $("#case-actions").innerHTML = (done ? ["reopen"] : ["refer", "close"])
        .map((x) => button(label(x), x))
        .join("");
    },
  );
  $("#body").onclick = async (e) => {
    const t = e.target.closest("[data-turn]");
    if (t) {
      $("#transcript-panel").open = true;
      const turn = $("#turn-" + t.dataset.turn);
      turn?.focus({ preventScroll: true });
      turn?.scrollIntoView({ block: "center" });
      return;
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act || !active) return;
    if (act.startsWith("landmark/")) {
      selectedLandmark = act.slice(9);
      renderSpokenPlace();
      return;
    }
    let data = {};
    if (act === "approve") {
      const u = active.candidates.find(
        (x) => x.unit_id === $("input[name=unit]:checked")?.value,
      );
      if (!u) return;
      const a = active.assessment;
      data = {
        unit_id: u.unit_id,
        capability: u.capability,
        revision: $("#manual").checked ? null : (a?.revision ?? null),
        reason: $("#reason").value.trim() || null,
      };
      if (
        (data.revision === null || !a?.resources.includes(u.capability)) &&
        !data.reason
      ) {
        $("#candidate-options").open = true;
        $("#reason").focus();
        return error("Enter the reason for this decision.");
      }
    }
    if (["close", "refer", "reopen"].includes(act)) {
      data.reason = $("#disposition").value.trim();
      if (!data.reason) return error("Enter a disposition reason.");
      if (["close", "refer"].includes(act)) {
        if ($("#toast-action").hidden === false) return;
        const timer = setTimeout(() => writeCase(who, act, data), 4100);
        toast("Case action pending.", () => clearTimeout(timer));
        cleanup.push(() => clearTimeout(timer));
        return;
      }
    }
    if (act.startsWith("link/"))
      await writeCase(who, "link_case", { witness_case_id: act.slice(5) });
    else await writeCase(who, act, data);
  };
}
