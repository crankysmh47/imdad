import { api, cancelReads, requestError, trackingPath } from "./api.js";
import { applyLocale, locale, translate, watchLocale } from "./language.js";
import { incidentGlyph } from "./glyphs.js";
import { $, esc, label, display, badge, time, eta, caseReference, routeDistance } from "./ui.js";
import { getQueue, queuePanel, renderQueue, resetQueue, shiftSummary, tickAges } from "./work-queue.js";
import { mountResizers } from "./work-resize.js";
let loadMap;
const clientPref = (key, fallback) => localStorage.getItem("nida."+key) ?? fallback;
const currentScope = () => location.hash === "#caller" && tracker ? "tracking" : staffRoute() ? "staff" : "caller";
const staffRoute = () => ["staff","dispatcher","queue","desk","crew"].includes(location.hash.slice(1).split("/")[0]);
import { mountVoice } from "./voice.js";
import { voiceNote, sendVoiceNote } from "./voice-note.js";
import { findLandmarks, voiceMeter } from "./dispatch-display.js";

const panel = (title, html) =>
  '<section class="panel"><h2>' + title + "</h2>" + html + "</section>";
const button = (name, act, style = "") =>
  '<button type="button" class="' +
  style +
  '" data-act="' +
  esc(act) +
  '">' +
  esc(name) +
  "</button>";
const choices = (name, items, selected) =>
  '<div class="choices">' +
  items
    .map(
      (item) =>
        '<label><input type="radio" name="' +
        name +
        '" value="' +
        item +
        '" ' +
        (item === selected ? "checked" : "") +
        "><span>" +
        display(item) +
        "</span></label>",
    )
    .join("") +
  "</div>";
const mapBox = (title = "Incident map") =>
  '<section class="mapframe"><div class="sectionbar"><h2>' +
  title +
  '</h2><span class="meta" id="mapdesk">Twin Cities</span></div><div id="map" class="maparea" aria-label="' +
  title +
  '"></div><div class="legend"><span><i class="square"></i>Incident location</span><span id="map-foot">Awaiting scene pin</span></div></section>';
const read = (key) => JSON.parse(sessionStorage.getItem(key) || "null");
const save = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
let staff = read("ng.staff"),
  caller = read("ng.caller"),
  mode = "",
  generation = 0,
  cleanup = [],
  refresh = async () => {},
  active = null,
  map = null,
  mapOpts = {},
  busy = false;
let retryAction = null;
const qs = new URLSearchParams(location.search);
let tracker = qs.has("track")
  ? { token: qs.get("track"), case_id: qs.get("case") }
  : null;
if (tracker) {
  save("ng.tracking", tracker);
  history.replaceState(null, "", "/#caller");
}
if (location.hash === "#caller" && !tracker) tracker = read("ng.tracking");
function error(msg) {
  $("#alert").hidden = !msg;
  $("#alert-text").textContent = msg || "";
  $("#alert-retry").hidden = !msg;
}
function showError(e, scope = currentScope()) {
  if (e.name === "AbortError") return;
  if (e.status === 401 && scope === "staff" && staff) {
    staff = null;
    sessionStorage.removeItem("ng.staff");
    nav("staff");
    setTimeout(() => error(requestError(e, "staff")), 0);
    return;
  }
  error(requestError(e, scope));
}
function setTheme() {
  const pref = clientPref("theme","auto");
  const ops = ["queue","desk","crew","staff"].includes(document.body.dataset.screen);
  document.body.dataset.theme = pref === "auto" ? (ops ? "dark" : "light") : pref;
  $("#theme-switch").textContent = document.body.dataset.theme === "dark" ? "Light" : "Dark";
}
function watch(load, draw) {
  const version = generation;
  let reading = false,
    last = "", failed = false;
  const tick = async () => {
    if (reading || version !== generation) return;
    reading = true;
    try {
      const started = performance.now();
      const data = await load();
      if (version !== generation) return;
      if (failed) {error("");failed = false;}
      $("#connection").dataset.state = "online";
      $("#connection").textContent = translate("Online")+" · "+Math.round(performance.now()-started)+" ms";
      const key = JSON.stringify(data);
      if (key !== last) {
        draw(data);
        last = key;
      }
    } catch (e) {
      if (version === generation && e.name !== "AbortError") {
        failed = true;
        $("#connection").dataset.state = navigator.onLine ? "reconnecting" : "offline";
        $("#connection").textContent = translate(navigator.onLine ? "Reconnecting" : "Offline");
        showError(e);
      }
    } finally {
      reading = false;
    }
  };
  refresh = tick;
  tick();
  const timer = setInterval(tick, 1050);
  cleanup.push(() => clearInterval(timer));
}
function title(crumb, name, sub, extra = "") {
  $("#crumb").textContent = crumb;
  $("#title").innerHTML =
    '<div class="intro"><div><h1>' +
    esc(name) +
    "</h1><p>" +
    esc(sub) +
    "</p></div>" +
    extra +
    "</div>";
  document.title = translate(name) + " | Nida-Grid";
}
function initMap(options) {
  mapOpts = {...options,locale:locale(),lowData:clientPref("lowData","false")==="true",onLowDataChange:value=>localStorage.setItem("nida.lowData",String(value))};
  const element = $("#map");
  element.setAttribute("aria-busy","true");
  const version = generation;
  let mounted;
  loadMap ||= import("./map.js");
  loadMap.then(({mountMap})=>{
    if (version !== generation) return;
    mounted = mountMap(element,mapOpts);
    map = mounted;
    element.removeAttribute("aria-busy");
  }).catch(()=>{
    if (version !== generation) return;
    loadMap = null;
    element.removeAttribute("aria-busy");
    element.textContent = translate("Map unavailable. You can still describe the location.");
  });
  cleanup.push(() => mounted?.destroy());
}
function setMap(options) {
  mapOpts = { ...mapOpts, ...options };
  map?.update(mapOpts);
}
function voice(id, token, options = {}) {
  const zone = $("#voice");
  cleanup.push(
    mountVoice(zone, {
      caseId: id,
      token,
      onTranscript: (t) => {
        if ($("#partial")) $("#partial").textContent = t;
        options.onTranscript?.(t);
      },
      onRefresh: () => refresh(),
      onSignal: options.onSignal,
      onDisconnect: options.onDisconnect,
      joinLabel: options.joinLabel,
    }),
  );
  if (mode === "fixture")
    zone.insertAdjacentHTML(
      "beforeend",
      '<p class="fine muted">Fixture mode uses a scripted Urdu transcript.</p>',
    );
}
function openSession() {
  return staff?.role === "dispatcher" ? "queue" : "crew";
}
function nav(page) {
  if (location.hash === "#" + page) route();
  else location.hash = page;
}
function coord(p) {
  return p
    ? p[1].toFixed(4) + "° N, " + p[0].toFixed(4) + "° E"
    : "Awaiting scene pin";
}
const phrase =
  "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";
async function submit(form, work) {
  if (busy) return;
  busy = true;
  error("");
  const btn = form.querySelector("[type=submit]");
  if (btn) btn.disabled = true;
  try {
    await work();
  } catch (e) {
    showError(e, "login");
  } finally {
    busy = false;
    if (btn) btn.disabled = false;
  }
}
function home() {
  title(
    "Twin Cities / Training",
    "Nida-Grid",
    "Incident reporting and rescue coordination for Rawalpindi and Islamabad.",
  );
  $("#body").innerHTML = `
    <div class="portal-layout">
      <div class="portal-links">
        <a class="portal-choice" href="#staff">
          <h2>Rescue Team</h2><p>Open the dispatch desk or crew workspace.</p>
          <span class="portal-open">Open rescue workspace</span>
        </a>
        <a class="portal-choice" href="#report">
          <h2>Civilian</h2><p>Report an incident and follow the response.</p>
          <span class="portal-open">Open civilian portal</span>
        </a>
      </div>
      <div class="portal-atlas"><img src="/maps/twincities.webp" alt="Road map of Islamabad and Rawalpindi">
        <p>Rawalpindi / Islamabad · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> · <a href="https://openfreemap.org/">OpenFreeMap</a></p>
      </div>
    </div>`;
}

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

function report() {
  title(
    "Civilian / Intake",
    "Report an incident",
    "Choose how to contact the rescue desk.",
    caller ? '<a class="button" href="#ticket">My current ticket</a>' : "",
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
          <div class="incident-types">${intakeTypes.map(([name], i) => '<label class="incident-tile"><input type="radio" name="incident" value="' + i + '"><span>'+incidentGlyph(name)+'<b>'+name+'</b></span></label>').join("")}</div>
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
    const local = pin && pin[0] >= 72.96 && pin[0] <= 73.21 && pin[1] >= 33.55 && pin[1] <= 33.77;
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
      $("#desk-override").open = Math.abs(pin[1]-edge) < 0.007;
    }
    suggestion.hidden = false;
    suggestion.replaceChildren(document.createTextNode(translate("Suggested desk")+" · "),
      Object.assign(document.createElement("strong"),{textContent:translate(label(suggested))}));
    $("#mapdesk").textContent = label(desk);
  }
  const setPin = point => {
    pin = point;
    suggestDesk();
    setMap({desk,pin});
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
    const version = generation;
    if (!navigator.geolocation)
      return error(
        "Location is unavailable. You can mark the scene on the map.",
      );
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (version !== generation) return;
        witness = [pos.coords.longitude, pos.coords.latitude];
        setMap({ witness });
        $("#wit").textContent = "Witness location attached";
      },
      (failure) => {
        if (version === generation) error(failure.code === 3 ? "Location request timed out. Try again or use the map." : "Location permission unavailable. You can still send a report.");
      }, {timeout:9000, maximumAge:30000},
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
      save("ng.outbox",request);
      error("Saved on this device. The training report will be sent when you reconnect.");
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
        caller = {
          case_id: pending.case_id,
          token: pending.token,
          intake: kind === "note" ? null : kind,
        };
        save("ng.caller", caller);
        if (kind === "note") {
          await sendVoiceNote(
            caller.case_id,
            caller.token,
            chunks,
            transfer.signal,
          );
          caller.intake = "note";
          save("ng.caller", caller);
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
function signin() {
  title(
    "Rescue Team / Access",
    "Staff sign-in",
    "Open your dispatch desk or crew inbox.",
  );
  $("#body").innerHTML =
    '<div class="columns"><form id="login" class="panel signin"><h2>Workspace access</h2><fieldset><legend>Role</legend>' +
    choices("role", ["dispatcher", "crew"], "dispatcher") +
    '</fieldset><label class="field"><span id="idlabel">Desk ID</span><input name="id" required autocomplete="username" placeholder="rawalpindi"></label><label class="field"><span>Passcode</span><input name="passcode" required type="password" autocomplete="current-password"></label><button class="primary full" type="submit">Sign in</button></form><section class="panel"><h2>Training desks</h2><div class="detail"><strong>Rawalpindi</strong><p>Desk ID &nbsp; rawalpindi</p><small>Units RWP-A1, A2, A3, F1, R1</small></div><div class="detail"><strong>Islamabad</strong><p>Desk ID &nbsp; islamabad</p><small>Units ISB-A1, A2, A3, F1, R1</small></div><p class="fine" id="loginhint"></p></section></div>';
  $("#loginhint").textContent =
    mode === "fixture"
      ? "Fixture passcode for all staff accounts: fixture"
      : "Use your configured staff passcode.";
  const f = $("#login");
  f.onchange = (e) => {
    if (e.target.name === "role") {
      const crew = f.elements.role.value === "crew";
      $("#idlabel").textContent = crew ? "Unit ID" : "Desk ID";
      f.elements.id.placeholder = crew ? "RWP-A2" : "rawalpindi";
    }
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    submit(f, async () => {
      staff = await api("/session", null, Object.fromEntries(new FormData(f)));
      save("ng.staff", staff);
      nav(openSession());
    });
  };
}
const logout = () => '<div class="staff-identity"><span>' + esc(staff.unit_id || label(staff.desk)) + '</span>' + button("Sign out", "logout", "textbtn") + '</div>';
function queue() {
  title("Rescue Team / Dispatcher", label(staff.desk)+" dispatch desk",
    "Reports, scene location and response decisions.",logout());
  $("#body").innerHTML = '<div class="workstation">'+queuePanel()+
    '<div class="work-resizer" data-resize="queue" tabindex="0" role="separator" aria-label="Resize report queue" aria-orientation="vertical"></div>'+
    '<div class="work-map">'+mapBox("Desk coverage")+'</div>'+
    '<div class="work-resizer" data-resize="detail" tabindex="0" role="separator" aria-label="Resize case details" aria-orientation="vertical"></div>'+
    '<div class="work-detail">'+panel("Case details",'<p class="empty">Select a report to see its location, transcript and proposed response.</p>')+
    '<details><summary>Shift summary</summary><div id="shift-summary"></div><div id="handover"></div></details></div></div>';
  cleanup.push(mountResizers($(".workstation")));
  initMap({desk:staff.desk,editable:false});
  $("#mapdesk").textContent=label(staff.desk);
  $("#map-foot").textContent="Select a report";
  let handoverAt=0;
  watch(()=>getQueue(staff.token),data=>{
    const newly=renderQueue(data,null);
    const arrival=newly.find(row=>row.pin);
    if(arrival) setMap({arrival:{id:arrival.case_id,pin:arrival.pin}});
    $("#shift-summary").innerHTML=shiftSummary(data);
    if(mode!=="live"||Date.now()-handoverAt<12000) return;
    handoverAt=Date.now();
    const version=generation;
    api("/handover",staff.token).then(({open_cases})=>{
      if(version!==generation) return;
      $("#handover").innerHTML=open_cases.map(c=>'<p><a href="#desk/'+encodeURIComponent(c.case_id)+'">'+
        esc(caseReference(c.case_id,staff.desk))+'</a> · '+esc(c.unresolved_questions.map(label).join(", "))+'</p>').join("");
    }).catch(()=>{});
  });
}
function assignments(rows) {
  return rows.length
    ? rows
        .map(
          (a) =>
            '<div class="detail"><div class="split"><strong>' +
            esc(a.unit_id) +
            " · " +
            display(a.capability) +
            "</strong>" +
            badge(a.status) +
            "</div><p>" +
            eta(a) +
            " · " +
            display(a.source) +
            " · " +
            time(a.updated_at) +
            "</p></div>",
        )
        .join("")
    : '<p class="empty">Awaiting a unit assignment.</p>';
}
function ticket(scoped) {
  const who = scoped ? tracker : caller;
  if (!who?.case_id) {
    nav("report");
    return;
  }
  title(
    "Caller portal / Ticket",
    scoped ? "Track a response" : "Your incident ticket",
    who.case_id,
    '<a href="#report" class="button">New report</a>',
  );
  $("#body").innerHTML =
    '<div class="columns mobile-priority"><div class="priority">' +
    panel(
      "Response status",
      '<div id="progress" class="skeleton" aria-live="polite"></div><div id="assigned"></div>',
    ) +
    (scoped
      ? ""
      : panel(
          who.intake === "call" ? "In-app call" : "Speak to the desk",
          (who.intake === "call"
            ? '<p class="fine">Join voice and wait for a dispatcher to connect.</p>'
            : "") +
            (who.intake === "note"
              ? '<p class="fine">Your voice message was sent for transcription.</p>'
              : "") +
            '<p id="reconnect"></p><div class="voice-zone" id="voice"></div><div id="pin-help"></div>',
        )) +
    '<div id="wa"></div></div><div class="cartography">' +
    mapBox("Response map") +
    '<p class="mapnote">Unit markers show illustrative starting locations. Routes show estimated driving paths.</p></div></div>';
  let pendingPin = null;
  initMap({
    editable: false,
    onPick: (p) => {
      pendingPin = p;
      setMap({ pin: p });
      $("#pin-help").innerHTML = button("Save corrected scene", "pin");
    },
  });
  if (!scoped)
    voice(
      who.case_id,
      who.token,
      who.intake === "call" ? { joinLabel: "Join voice call" } : {},
    );
  watch(
    () => api("/cases/" + encodeURIComponent(who.case_id), who.token),
    (c) => {
      active = c;
      $("#mapdesk").textContent = label(c.desk);
      $("#map-foot").textContent = coord(c.pin);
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
      $("#progress").className = "response-state";
      $("#progress").innerHTML =
        '<div class="split"><h3>' +
        display(c.status) +
        "</h3><small>Updated " +
        time(c.updated_at) +
        "</small></div>" +
        progressRail(c.status);
      $("#assigned").innerHTML = assignments(c.assignments);
      if (!scoped) {
        $("#reconnect").textContent = c.reconnect_requested
          ? "The dispatcher has asked you to reconnect."
          : "";
        $("#pin-help").innerHTML = editable
          ? pendingPin
            ? button("Save corrected scene", "pin")
            : "<small>Tap the map to correct the scene pin.</small>"
          : "";
        const w = c.whatsapp_preview;
        $("#wa").innerHTML = w
          ? panel(
              "WhatsApp preview",
              '<span class="status">Simulated</span><p>' +
                esc(w.text) +
                '</p><a class="button" target="_blank" rel="noopener noreferrer" href="' +
                esc(w.tracking_path) +
                '">Open tracking link</a><p class="fine">Expires ' +
                time(w.expires_at) +
                " · " +
                esc(w.receipt_id) +
                "</p>",
            )
          : "";
      }
    },
  );
  $("#body").onclick = async (e) => {
    if (e.target.closest("[data-act=pin]"))
      await writeCase(who, "set_pin", { pin: pendingPin }, () => {
        pendingPin = null;
      });
  };
}
async function write(path, token, action, data = {}, after) {
  if (busy) return;
  busy = true;
  error("");
  const signature = JSON.stringify([path, token, action, data]);
  if (retryAction?.signature !== signature)
    retryAction = { signature, id: crypto.randomUUID() };
  try {
    await api(path, token, { action, ...data, action_id: retryAction.id });
    retryAction = null;
    after?.();
    await refresh();
  } catch (e) {
    if (e.status) retryAction = null;
    showError(e);
    if (e.status === 409) await refresh();
  } finally {
    busy = false;
  }
}
function writeCase(who, action, data, after) {
  return write(
    "/cases/" + encodeURIComponent(who.case_id) + "/actions",
    who.token,
    action,
    data,
    after,
  );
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
function facts(obj) {
  return (
    '<dl class="facts">' +
    Object.entries(obj)
      .map(
        ([k, v]) =>
          "<dt>" + display(k) + "</dt><dd>" + esc(v ?? "Unknown") + "</dd>",
      )
      .join("") +
    "</dl>"
  );
}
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
function desk(id) {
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
    '<div class="workstation desk-layout">' + queuePanel() +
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
      const selected = await api("/cases/" + encodeURIComponent(id), staff.token);
      return {selected,queue:await getQueue(staff.token,selected)};
    },
    ({selected:c,queue}) => {
      const arrival=renderQueue(queue,id).find(row=>row.pin);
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
        candidates:c.candidates,
        ...(arrival ? {arrival:{id:arrival.case_id,pin:arrival.pin}} : {}),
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
              "</p></article>",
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
            rules: a.rules.map(label).join(", ") || "None",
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
    }
    if (act.startsWith("link/"))
      await writeCase(who, "link_case", { witness_case_id: act.slice(5) });
    else await writeCase(who, act, data);
  };
}
function crew() {
  title(
    "Rescue Team / Crew",
    "Crew assignments",
    staff.unit_id + " · " + label(staff.desk) + " dispatch desk",
    logout(),
  );
  $("#body").innerHTML =
    '<div class="columns mobile-priority"><div class="priority">' +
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
          dispatch_receipt: a.dispatch_receipt_id,
        }) +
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
function route() {
  generation++;
  cancelReads();
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn());
  active = null;
  map = null;
  refresh = async () => {};
  $("#body").onclick = null;
  $("#body").onchange = null;
  error("");
  const [page, raw] = location.hash.slice(1).split("/");
  const p = page === "dispatcher" ? "queue" : page || "home";
  const internal = ["staff", "queue", "crew", "desk"].includes(p);
  document.body.dataset.screen = p;
  setTheme();
  $("#caller-nav").toggleAttribute("aria-current", !internal && p !== "home");
  $("#staff-nav").toggleAttribute("aria-current", internal);
  if (p === "home") home();
  else if (p === "report") report();
  else if (p === "caller" && !tracker) report();
  else if (p === "caller" || p === "ticket") ticket(p === "caller" && !!tracker);
  else if (internal && !staff) signin();
  else if (p === "staff") nav(openSession());
  else if (p === "crew" && staff.role === "crew") crew();
  else if (p === "queue" && staff.role === "dispatcher") queue();
  else if (p === "desk" && raw && staff.role === "dispatcher")
    desk(decodeURIComponent(raw));
  else if (internal) nav(openSession());
  else {
    title("Navigation", "Page unavailable", "Choose a workspace to continue.");
    $("#body").innerHTML =
      '<a class="button" href="#report">Open caller portal</a>';
  }
  window.scrollTo(0, 0);
  if (generation > 1) $("#title h1")?.setAttribute("tabindex","-1");
  if (generation > 1) $("#title h1")?.focus({preventScroll:true});
  if (locale() === "ur") applyLocale("ur");
}
document.addEventListener("click", (e) => {
  if (e.target.closest(".skip")) {
    e.preventDefault();
    $("#main").focus();
  }
  if (e.target.closest("[data-act=logout]")) {
    resetQueue();
    staff = null;
    sessionStorage.removeItem("ng.staff");
    nav("staff");
  }
  const key = e.target.closest("[data-policy]")?.dataset.policy;
  if (key) {
    $("#policy h2").textContent = key;
    $("#policy p").textContent =
      key === "Privacy"
        ? "Use fictional reports. The training server receives locations, voice and report text. Staff see information for their desk or unit. Anyone with the tracking link can view the public case status until it expires. Online map and speech providers may process requests."
        : "Use this workspace for training scenarios. Fleet assignments and WhatsApp previews are simulated. For a real emergency, contact your local emergency service.";
    $("#policy").showModal();
  }
});
function clock() {
  $("#clock").textContent = time(new Date());
}
clock();
setInterval(clock, 15000);
setInterval(tickAges, 1000);
window.addEventListener("hashchange", route);
$("#theme-switch").onclick = () => {
  localStorage.setItem("nida.theme",document.body.dataset.theme === "dark" ? "light" : "dark");
  setTheme();
};
$("#language-switch").onclick = () => {
  applyLocale(locale() === "ur" ? "en" : "ur");
  $("#language-switch").textContent = locale() === "ur" ? "English" : "اردو";
  setMap({locale:locale()});
};
$("#alert-retry").onclick = () => {error("");void refresh();};
let flushing = false;
async function sendOutbox() {
  const draft = read("ng.outbox");
  if (!draft || !navigator.onLine || flushing) return;
  flushing = true;
  sessionStorage.removeItem("ng.outbox");
  try {
    const res = await api("/cases",null,draft);
    caller = {case_id:res.case_id,token:res.caller_token,intake:"manual"};
    save("ng.caller",caller);
    nav("ticket");
  } catch (e) {
    save("ng.outbox-unconfirmed",draft);
    error("Delivery could not be confirmed. Your draft is saved. Check the desk before sending again.");
  } finally {flushing = false;}
}
window.addEventListener("online",sendOutbox);
watchLocale();
applyLocale(clientPref("locale","en"));
$("#language-switch").textContent = locale() === "ur" ? "English" : "اردو";
route();
api("/health").then(data=>{
  mode=data.mode;
  $("#connection").textContent=translate(data.ready ? "Online" : "Reconnecting");
  $("#connection").dataset.state=data.ready ? "online" : "reconnecting";
  document.body.dataset.mode=mode;
  if (location.hash === "#staff" && !staff) {
    $("#loginhint").textContent = mode === "fixture" ? "Fixture passcode for all staff accounts: fixture" : "Use your configured staff passcode.";
  }
  void sendOutbox();
}).catch(()=>{
  $("#connection").textContent=translate("Offline");
  $("#connection").dataset.state="offline";
});
