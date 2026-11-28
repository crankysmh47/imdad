import {
  $,
  esc,
  label,
  time,
  panel,
  button,
  choices,
  mapBox,
  coord,
} from "./ui.js";
import { report } from "./civilian-view.js";
import { queue, desk } from "./dispatcher-view.js";
import { ticket, crew } from "./tracking-view.js";
import { api, cancelReads, requestError } from "./api.js";
import { applyLocale, locale, translate, watchLocale } from "./language.js";

import { resetQueue, tickAges } from "./work-queue.js";
import { attachCommands } from "./commands.js";
import { demoBody, mountDemo } from "./demo.js";
let loadMap;
const clientPref = (key, fallback) =>
  localStorage.getItem("nida." + key) ?? fallback;
const currentScope = () =>
  location.hash === "#caller" && tracker
    ? "tracking"
    : staffRoute()
      ? "staff"
      : "caller";
const staffRoute = () =>
  ["staff", "dispatcher", "queue", "desk", "crew"].includes(
    location.hash.slice(1).split("/")[0],
  );
import { mountVoice } from "./voice.js";

const read = (key) => {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
};
const save = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
let staff = read("ng.staff"),
  caller = read("ng.caller"),
  mode = "",
  generation = 0,
  cleanup = [],
  refresh = async () => {},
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
function error(msg, retry = false) {
  $("#alert").hidden = !msg;
  $("#alert-text").textContent = msg || "";
  $("#alert-retry").hidden = !msg || !retry;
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
  error(
    requestError(e, scope),
    e.status === 0 || e.status >= 500 || e.status === 409,
  );
}
function setTheme() {
  const pref = clientPref("theme", "auto");
  const ops = ["queue", "desk", "crew", "staff"].includes(
    document.body.dataset.screen,
  );
  document.body.dataset.theme =
    pref === "auto" ? (ops ? "dark" : "light") : pref;
  const themeName = translate(
    document.body.dataset.theme === "dark" ? "Light" : "Dark",
  );
  $("#theme-switch").textContent = themeName;
  $("#theme-switch").setAttribute(
    "aria-label",
    "Switch color theme · " + themeName,
  );
}
function watch(load, draw) {
  const version = generation;
  let reading = false,
    last = "",
    failed = false;
  const tick = async () => {
    if (reading || version !== generation) return;
    reading = true;
    try {
      const started = performance.now();
      const data = await load();
      if (version !== generation) return;
      if (failed) {
        error("");
        failed = false;
      }
      $("#connection").dataset.state = "online";
      $("#connection").textContent =
        translate("Online") +
        " · " +
        Math.round(performance.now() - started) +
        " ms";
      const key = JSON.stringify(data);
      if (key !== last) {
        draw(data);
        last = key;
      }
    } catch (e) {
      if (version === generation && e.name !== "AbortError") {
        failed = true;
        $("#connection").dataset.state = navigator.onLine
          ? "reconnecting"
          : "offline";
        $("#connection").textContent = translate(
          navigator.onLine ? "Reconnecting" : "Offline",
        );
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
  mapOpts = {
    ...options,
    locale: locale(),
    lowData:
      clientPref(
        "lowData",
        String(
          navigator.connection?.saveData === true ||
            matchMedia("(max-width:780px)").matches,
        ),
      ) === "true",
    onLowDataChange: (value) =>
      localStorage.setItem("nida.lowData", String(value)),
  };
  const element = $("#map");
  element.setAttribute("aria-busy", "true");
  const version = generation;
  let mounted;
  loadMap ||= import("./map.js");
  loadMap
    .then(({ mountMap }) => {
      if (version !== generation) return;
      mounted = mountMap(element, mapOpts);
      map = mounted;
      element.removeAttribute("aria-busy");
    })
    .catch(() => {
      if (version !== generation) return;
      loadMap = null;
      element.removeAttribute("aria-busy");
      element.textContent = translate(
        "Map unavailable. You can still describe the location.",
      );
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
      autoConnect: options.autoConnect,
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
    '<a class="button gold demo-cta fixture-only" href="#demo">Run the 60-second demo</a>',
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
      <div class="portal-atlas"><img src="/maps/twincities-low.webp" alt="Road map of Islamabad and Rawalpindi">
        <p>Rawalpindi / Islamabad · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> · <a href="https://openfreemap.org/">OpenFreeMap</a></p>
      </div>
    </div>`;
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
const logout = () =>
  '<div class="staff-identity"><span>' +
  esc(staff.unit_id || label(staff.desk)) +
  "</span>" +
  button("Sign out", "logout", "textbtn") +
  "</div>";
let toastTimer;
function toast(message, undo, delay = 4100) {
  clearTimeout(toastTimer);
  const el = $("#toast"),
    action = $("#toast-action");
  el.hidden = false;
  $("#toast-text").textContent = message;
  action.hidden = !undo;
  action.onclick = () => {
    clearTimeout(toastTimer);
    el.hidden = true;
    undo?.();
  };
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, delay);
}
async function write(path, token, action, data = {}, after) {
  if (busy) {
    toast("An update is sending. Try again in a moment.");
    return;
  }
  busy = true;
  error("");
  const version = generation;
  $("#activity").textContent = "Sending update";
  const signature = JSON.stringify([path, token, action, data]);
  if (retryAction?.signature !== signature)
    retryAction = { signature, id: crypto.randomUUID() };
  try {
    await api(path, token, { action, ...data, action_id: retryAction.id });
    retryAction = null;
    after?.();
    if (version === generation) {
      await refresh();
      $("#activity").textContent = "";
    }
  } catch (e) {
    if (e.status) retryAction = null;
    if (version === generation) {
      $("#activity").textContent = "";
      showError(e);
      if (e.status === 409) await refresh();
    }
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
function demo() {
  title(
    "Training demo / Faizabad",
    "Faizabad walkthrough",
    "A training incident from report to crew departure.",
  );
  $("#body").innerHTML = demoBody(mapBox("Training scene"));
  initMap({ desk: "rawalpindi", editable: false });
  $("#mapdesk").textContent = "Rawalpindi";
  $("#map-foot").textContent = coord([73.08694, 33.66444]);
  cleanup.push(
    mountDemo({
      mode,
      setMap,
      openTicket: (ticket) => {
        caller = ticket;
        save("ng.caller", caller);
        nav("ticket");
      },
    }),
  );
}
const legal = {
  privacy: [
    "Privacy",
    "Use fictional incident reports. The service receives the report, scene and witness pins, and audio sent during calls. Only the assigned roles can read case information. A tracking link permits access to public case status until it expires. Live speech providers are configured by the team.",
  ],
  terms: [
    "Demo terms",
    "Nida-Grid is a training demo. Fleet assignments and WhatsApp messages are simulations. Use fictional reports. For a real emergency, call your local emergency service.",
  ],
  credits: [
    "Credits and licenses",
    "MapLibre GL JS 5.15.0 · BSD 3-Clause. OpenFreeMap / OpenMapTiles vector map. Mapzen terrain tiles · USGS / NOAA sources. Leaflet 1.9.4 · BSD 2-Clause. OpenStreetMap contributors · ODbL. Locally rendered Twin Cities atlas from OpenFreeMap / OpenMapTiles. Barlow, Barlow Condensed and Noto Nastaliq Urdu · SIL Open Font License. Nida-Grid mark and incident pictograms are original.",
  ],
};
function legalPage(page) {
  const [heading, copy] = legal[page];
  title("Nida-Grid", heading, "");
  $("#body").innerHTML =
    '<div class="panel legal-body"><p>' +
    esc(copy) +
    "</p>" +
    (page === "privacy"
      ? "<p>Optional live GPS is visible to the assigned desk and to the original caller. Anyone opening a shared tracking link sees response status and estimated routes. Live GPS expires when updates stop.</p>"
      : "") +
    (page === "credits"
      ? '<ul><li><a href="/vendor/leaflet/LICENSE">Leaflet license</a></li><li><a href="/maps/CREDITS.md">Map data sources</a></li><li><a href="/brand/OFL.txt">Barlow license</a></li><li><a href="/brand/OFL-Noto-Nastaliq-Urdu.txt">Nastaliq license</a></li></ul>'
      : "") +
    '<a class="button" href="#home">Back to Nida-Grid</a></div>';
}
function route() {
  generation++;
  cancelReads();
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn());
  map = null;
  refresh = async () => {};
  $("#body").onclick = null;
  $("#body").onchange = null;
  error("");
  $("#toast").hidden = true;
  $("#activity").textContent = "";
  $("#toast-action").hidden = true;
  const [page, raw] = location.hash.slice(1).split("/");
  const p = page === "dispatcher" ? "queue" : page || "home";
  const internal = ["staff", "queue", "crew", "desk"].includes(p);
  document.body.dataset.screen = p;
  setTheme();
  for (const [navLink, current] of [
    ["#caller-nav", !internal && ["report", "caller", "ticket"].includes(p)],
    ["#staff-nav", internal],
  ]) {
    if (current) $(navLink).setAttribute("aria-current", "page");
    else $(navLink).removeAttribute("aria-current");
  }
  const version = generation;
  const view = {
    caller,
    staff,
    tracker,
    title,
    initMap,
    setMap,
    cleanup,
    error,
    isCurrent: () => generation === version,
    save,
    nav,
    voice,
    watch,
    write,
    writeCase,
    logout,
    mode,
    toast,
    setCaller: (value) => {
      caller = value;
      save("ng.caller", value);
    },
  };
  if (p === "home") home();
  else if (p === "demo") demo();
  else if (Object.hasOwn(legal, p)) legalPage(p);
  else if (p === "report") report(view);
  else if (p === "caller" && !tracker) report(view);
  else if (p === "caller" || p === "ticket")
    ticket(view, p === "caller" && !!tracker);
  else if (internal && !staff) signin();
  else if (p === "staff") nav(openSession());
  else if (p === "crew" && staff.role === "crew") crew(view);
  else if (p === "queue" && staff.role === "dispatcher") queue(view);
  else if (p === "desk" && raw && staff.role === "dispatcher") {
    let id;
    try {
      id = decodeURIComponent(raw);
    } catch {
      id = null;
    }
    if (id) desk(view, id);
    else {
      title("Navigation", "Page unavailable", "");
      $("#body").innerHTML = '<a href="#queue">Case queue</a>';
    }
  } else if (internal) nav(openSession());
  else {
    title("Navigation", "Page unavailable", "Choose a workspace to continue.");
    $("#body").innerHTML =
      '<a class="button" href="#report">Open caller portal</a>';
  }
  window.scrollTo(0, 0);
  if (generation > 1) $("#title h1")?.setAttribute("tabindex", "-1");
  if (generation > 1) $("#title h1")?.focus({ preventScroll: true });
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
});
function clock() {
  $("#clock").textContent = time(new Date());
}
clock();
setInterval(clock, 15000);
setInterval(tickAges, 1000);
window.addEventListener("hashchange", () => {
  const next = location.hash.slice(1);
  const publicView = [
    "home",
    "report",
    "demo",
    "privacy",
    "terms",
    "credits",
  ].includes(next);
  if (
    publicView &&
    document.startViewTransition &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    document.startViewTransition(route);
  else route();
});
attachCommands(() => [
  { name: "Civilian", run: () => nav("report") },
  { name: "Rescue Team", run: () => nav("staff") },
  { name: "Switch language", run: () => $("#language-switch").click() },
  { name: "Switch color theme", run: () => $("#theme-switch").click() },
  ...(document.body.classList.contains("dispatcher-3d")
    ? [
        {
          name: "Replay locating",
          run: () =>
            document.dispatchEvent(
              Object.assign(new Event("dispatcher-command"), {
                key: "dispatcher-replay",
              }),
            ),
        },
      ]
    : []),
  ...($("#command-open").dataset.demo === "true"
    ? [{ name: "Run the 60-second demo", run: () => nav("demo") }]
    : []),
  ...($("[data-act=approve]:enabled")
    ? [
        {
          name: "Approve dispatch",
          key: "A",
          run: () => $("[data-act=approve]")?.focus(),
        },
      ]
    : []),
  ...[...document.querySelectorAll(".work-detail [data-act],#inbox [data-act]")]
    .filter(
      (button) => !button.disabled && !["approve"].includes(button.dataset.act),
    )
    .map((button) => ({
      name: button.textContent,
      run: () => {
        const section = button.closest("details");
        if (section) section.open = true;
        button.focus();
      },
    })),
  ...[...document.querySelectorAll("[data-case]")].map((row) => ({
    name: "Open case " + row.querySelector("bdi").textContent,
    run: () => nav("desk/" + encodeURIComponent(row.dataset.case)),
  })),
]);
$("#theme-switch").onclick = () => {
  localStorage.setItem(
    "nida.theme",
    document.body.dataset.theme === "dark" ? "light" : "dark",
  );
  setTheme();
};
$("#language-switch").onclick = () => {
  applyLocale(locale() === "ur" ? "en" : "ur");
  $("#language-switch").textContent = locale() === "ur" ? "English" : "اردو";
  $("#language-switch").setAttribute(
    "aria-label",
    "Switch language · " + $("#language-switch").textContent,
  );
  setTheme();
  setMap({ locale: locale() });
};
$("#alert-retry").onclick = () => {
  error("");
  void refresh();
};
let flushing = false;
async function sendOutbox() {
  const draft = read("ng.outbox");
  if (!draft || !navigator.onLine || flushing) return;
  flushing = true;
  sessionStorage.removeItem("ng.outbox");
  try {
    const res = await api("/cases", null, draft);
    caller = {
      case_id: res.case_id,
      token: res.caller_token,
      intake: "manual",
    };
    save("ng.caller", caller);
    nav("ticket");
  } catch (e) {
    save("ng.outbox-unconfirmed", draft);
    error(
      "Delivery could not be confirmed. Your draft is saved. Check the desk before sending again.",
    );
  } finally {
    flushing = false;
  }
}
window.addEventListener("online", sendOutbox);
watchLocale();
applyLocale(clientPref("locale", "en"));
$("#language-switch").textContent = locale() === "ur" ? "English" : "اردو";
$("#language-switch").setAttribute(
  "aria-label",
  "Switch language · " + $("#language-switch").textContent,
);
setTheme();
route();
api("/health")
  .then((data) => {
    mode = data.mode;
    $("#connection").textContent = translate(
      data.ready ? "Online" : "Reconnecting",
    );
    $("#connection").dataset.state = data.ready ? "online" : "reconnecting";
    document.body.dataset.mode = mode;
    $("#command-open").dataset.demo = mode === "fixture";
    if (location.hash === "#demo") route();
    if (location.hash === "#staff" && !staff) {
      $("#loginhint").textContent =
        mode === "fixture"
          ? "Fixture passcode for all staff accounts: fixture"
          : "Use your configured staff passcode.";
    }
    void sendOutbox();
  })
  .catch(() => {
    $("#connection").textContent = translate("Offline");
    $("#connection").dataset.state = "offline";
  });
