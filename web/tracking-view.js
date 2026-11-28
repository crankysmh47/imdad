import { api, trackingPath } from "./api.js";
import { incidentGlyph } from "./glyphs.js";
import { liveLocation } from "./live-location.js";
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
  { caller, tracker, title, initMap, setMap, voice, watch, writeCase, toast, cleanup, setCaller },
  scoped,
) {
  const who = scoped ? tracker : caller;
  title(
    "Caller portal / Ticket",
    scoped ? "Track a response" : "Your incident ticket",
    scoped ? "" : "Follow your report and the rescue response.",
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
    (!scoped && who.intake === "note"
      ? '<div class="voice-receipt" role="status">' + incidentGlyph("Receipt") +
        '<div><strong>Voice report received</strong><p>Your message is ready for the dispatch desk to review.</p></div></div>'
      : "") +
    '<h2 class="visually-hidden">Response status</h2><div class="ticket-label"><span>Case reference</span><bdi id="case-ref" class="mono">' +
    esc(caseReference(who.case_id)) +
    "</bdi></div>" +
    '<div id="progress" class="skeleton" aria-live="polite"></div><div id="assigned"></div></div>' +
    '<div class="ticket-map">' +
    mapBox("Response map") +
    '<p class="mapnote" id="response-map-note">Unit markers show illustrative starting locations. Routes show estimated driving paths.</p><div id="crew-live"></div><div id="pin-help"></div></div>' +
    (scoped
      ? ""
      : '<div class="ticket-extra">' +
        panel(
          who.intake === "call" ? "In-app call" : "Speak to the desk",
          (who.intake === "call"
            ? '<p class="fine">Hold to talk. The dispatcher can join from the rescue desk.</p>'
            : "") +
            '<p id="reconnect"></p><div class="voice-zone" id="voice"></div>' +
            '<div id="ticket-gps" class="location-controls">' +
            button("Share live location", "gps") +
            '<p class="fine muted" role="status"></p></div>',
        ) +
        '<div id="wa"></div></div>') +
    "</div>";
  let pendingPin = null;
  let gps;
  initMap({
    editable: false,
    onPick: (p) => {
      pendingPin = p;
      setMap({ pin: p });
      $("#map-foot").textContent = coord(p);
      $("#pin-help").innerHTML = button("Save corrected scene", "pin");
    },
  });
  if (!scoped) {
    voice(
      who.case_id,
      who.token,
      who.intake === "call"
        ? { joinLabel: "Join voice call", autoConnect: who.connectCall }
        : {},
    );
    if (who.connectCall) {
      who.connectCall = false;
      setCaller(who);
    }
    const locationButton = $("#ticket-gps button");
    gps = liveLocation({
      path: "/cases/" + encodeURIComponent(who.case_id) + "/location",
      token: who.token,
      onState: (state) => renderLocationControl($("#ticket-gps"), state),
      onError: toast,
    });
    locationButton.onclick = () => {
      if (gps.enabled) gps.stop();
      else gps.start();
    };
    if (who.shareLocation) {
      who.shareLocation = false;
      setCaller(who);
      gps.start();
    }
    cleanup.push(() => gps.stop());
  }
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
      const terminal = ["closed", "referred"].includes(c.status);
      if (!scoped) {
        $("#ticket-gps").hidden = terminal;
        if (terminal && gps.enabled) gps.stop();
      }
      const spoken = c.spoken_scene && !c.pin_confirmed && !pendingPin;
      setMap({
        desk: c.desk,
        pin: spoken ? null : pendingPin || c.pin,
        suggested: spoken ? { name: c.spoken_scene, point: c.pin } : null,
        witness: c.caller_gps?.point || c.witness_pin,
        callerLive: Boolean(c.caller_gps),
        assignments: c.assignments,
        editable,
      });
      const assigned =
        c.assignments.find((a) => a.status === "en_route") ||
        c.assignments.find((a) =>
          ["assigned", "acknowledged"].includes(a.status),
        );
      $("#progress").className = "response-state";
      const progress =
        '<div class="split"><h3>' +
        display(c.status) +
        '</h3><span class="mono">' +
        time(c.updated_at) +
        "</span></div>" +
        (assigned
          ? '<p class="ticket-eta">' + esc(eta(assigned)) + "</p>"
          : "") +
        progressRail(c.status);
      if ($("#progress").dataset.content !== progress) {
        $("#progress").dataset.content = progress;
        $("#progress").innerHTML = progress;
      }
      $("#assigned").innerHTML = assignments(c.assignments);
      const live = c.assignments.filter((a) => a.crew_gps);
      $("#response-map-note").textContent = live.length
        ? "Live crew markers come from the crew’s device. Routes are estimates."
        : "Live crew location unavailable. The map shows starting locations and estimated routes.";
      $("#crew-live").innerHTML = live.length
        ? '<ul class="crew-live-list">' + live.map((a) =>
            '<li><strong>' + esc(a.unit_id) + '</strong><span>Live crew location</span><bdi>' +
            time(a.crew_gps.at) + '</bdi></li>',
          ).join("") + "</ul>"
        : "";
      if (scoped) return;
      $("#reconnect").textContent = c.reconnect_requested
        ? "The dispatcher has asked you to reconnect."
        : "";
      $("#pin-help").innerHTML = editable
        ? pendingPin
          ? button("Save corrected scene", "pin")
          : spoken
            ? "<small>Suggested from your voice report. Tap the map if the scene is elsewhere.</small>"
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
  if (current === -1) {
    return '<p class="fine">' +
      (status === "closed" ? "This report is closed." : "The dispatch desk referred this report.") +
      "</p>";
  }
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

function renderLocationControl(el, state) {
  const toggle = el.querySelector("button");
  toggle.setAttribute("aria-pressed", String(state !== "off"));
  toggle.textContent = state === "off" ? "Share live location" : "Stop sharing location";
  el.querySelector("[role=status]").textContent = {
    off: "Location is only shared while this page is open.",
    waiting: "Finding your location…",
    live: "Sharing live location",
    paused: "Waiting for a GPS fix or connection…",
  }[state];
}

export function crew({ staff, title, logout, initMap, setMap, watch, write, cleanup, toast }) {
  title(
    "Rescue Team / Crew",
    "Crew assignments",
    staff.unit_id + " · " + label(staff.desk) + " dispatch desk",
    logout(),
  );
  $("#body").innerHTML =
    '<div class="columns mobile-priority pending-case"><div class="priority">' +
    panel("Your inbox", '<div id="inbox" class="skeleton"></div>' +
      '<div class="location-controls" id="crew-gps" hidden>' +
      button("Share live location", "crew-gps") +
      '<p class="fine muted" role="status"></p></div>') +
    '</div><div class="cartography">' +
    mapBox("Assignment route") +
    "</div></div>";
  initMap({ desk: staff.desk });
  let selected = null,
    rows = [],
    gps,
    gpsAssignment;
  const locationPanel = $("#crew-gps");
  cleanup.push(() => gps?.stop());
  function draw() {
    const a =
      rows.find((v) => v.assignment_id === selected) ||
      rows.find((v) => !["cleared", "declined"].includes(v.status)) ||
      rows[0];
    $(".mobile-priority").classList.remove("pending-case");
    selected = a?.assignment_id;
    const canShare = a && ["acknowledged", "en_route", "arrived"].includes(a.status);
    const target = canShare ? a.assignment_id : null;
    if (target !== gpsAssignment) {
      gps?.stop();
      gpsAssignment = target;
      locationPanel.hidden = !target;
      gps = target ? liveLocation({
        path: "/crew/assignments/" + encodeURIComponent(target) + "/location",
        token: staff.token,
        onState: (state) => renderLocationControl(locationPanel, state),
        onError: toast,
      }) : null;
      renderLocationControl(locationPanel, "off");
    }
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
    if (act === "crew-gps") {
      if (gps?.enabled) gps.stop();
      else gps?.start();
      return;
    }
    if (act)
      write(
        "/crew/assignments/" + encodeURIComponent(selected) + "/actions",
        staff.token,
        act,
      );
  };
}
