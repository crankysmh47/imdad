import { api, trackingPath } from "./api.js";
import {
  $,
  esc,
  label,
  display,
  badge,
  time,
  eta,
  caseReference,
  routeDistance,
  panel,
  button,
  mapBox,
  coord,
  assignments,
  facts,
} from "./ui.js";

export function ticket(
  { caller, tracker, title, initMap, setMap, voice, watch, writeCase, toast },
  scoped,
) {
  const who = scoped ? tracker : caller;
  title(
    "Caller portal / Ticket",
    scoped ? "Track a response" : "Your incident ticket",
    scoped ? "" : "Report sent. The dispatch desk will review it.",
    '<a href="#report" class="button">New report</a>',
  );
  if (!who?.case_id || !who.token) {
    $("#body").innerHTML = panel(
      "Tracking unavailable",
      "<p>This tracking link does not match an available case.</p>",
    );
    return;
  }
  $("#body").innerHTML =
    '<div class="ticket-grid pending-case"><div class="ticket-board">' +
    '<h2 class="visually-hidden">Response status</h2><div class="ticket-label"><span>Case reference</span><bdi id="case-ref" class="mono">' +
    esc(caseReference(who.case_id)) +
    "</bdi></div>" +
    '<div id="progress" class="skeleton" aria-live="polite"></div><div id="assigned"></div></div>' +
    '<div class="ticket-map">' +
    mapBox("Response map") +
    '<p class="mapnote">Unit markers show illustrative starting locations. Routes show estimated driving paths.</p><div id="pin-help"></div></div>' +
    (scoped
      ? ""
      : '<div class="ticket-extra">' +
        panel(
          who.intake === "call" ? "In-app call" : "Speak to the desk",
          (who.intake === "call"
            ? '<p class="fine">Join voice and wait for a dispatcher to connect.</p>'
            : "") +
            (who.intake === "note"
              ? '<p class="fine">Your voice message was sent for transcription.</p>'
              : "") +
            '<p id="reconnect"></p><div class="voice-zone" id="voice"></div>',
        ) +
        '<div id="wa"></div></div>') +
    "</div>";
  let pendingPin = null;
  initMap({
    editable: false,
    onPick: (p) => {
      pendingPin = p;
      setMap({ pin: p });
      $("#map-foot").textContent = coord(p);
      $("#pin-help").innerHTML = button("Save corrected scene", "pin");
    },
  });
  if (!scoped)
    voice(
      who.case_id,
      who.token,
      who.intake === "call" ? { joinLabel: "Join voice call" } : {},
    );
  let sharePath = null;
  watch(
    () => api("/cases/" + encodeURIComponent(who.case_id), who.token),
    (c) => {
      $(".ticket-grid").classList.remove("pending-case");
      $("#mapdesk").textContent = label(c.desk);
      $("#map-foot").textContent = coord(pendingPin || c.pin);
      $("#case-ref").textContent = caseReference(c.case_id, c.desk);
      const editable =
        !scoped &&
        !c.assignments.length &&
        !["closed", "referred"].includes(c.status);
      if (!editable) pendingPin = null;
      setMap({
        desk: c.desk,
        pin: pendingPin || c.pin,
        witness: c.witness_pin,
        assignments: c.assignments,
        editable,
      });
      const assigned =
        c.assignments.find((a) => a.status === "en_route") ||
        c.assignments.find((a) =>
          ["assigned", "acknowledged"].includes(a.status),
        );
      $("#progress").className = "response-state";
      $("#progress").innerHTML =
        '<div class="split"><h3>' +
        display(c.status) +
        '</h3><span class="mono">' +
        time(c.updated_at) +
        "</span></div>" +
        (assigned
          ? '<p class="ticket-eta">' + esc(eta(assigned)) + "</p>"
          : "") +
        progressRail(c.status);
      $("#assigned").innerHTML = assignments(c.assignments);
      if (scoped) return;
      $("#reconnect").textContent = c.reconnect_requested
        ? "The dispatcher has asked you to reconnect."
        : "";
      $("#pin-help").innerHTML = editable
        ? pendingPin
          ? button("Save corrected scene", "pin")
          : "<small>Tap the map to correct the scene pin.</small>"
        : "";
      const w = c.whatsapp_preview;
      sharePath = w?.simulated === true ? trackingPath(w.tracking_path) : null;
      $("#wa").innerHTML = sharePath
        ? panel(
            "WhatsApp preview",
            '<div class="message-preview"><span class="status">Simulated</span><p data-raw>' +
              esc(w.text) +
              "</p></div>" +
              '<div class="actions"><a class="button" target="_blank" rel="noopener noreferrer" href="' +
              esc(sharePath) +
              '">Open tracking link</a>' +
              button("Share tracking link", "share", "textbtn") +
              '</div><p class="fine">Expires <bdi>' +
              time(w.expires_at) +
              "</bdi></p>",
          )
        : "";
    },
  );
  $("#body").onclick = async (e) => {
    const action = e.target.closest("[data-act]")?.dataset.act;
    if (action === "pin" && pendingPin)
      await writeCase(who, "set_pin", { pin: pendingPin }, () => {
        pendingPin = null;
      });
    if (action === "share" && sharePath) {
      const link = new URL(sharePath, location.href).href;
      try {
        if (navigator.share)
          await navigator.share({ title: "Nida-Grid tracking", url: link });
        else {
          await navigator.clipboard.writeText(link);
          toast("Tracking link copied.");
        }
      } catch (err) {
        if (err.name === "AbortError") return;
        const field = document.createElement("input");
        field.readOnly = true;
        field.value = link;
        field.setAttribute("aria-label", "Tracking link");
        $("#wa").append(field);
        field.select();
      }
    }
  };
}

function progressRail(status) {
  const stages = [
    "received",
    "under_review",
    "assigned",
    "en_route",
    "arrived",
  ];
  const current = stages.indexOf(status);
  if (current === -1) return "";
  return (
    '<ol class="milestones" aria-label="Response progress">' +
    stages
      .map(
        (stage, i) =>
          '<li class="' +
          (i <= current ? "reached" : "") +
          '" ' +
          (i === current ? 'aria-current="step"' : "") +
          ">" +
          display(stage) +
          "</li>",
      )
      .join("") +
    "</ol>"
  );
}

export function crew({ staff, title, logout, initMap, setMap, watch, write }) {
  title(
    "Rescue Team / Crew",
    "Crew assignments",
    staff.unit_id + " · " + label(staff.desk) + " dispatch desk",
    logout(),
  );
  $("#body").innerHTML =
    '<div class="columns mobile-priority pending-case"><div class="priority">' +
    panel("Your inbox", '<div id="inbox" class="skeleton"></div>') +
    '</div><div class="cartography">' +
    mapBox("Assignment route") +
    "</div></div>";
  initMap({ desk: staff.desk });
  let selected = null,
    rows = [];
  function draw() {
    const a =
      rows.find((v) => v.assignment_id === selected) ||
      rows.find((v) => !["cleared", "declined"].includes(v.status)) ||
      rows[0];
    $(".mobile-priority").classList.remove("pending-case");
    selected = a?.assignment_id;
    setMap({ pin: a?.pin || null, assignments: a ? [a] : [] });
    $("#map-foot").textContent = coord(a?.pin);
    $("#mapdesk").textContent = label(staff.desk);
    $("#inbox").className = "";
    $("#inbox").innerHTML = rows.length
      ? '<label class="field"><span>Assignment</span><select id="choose">' +
        rows
          .map(
            (v) =>
              '<option value="' +
              esc(v.assignment_id) +
              '" ' +
              (v === a ? "selected" : "") +
              ">" +
              esc(v.case_id) +
              " · " +
              display(v.status) +
              "</option>",
          )
          .join("") +
        "</select></label>" +
        assignments([a]) +
        facts({
          ...a.hazards,
          scene: coord(a.pin),
          distance: a.source === "fixture" ? null : routeDistance(a.route),
        }) +
        (a.dispatch_receipt_id
          ? '<details><summary>Dispatch receipt</summary><p class="mono">' +
            esc(a.dispatch_receipt_id) +
            "</p></details>"
          : "") +
        '<div class="actions">' +
        (
          {
            assigned: ["acknowledge", "decline"],
            acknowledged: ["depart"],
            en_route: ["arrive"],
            arrived: ["clear"],
          }[a.status] || []
        )
          .map((x) => button(label(x), x, x === "decline" ? "" : "primary"))
          .join("") +
        "</div>"
      : '<p class="empty">Your unit is signed in. Assigned cases will appear here.</p>';
  }
  watch(
    () => api("/crew/assignments", staff.token),
    (data) => {
      rows = data.assignments;
      draw();
    },
  );
  $("#body").onchange = (e) => {
    if (e.target.id === "choose") {
      selected = e.target.value;
      draw();
    }
  };
  $("#body").onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act)
      write(
        "/crew/assignments/" + encodeURIComponent(selected) + "/actions",
        staff.token,
        act,
      );
  };
}
