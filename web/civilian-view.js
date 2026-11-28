import { api } from "./api.js";
import { applyLocale, locale, translate } from "./language.js";
import { $, label, button, choices, mapBox, coord } from "./ui.js";
import { incidentGlyph } from "./glyphs.js";
import { voiceNote, sendVoiceNote } from "./voice-note.js";

const phrase =
  "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";

const intakeTypes = [
  [
    "Crash",
    "حادثہ (گاڑیاں ٹکرائی ہیں)",
    "Where did it happen? Is anyone injured or trapped?",
  ],
  [
    "Medical",
    "طبی ایمرجنسی",
    "Where is the person and what have you observed?",
  ],
  ["Fire", "آگ لگ گئی ہے", "What is on fire? Is anyone inside?"],
  [
    "Rescue",
    "ریسکیو درکار ہے",
    "Where are the people who need help? Can the crew reach them?",
  ],
  ["Other", "دیگر واقعہ", "Describe what happened and name a nearby landmark."],
];

export function report({
  caller,
  setCaller,
  title,
  initMap,
  setMap,
  cleanup,
  error,
  isCurrent,
  save,
  nav,
}) {
  title(
    "Civilian / Intake",
    "Report an incident",
    "Choose how to contact the rescue desk.",
    '<div class="actions"><a class="button gold demo-cta fixture-only" href="#demo">Run the 60-second demo</a>' +
      (caller ? '<a class="button" href="#ticket">My current ticket</a>' : "") +
      "</div>",
  );
  $("#body").innerHTML = `
    <div class="columns report-layout">
      <div class="report-map">${mapBox()}<p class="mapnote">Tap the scene on the map. You can submit a report without a pin.</p></div>
      <form class="panel" id="intake">
        <fieldset><legend>How would you like to report?</legend>
          <div class="choices intake-modes">
            <label><input type="radio" name="kind" value="manual" checked><span>Choose incident</span></label>
            <label><input type="radio" name="kind" value="note"><span>Voice message</span></label>
            <label><input type="radio" name="kind" value="call"><span>Talk to rescue</span></label>
          </div>
        </fieldset>
        <fieldset id="manual-fields"><legend>What happened?</legend>
          <div class="incident-types">${intakeTypes.map(([name], i) => '<label class="incident-tile"><input type="radio" name="incident" value="' + i + '"><span>' + incidentGlyph(name) + "<b>" + name + "</b></span></label>").join("")}</div>
          <label class="field"><span>Details or nearby landmark</span><textarea maxlength="3800" name="text" dir="auto" aria-describedby="incident-prompt" placeholder="Describe what happened in Urdu or English"></textarea><small id="incident-prompt"></small></label>
        </fieldset>
        <div id="note" hidden></div>
        <p id="call-info" class="fine muted" hidden>Open an in-app voice session and wait for a dispatcher.</p>
        <div id="suggested-desk" class="desk-suggestion" hidden></div>
        <details id="desk-override" class="desk-override" open><summary>Change desk</summary>
          <fieldset><legend>Dispatch desk</legend>${choices("desk", ["rawalpindi", "islamabad"], "rawalpindi")}</fieldset>
        </details>
        <div class="formnote split"><span id="wit" class="fine">Witness location · Optional</span>${button("Share my location", "gps", "textbtn")}</div>
        <div class="sticky"><button class="gold full" type="submit">Send report</button></div>
      </form>
    </div>
    <details class="demoform"><summary>Try the Faizabad training scenario</summary><p>Load a fictional collision at Faizabad Bridge into the report.</p>${button("Load sample report", "sample")}</details>`;
  const form = $("#intake");
  const send = form.querySelector('[type="submit"]');
  const transfer = new AbortController();
  let desk = "rawalpindi",
    pin = null,
    witness = null,
    pending = null,
    noteReady = false,
    deskOverride = false,
    sending = false;
  const recorder = voiceNote($("#note"), (ready) => {
    noteReady = ready;
    syncMode();
  });
  cleanup.push(() => {
    transfer.abort();
    recorder.destroy();
  });
  function suggestDesk() {
    const suggestion = $("#suggested-desk");
    // ponytail: approximate training areas, use authoritative polygons if the API supplies them.
    const local =
      pin &&
      pin[0] >= 72.96 &&
      pin[0] <= 73.21 &&
      pin[1] >= 33.55 &&
      pin[1] <= 33.77;
    if (!local) {
      suggestion.hidden = true;
      $("#desk-override").open = true;
      return;
    }
    const edge = 33.673;
    const suggested = pin[1] >= edge ? "islamabad" : "rawalpindi";
    if (!deskOverride) {
      desk = suggested;
      form.elements.desk.value = desk;
      $("#desk-override").open = Math.abs(pin[1] - edge) < 0.007;
    }
    suggestion.hidden = false;
    suggestion.replaceChildren(
      document.createTextNode(translate("Suggested desk") + " · "),
      Object.assign(document.createElement("strong"), {
        textContent: translate(label(suggested)),
      }),
    );
    $("#mapdesk").textContent = label(desk);
  }
  const setPin = (point) => {
    pin = point;
    suggestDesk();
    setMap({ desk, pin });
    $("#map-foot").textContent = coord(pin);
  };
  initMap({
    desk,
    pin,
    witness,
    assignments: [],
    editable: true,
    onPick: setPin,
  });
  $("#mapdesk").textContent = label(desk);
  $("#map-foot").textContent = "Select a point on the map";
  function syncMode() {
    const kind = form.elements.kind.value;
    $("#manual-fields").hidden = kind !== "manual";
    $("#note").hidden = kind !== "note";
    $("#call-info").hidden = kind !== "call";
    send.textContent = {
      manual: "Send report",
      note: "Send voice message",
      call: "Open in-app call",
    }[kind];
    send.disabled = sending || (kind === "note" && !noteReady);
  }
  form.onchange = (e) => {
    if (e.target.name === "incident")
      $("#incident-prompt").textContent = intakeTypes[e.target.value][2];
    if (e.target.name === "kind") {
      if (form.elements.kind.value !== "note") recorder.discard();
      syncMode();
    }
    if (e.target.name !== "desk") return;
    deskOverride = true;
    desk = e.target.value;
    setMap({ desk, pin });
    $("#mapdesk").textContent = label(desk);
  };
  $("[data-act=sample]").onclick = () => {
    recorder.discard();
    desk = "rawalpindi";
    deskOverride = false;
    form.elements.desk.value = desk;
    form.elements.kind.value = "manual";
    form.elements.incident.value = "0";
    $("#incident-prompt").textContent = intakeTypes[0][2];
    form.elements.text.value = phrase;
    setMap({ desk });
    setPin([73.08694, 33.66444]);
    $("#mapdesk").textContent = "Rawalpindi";
    syncMode();
  };
  $("[data-act=gps]").onclick = () => {
    if (!navigator.geolocation)
      return error(
        "Location is unavailable. You can mark the scene on the map.",
      );
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isCurrent()) return;
        witness = [pos.coords.longitude, pos.coords.latitude];
        setMap({ witness });
        $("#wit").textContent = "Witness location attached";
      },
      (failure) => {
        if (isCurrent())
          error(
            failure.code === 3
              ? "Location request timed out. Try again or use the map."
              : "Location permission unavailable. You can still send a report.",
          );
      },
      { timeout: 9000, maximumAge: 30000 },
    );
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (sending) return;
    const kind = form.elements.kind.value;
    const detail = form.elements.text.value.trim();
    const incident = intakeTypes[form.elements.incident.value]?.[1];
    if (kind === "manual" && !incident && !detail)
      return error("Choose what happened or enter a description.");
    if (kind === "note" && !noteReady) return;
    const request = {
      desk,
      pin,
      witness_pin: witness,
      text:
        kind === "manual"
          ? [incident, detail].filter(Boolean).join("۔ ")
          : null,
    };
    if (!navigator.onLine && kind === "manual") {
      save("ng.outbox", request);
      error(
        "Saved on this device. The training report will be sent when you reconnect.",
      );
      return;
    }
    const signature = JSON.stringify({ kind, request });
    const chunks = kind === "note" ? [...recorder.getAudio()] : [];
    sending = true;
    error("");
    syncMode();
    form.inert = true;
    (async () => {
      try {
        if (pending?.signature !== signature) {
          const res = await api("/cases", null, request);
          pending = {
            signature,
            case_id: res.case_id,
            token: res.caller_token,
          };
        }
        if (transfer.signal.aborted) return;
        const ticket = {
          case_id: pending.case_id,
          token: pending.token,
          intake: kind === "note" ? null : kind,
        };
        setCaller(ticket);
        if (kind === "note") {
          await sendVoiceNote(
            ticket.case_id,
            ticket.token,
            chunks,
            transfer.signal,
          );
          ticket.intake = "note";
          setCaller(ticket);
        }
        if (!transfer.signal.aborted) {
          navigator.vibrate?.(30);
          nav("ticket");
        }
      } catch (e) {
        if (!transfer.signal.aborted) error(e.message);
      } finally {
        form.inert = false;
        sending = false;
        if (!transfer.signal.aborted) syncMode();
      }
    })();
  };
}
