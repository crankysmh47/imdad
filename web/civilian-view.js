import { api } from "./api.js";
import { translate } from "./language.js";
import { $, label, button, choices, mapBox, coord } from "./ui.js";
import { incidentGlyph } from "./glyphs.js";
import { voiceNote, sendVoiceNote } from "./voice-note.js";
import { liveLocation } from "./live-location.js";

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
  save,
  nav,
}) {
  title(
    "Civilian / Intake",
    "Report an incident",
    "Tell rescue what happened and where.",
    caller ? '<a class="button" href="#ticket">My current ticket</a>' : "",
  );
  $("#body").innerHTML = `
    <div class="columns report-layout">
      <form class="panel" id="intake">
        <div class="intake-contact">
          <div id="note"></div>
          <button type="button" id="intake-call" class="intake-call">${incidentGlyph("Phone")}<span>Call rescue in app</span></button>
          <p class="fine muted" id="call-info">Talk to the training desk over the internet.</p>
        </div>
        <div class="sticky" id="note-send" hidden><button class="gold full" id="send-note" type="submit">Send voice message</button></div>
        <div id="intake-transfer" class="intake-transfer" role="status" hidden></div>
        <button type="button" data-act="gps" class="intake-gps" aria-pressed="false">${incidentGlyph("Location")}<span>Share live location</span></button>
        <p id="wit" class="fine muted" role="status">Optional. Shares where you are with the desk.</p>
        <details id="manual-intake">
          <summary>Write a report instead</summary>
          <fieldset id="manual-fields"><legend>What happened?</legend>
          <div class="incident-types">${intakeTypes.map(([name], i) => '<label class="incident-tile"><input type="radio" name="incident" value="' + i + '"><span>' + incidentGlyph(name) + "<b>" + name + "</b></span></label>").join("")}</div>
          <label class="field"><span>Details or nearby landmark</span><textarea maxlength="3800" name="text" dir="auto" aria-describedby="incident-prompt" placeholder="Describe what happened in Urdu or English"></textarea><small id="incident-prompt"></small></label>
          </fieldset>
          <button type="submit" id="send-manual">Send report</button>
        </details>
        <div id="suggested-desk" class="desk-suggestion" hidden></div>
        <details id="desk-override" class="desk-override"><summary>Change desk</summary>
          <fieldset><legend>Dispatch desk</legend>${choices("desk", ["rawalpindi", "islamabad"], "rawalpindi")}</fieldset>
        </details>
      </form>
      <div class="report-map">${mapBox()}<p class="mapnote">Tap the scene on the map. You can submit a report without a pin.</p></div>
    </div>
    <details class="demoform"><summary>Try the Faizabad training scenario</summary>
      <p>Load a fictional collision at Faizabad Bridge into the report.</p>
      <div class="actions">${button("Load sample report", "sample")}<a class="button fixture-only" href="#demo">Run the 60-second demo</a></div>
    </details>`;
  const form = $("#intake");
  const noteSend = $("#send-note");
  const transferStatus = $("#intake-transfer");
  const gpsButton = $("[data-act=gps]");
  const transfer = new AbortController();
  let desk = "rawalpindi",
    pin = null,
    pending = null,
    noteReady = false,
    deskOverride = false,
    sending = false;
  const recorder = voiceNote($("#note"), (ready) => {
    noteReady = ready;
    $("#note-send").hidden = !ready;
  });
  const gps = liveLocation({
    onPoint: (witnessPoint) => {
      setMap({ witness: witnessPoint, callerLive: Boolean(witnessPoint) });
    },
    onState: (state) => {
      gpsButton.setAttribute("aria-pressed", String(state !== "off"));
      gpsButton.querySelector("span").textContent =
        state === "off" ? "Share live location" : "Stop sharing location";
      $("#wit").textContent = {
        off: "Optional. Shares where you are with the desk.",
        waiting: "Finding your location…",
        ready: "Live location will be shared when you send.",
        paused: "Waiting for a GPS fix…",
      }[state];
    },
    onError: error,
  });
  gpsButton.onclick = () => {
    error("");
    if (gps.enabled) gps.stop(false);
    else gps.start();
  };
  cleanup.push(() => {
    transfer.abort();
    gps.stop(false);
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
    witness: null,
    assignments: [],
    editable: true,
    onPick: setPin,
  });
  $("#mapdesk").textContent = label(desk);
  $("#map-foot").textContent = "Select a point on the map";
  form.onchange = (e) => {
    if (e.target.name === "incident")
      $("#incident-prompt").textContent = intakeTypes[e.target.value][2];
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
    $("#manual-intake").open = true;
    form.elements.incident.value = "0";
    $("#incident-prompt").textContent = intakeTypes[0][2];
    form.elements.text.value = phrase;
    setMap({ desk });
    setPin([73.08694, 33.66444]);
    $("#mapdesk").textContent = "Rawalpindi";
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    submit(e.submitter === noteSend ? "note" : "manual");
  };
  $("#intake-call").onclick = () => submit("call");
  function submitting(message) {
    transferStatus.hidden = !message;
    transferStatus.textContent = message || "";
  }
  function submit(kind) {
    if (sending) return;
    const detail = form.elements.text.value.trim();
    const incident = intakeTypes[form.elements.incident.value]?.[1];
    if (kind === "manual" && !incident && !detail)
      return error("Choose what happened or enter a description.");
    if (kind === "note" && !noteReady) return;
    const request = {
      desk,
      pin,
      witness_pin: null,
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
    const recording = kind === "note" ? recorder.getAudio() : null;
    sending = true;
    error("");
    const controls = [...form.querySelectorAll("button, input, textarea")].filter((el) => !el.disabled);
    controls.forEach((el) => (el.disabled = true));
    submitting(kind === "call" ? "Opening your call…" : "Sending your report…");
    (async () => {
      try {
        if (pending?.signature !== signature || pending.recording !== recording) {
          const res = await api("/cases", null, request);
          pending = {
            signature,
            recording,
            case_id: res.case_id,
            token: res.caller_token,
          };
        }
        if (transfer.signal.aborted) return;
        const ticket = {
          case_id: pending.case_id,
          token: pending.token,
          intake: kind === "note" ? null : kind,
          shareLocation: gps.enabled,
          connectCall: kind === "call",
        };
        setCaller(ticket);
        if (kind === "note") {
          await sendVoiceNote(
            ticket.case_id,
            ticket.token,
            recording,
            transfer.signal,
            () => submitting("Voice received. Transcribing your message…"),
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
        sending = false;
        if (!transfer.signal.aborted) {
          controls.forEach((el) => (el.disabled = false));
          submitting("");
        }
      }
    })();
  }
}
