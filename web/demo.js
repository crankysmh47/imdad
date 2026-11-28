import { api, trackingPath } from "./api.js";
import { $, caseReference, esc, eta } from "./ui.js";
import { sendVoiceNote } from "./voice-note.js";

const scene = [73.08694, 33.66444];
const drill =
  "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";

export function mountDemo({ setMap, openTicket, mode }) {
  const form = $("#demo-form"),
    abort = new AbortController();
  let run = null,
    assignment = null,
    caseId = null,
    secret;
  const log = (index, detail) => {
    const row = document.querySelectorAll(".demo-steps li")[index];
    row.dataset.complete = "true";
    row.querySelector("p").textContent = detail;
  };
  const action = (path, token, name, data = {}) =>
    api(path, token, { action: name, action_id: crypto.randomUUID(), ...data });
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const proceed = () => abort.signal.throwIfAborted();
  function clear() {
    document.querySelectorAll(".demo-steps li").forEach((row) => {
      row.removeAttribute("data-complete");
      row.querySelector("p").textContent = "";
    });
    $("#demo-report").textContent = drill;
    $("#demo-error").textContent = "";
    $("#demo-tracker").hidden = true;
    $("#demo-open-ticket").hidden = true;
    $("#demo-restart").hidden = true;
    $("#demo-now").textContent = "Ready for training";
    form.hidden = mode !== "fixture";
    setMap({ pin: scene, assignments: [] });
  }
  clear();
  const submit = form.querySelector("[type=submit]");
  if (mode !== "fixture") {
    form.hidden = true;
    $("#demo-error").textContent =
      "The walkthrough runs in fixture mode. Use the civilian and rescue workspaces with live accounts.";
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (run) return;
    secret = form.elements.passcode.value;
    form.elements.passcode.value = "";
    if (!secret) return;
    submit.disabled = true;
    clear();
    run = new AbortController();
    const activeRun = run;
    try {
      const desk = await api("/session", null, {
        role: "dispatcher",
        id: form.elements.desk.value.trim(),
        passcode: secret,
      });
      proceed();
      if (desk.desk !== "rawalpindi")
        throw new Error("Use the Rawalpindi fixture desk for this scenario.");
      const result = await api("/cases", null, {
        desk: desk.desk,
        pin: scene,
        witness_pin: null,
        text: null,
      });
      proceed();
      caseId = result.case_id;
      const resource = "/cases/" + encodeURIComponent(caseId);
      log(0, caseReference(caseId, desk.desk));
      $("#demo-now").textContent = "Report received";
      // A silent PCM fixture exercises the same wire protocol. The server supplies the scripted Urdu turn.
      await sendVoiceNote(
        caseId,
        result.caller_token,
        [new ArrayBuffer(6400)],
        abort.signal,
      );
      const token = desk.token;
      let reviewed;
      for (let tries = 0; tries < 10; tries++) {
        proceed();
        reviewed = await api(resource, token);
        if (
          reviewed.assessment?.through_seq &&
          reviewed.turns.some((turn) => turn.source === "voice")
        )
          break;
        await delay(200);
      }
      if (!reviewed?.assessment)
        throw new Error(
          "The training transcript did not arrive. Start a fresh run.",
        );
      $("#demo-report").textContent = reviewed.turns.at(-1).text;
      log(
        1,
        reviewed.assessment.evidence.find((e) => e.field === "hazards.injury")
          ?.quote || "Transcript ready",
      );
      $("#demo-now").textContent = "Incident reviewed";
      await delay(620);
      proceed();
      reviewed = await action(resource + "/actions", token, "confirm_pin");
      const unit = reviewed.candidates.find(
        (row) => row.capability === "ambulance",
      );
      if (!unit)
        throw new Error(
          "No fixture ambulance is available. Finish or clear existing training assignments.",
        );
      let assigned = await action(resource + "/actions", token, "approve", {
        unit_id: unit.unit_id,
        capability: unit.capability,
        revision: reviewed.assessment.revision,
      });
      proceed();
      assignment = assigned.assignments.find(
        (row) => row.unit_id === unit.unit_id,
      );
      setMap({
        pin: scene,
        assignments: [assignment],
        candidates: reviewed.candidates.filter(
          (row) => row.unit_id !== unit.unit_id,
        ),
      });
      $("#demo-now").textContent = "Unit assigned";
      log(2, unit.unit_id + " · " + eta(unit));
      const crew = await api("/session", null, {
        role: "crew",
        id: unit.unit_id,
        passcode: secret,
      });
      secret = "";
      proceed();
      const trip =
        "/crew/assignments/" +
        encodeURIComponent(assignment.assignment_id) +
        "/actions";
      await action(trip, crew.token, "acknowledge");
      await delay(640);
      proceed();
      assignment = await action(trip, crew.token, "depart");
      assigned = await api(resource, result.caller_token);
      proceed();
      $("#demo-now").textContent = "En route";
      log(3, "Caller tracker updated");
      setMap({ pin: scene, assignments: [assignment], candidates: [] });
      const preview = trackingPath(assigned.whatsapp_preview?.tracking_path);
      if (preview) {
        const link = $("#demo-tracker");
        link.href = preview;
        link.hidden = false;
      }
      form.hidden = true;
      $("#demo-open-ticket").hidden = false;
      $("#demo-open-ticket").onclick = () =>
        openTicket({
          case_id: caseId,
          token: result.caller_token,
          intake: "manual",
        });
      const reset = $("#demo-restart");
      reset.hidden = false;
      reset.onclick = async () => {
        reset.disabled = true;
        try {
          await action(trip, crew.token, "arrive");
          await action(trip, crew.token, "clear");
          await action(resource + "/actions", token, "close", {
            reason: "Training demonstration complete",
          });
          clear();
        } catch (err) {
          $("#demo-error").textContent = err.message;
        } finally {
          reset.disabled = false;
        }
      };
    } catch (err) {
      if (!abort.signal.aborted) $("#demo-error").textContent = err.message;
    } finally {
      secret = "";
      if (run === activeRun) run = null;
      submit.disabled = false;
    }
  };
  return () => {
    abort.abort();
    secret = "";
    form.onsubmit = null;
  };
}

export const demoBody = (map) =>
  '<div class="columns demo-layout"><div>' +
  map +
  '<blockquote id="demo-report" dir="rtl" lang="ur" data-raw></blockquote></div><div class="panel"><h2 id="demo-now">Ready for training</h2>' +
  "<p>Follow a fictional Faizabad collision across the civilian, dispatch and crew views. The fixture supplies the Urdu voice transcript.</p>" +
  '<ol class="demo-steps"><li><strong>Civilian sends a report</strong><p></p></li><li><strong>Dispatcher reviews the Urdu evidence</strong><p></p></li><li><strong>Dispatcher approves an ambulance</strong><p></p></li><li><strong>Crew departs and tracker updates</strong><p></p></li></ol>' +
  '<form id="demo-form"><label class="field"><span>Fixture dispatcher ID</span><input name="desk" value="rawalpindi" autocomplete="username" required></label>' +
  '<label class="field"><span>Fixture passcode</span><input name="passcode" type="password" required autocomplete="current-password"></label>' +
  '<p class="fine muted">Training fixture passcode <b>fixture</b></p><button class="gold full" type="submit">Run scenario</button></form>' +
  '<p id="demo-error" role="alert"></p><div class="actions"><a id="demo-tracker" class="button" target="_blank" rel="noopener noreferrer" hidden>Open tracking link</a>' +
  '<button id="demo-open-ticket" type="button" hidden>Open caller ticket</button><button id="demo-restart" type="button" hidden>Reset training run</button></div></div></div>';
