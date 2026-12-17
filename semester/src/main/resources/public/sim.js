/* Imdad SE314 Simulation UI Controller — strict textContent rendering, 500ms single-in-flight poll */

const ZONES = {
  RWP: { x: 60, y: 55, label: "RWP" },
  SAD: { x: 165, y: 30, label: "SAD" },
  SAT: { x: 165, y: 115, label: "SAT" },
  CHK: { x: 270, y: 72, label: "CHK" },
  ISB: { x: 355, y: 115, label: "ISB" },
  ISO: { x: 430, y: 40, label: "ISO (isolated)" }
};
const EDGES = [
  ["RWP", "SAD"], ["RWP", "SAT"], ["SAD", "CHK"], ["SAT", "CHK"], ["SAT", "ISB"]
];

let snapshot = null;
let selectedCaseId = null;
let connected = false;
let pollInFlight = false;
let pollSeq = 0;
let playing = false;
let playTimer = null;
let cmdCounter = 1;

let activePolicyHash = "";
let activePolicySource = "";
let policyValidatedOk = false;
let policyDirty = false;
let lastValidatedSource = "";

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "className") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const ch of children) {
    if (ch == null) continue;
    node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
  }
  return node;
};

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function nextEventId(prefix) {
  return `${prefix}-${Date.now()}-${cmdCounter++}`;
}

function showBanner(msg, isError = false) {
  const b = document.getElementById("status-banner");
  b.textContent = msg;
  b.classList.remove("hidden", "is-error");
  if (isError) b.classList.add("is-error");
}

function clearBanner() {
  const b = document.getElementById("status-banner");
  b.classList.add("hidden");
  b.textContent = "";
}

async function apiGet(path) {
  const resp = await fetch(path, { cache: "no-store" });
  const data = await resp.json();
  if (!resp.ok) throw data;
  return data;
}

async function apiPost(path, payload) {
  const resp = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Imdad-Simulation": "1"
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json();
  if (!resp.ok) throw data;
  return data;
}

function setConnected(ok) {
  connected = ok;
  const pill = document.getElementById("hdr-conn");
  const txt = document.getElementById("hdr-conn-text");
  pill.setAttribute("data-status", ok ? "online" : "offline");
  txt.textContent = ok ? "Connected" : "Disconnected";
  document.querySelectorAll("button[data-scenario], button[data-tick], #btn-play, #btn-reset-open, #btn-pol-validate, #btn-pol-revert")
    .forEach(btn => { btn.disabled = !ok; });
  updateActivateButton();
}

function updateActivateButton() {
  const btn = document.getElementById("btn-pol-activate");
  btn.disabled = !connected || !policyValidatedOk || policyDirty;
}

function stopPlay() {
  playing = false;
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = null;
  }
  const btn = document.getElementById("btn-play");
  btn.textContent = "Play";
  btn.setAttribute("aria-pressed", "false");
}

function renderHeader(st) {
  document.getElementById("hdr-run").textContent = `run: ${st.runId}`;
  document.getElementById("hdr-clock").textContent = `t: ${st.now} s`;
  document.getElementById("hdr-policy").textContent = `pol: ${st.activePolicy.hash.slice(0, 12)}`;
  document.getElementById("hdr-seq").textContent = `seq: ${st.seq}`;
}

function renderAlertsAndCases(st) {
  const alertsBox = document.getElementById("alerts-box");
  clear(alertsBox);
  for (const a of st.alerts) {
    alertsBox.appendChild(el("div", { className: "alert-item" },
      el("strong", {}, `${a.code} (${a.caseId})`),
      `: ${a.message} [t=${a.createdAt}s]`
    ));
  }

  document.getElementById("cases-count").textContent = `${st.cases.length} cases`;
  const list = document.getElementById("case-list");
  clear(list);

  const byId = new Map(st.cases.map(c => [c.caseId, c]));
  const ordered = [];
  for (const cid of st.pendingOrder) {
    if (byId.has(cid)) {
      ordered.push(byId.get(cid));
      byId.delete(cid);
    }
  }
  for (const rest of byId.values()) ordered.push(rest);

  if (ordered.length > 0 && (!selectedCaseId || !st.cases.some(c => c.caseId === selectedCaseId))) {
    selectedCaseId = ordered[0].caseId;
  }
  if (ordered.length === 0) selectedCaseId = null;

  for (const c of ordered) {
    const urg = c.decision ? c.decision.urgency : "unknown";
    const missingText = c.missingCapabilities.length ? `missing: ${c.missingCapabilities.join(", ")}` : "";
    const card = el("button", {
      type: "button",
      className: `case-card${c.caseId === selectedCaseId ? " is-selected" : ""}`,
      onClick: () => { selectedCaseId = c.caseId; renderAll(); }
    },
      el("div", { className: "case-card-top" },
        el("span", { className: "mono" }, `${c.caseId} (r${c.revision}/g${c.generation})`),
        el("span", { className: `chip chip-${c.phase}` }, c.phase)
      ),
      el("div", { className: "case-card-meta" },
        el("span", {}, `urgency: ${urg}`),
        el("span", {}, `opened seq ${c.openedSeq}`),
        missingText ? el("span", {}, missingText) : null
      )
    );
    list.appendChild(card);
  }
}

function buildSchematicSvg(st, selectedCase) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 490 155");
  svg.setAttribute("class", "schematic-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Simulated zone schematic graph for Rawalpindi and Islamabad");

  for (const [a, b] of EDGES) {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", ZONES[a].x);
    line.setAttribute("y1", ZONES[a].y);
    line.setAttribute("x2", ZONES[b].x);
    line.setAttribute("y2", ZONES[b].y);
    line.setAttribute("stroke", "#1B2E2B");
    line.setAttribute("stroke-width", "1.5");
    svg.appendChild(line);
  }

  for (const [zid, pos] of Object.entries(ZONES)) {
    const isCaseZone = selectedCase && selectedCase.pin && selectedCase.pin.zoneId === zid;
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", pos.x - 24);
    rect.setAttribute("y", pos.y - 14);
    rect.setAttribute("width", "48");
    rect.setAttribute("height", "28");
    rect.setAttribute("fill", isCaseZone ? (selectedCase.pin.confirmed ? "#DCE8DF" : "#F7EBCC") : "#FBFBF3");
    rect.setAttribute("stroke", isCaseZone ? "#9E3E26" : "#163632");
    rect.setAttribute("stroke-width", isCaseZone ? "2.5" : "1.5");
    svg.appendChild(rect);

    const text = document.createElementNS(ns, "text");
    text.setAttribute("x", pos.x);
    text.setAttribute("y", pos.y + 4);
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "11");
    text.setAttribute("font-weight", "700");
    text.setAttribute("fill", "#132824");
    text.textContent = zid;
    svg.appendChild(text);

    const unitsHere = st.units.filter(u => u.homeZone === zid);
    if (unitsHere.length > 0) {
      const sub = document.createElementNS(ns, "text");
      sub.setAttribute("x", pos.x);
      sub.setAttribute("y", pos.y + 24);
      sub.setAttribute("text-anchor", "middle");
      sub.setAttribute("font-size", "9");
      sub.setAttribute("fill", "#3E4B46");
      sub.textContent = unitsHere.length > 3 ? `${unitsHere.length} units` : unitsHere.map(u => u.id).join(" ");
      svg.appendChild(sub);
    }
  }
  return svg;
}

function renderInspector(st) {
  const body = document.getElementById("insp-body");
  const title = document.getElementById("insp-title");
  clear(body);

  const c = st.cases.find(x => x.caseId === selectedCaseId);
  if (!c) {
    title.textContent = "No Case Selected";
    body.appendChild(el("p", { className: "muted" }, "Load a fixture or run the Python facts bridge to submit a case."));
    return;
  }

  title.textContent = `Case ${c.caseId} — ${c.phase.toUpperCase()}`;

  // Schematic & Pin section
  const schemWrap = el("div", { className: "schematic-wrap" },
    el("div", { className: "schematic-caption" }, "SIMULATED ZONE SCHEMATIC (SYNTHETIC GRAPH — NOT REAL GEOGRAPHY)"),
    buildSchematicSvg(st, c)
  );
  const zoneSelect = el("select", { "aria-label": "Select pin zone" },
    ...Object.keys(ZONES).map(z => el("option", { value: z, selected: c.pin && c.pin.zoneId === z ? "selected" : null }, z))
  );
  if (!c.pin) zoneSelect.value = "RWP";

  const pinText = c.pin
    ? `Zone ${c.pin.zoneId} [${c.pin.lon.toFixed(4)}, ${c.pin.lat.toFixed(4)}] (${c.pin.confirmed ? "CONFIRMED" : "UNCONFIRMED"})`
    : "No pin (unconfirmed)";

  const confirmBtn = el("button", {
    type: "button",
    className: "btn btn-compact btn-amber",
    disabled: !connected || c.phase === "closed" ? "disabled" : null,
    onClick: async () => {
      try {
        clearBanner();
        await apiPost("/sim/v1/events", {
          runId: st.runId,
          eventId: nextEventId("pin"),
          type: "pin",
          caseId: c.caseId,
          data: { zoneId: zoneSelect.value, lon: 73.06, lat: 33.61, confirmed: true }
        });
        await pollOnce();
      } catch (err) {
        showBanner(`${err.code || "ERROR"}: ${err.message || "Pin failed"}`, true);
      }
    }
  }, "Confirm Simulated Pin");

  body.appendChild(el("div", { className: "insp-section" },
    el("h3", {}, "Location Pin & Schematic"),
    schemWrap,
    el("div", { className: "pin-controls" },
      el("span", { className: "mono" }, pinText),
      zoneSelect,
      confirmBtn
    )
  ));

  // Facts & Evidence
  const f = c.facts;
  const placeNode = el("span", { dir: "auto", className: "urdu-place" }, f.placeText || "—");
  body.appendChild(el("div", { className: "insp-section" },
    el("h3", {}, "Normalized Facts & Evidence"),
    el("div", { className: "kv-grid" },
      el("div", {}, el("strong", {}, "Tags: "), f.tags.join(", ") || "none"),
      el("div", {}, el("strong", {}, "Affected: "), f.affected == null ? "null" : String(f.affected)),
      el("div", {}, el("strong", {}, "Place: "), placeNode),
      el("div", {}, el("strong", {}, "Hazards: "), `inj=${f.hazards.injury}, fire=${f.hazards.fire}, trap=${f.hazards.trapped}`),
      el("div", {}, el("strong", {}, "Evidence Keys: "), el("span", { className: "mono" }, f.evidenceFields.join(", ") || "none")),
      el("div", {}, el("strong", {}, "Flags: "), f.flags.join(", ") || "none")
    )
  ));

  // Decision
  if (c.decision) {
    body.appendChild(el("div", { className: "insp-section" },
      el("h3", {}, "IDRL Decision"),
      el("div", { className: "kv-grid" },
        el("div", {}, el("strong", {}, "Action: "), c.decision.action),
        el("div", {}, el("strong", {}, "Urgency: "), c.decision.urgency),
        el("div", {}, el("strong", {}, "Resources: "), c.decision.resources.join(", ") || "none"),
        el("div", {}, el("strong", {}, "Matched Rules: "), c.decision.rules.join(" → ") || "none")
      ),
      c.decision.notes.length
        ? el("ul", {}, ...c.decision.notes.map(n => el("li", {}, n)))
        : null
    ));
  }

  // Bindings & Case Actions
  const caseBindings = st.bindings.filter(b => b.caseId === c.caseId);
  const bindDiv = el("div", { className: "insp-section" }, el("h3", {}, "Active Holds & Assignments"));
  if (caseBindings.length === 0) {
    bindDiv.appendChild(el("p", { className: "muted" }, "No active unit bindings."));
  } else {
    for (const b of caseBindings) {
      const rem = b.stage === "held" ? `expires in ${Math.max(0, b.expiresAt - st.now)} s` : "assigned";
      const appBtn = b.stage === "held" ? el("button", {
        type: "button",
        className: "btn btn-compact btn-safe",
        disabled: !connected ? "disabled" : null,
        onClick: async () => {
          try {
            clearBanner();
            await apiPost("/sim/v1/events", {
              runId: st.runId,
              eventId: nextEventId("approve"),
              type: "approve",
              caseId: c.caseId,
              data: { bindingId: b.id, expectedGeneration: c.generation }
            });
            await pollOnce();
          } catch (err) {
            showBanner(`${err.code || "ERROR"}: ${err.message || "Approve failed"}`, true);
          }
        }
      }, "Approve Unit") : null;

      bindDiv.appendChild(el("div", { className: "binding-card" },
        el("span", { className: "mono" }, `${b.id}: ${b.unitId} (${b.capability}) — ${b.stage.toUpperCase()}, ETA ${b.etaSeconds}s, ${rem}`),
        appBtn
      ));
    }
  }

  const actionsRow = el("div", { className: "action-row" });
  if (c.phase === "paused") {
    actionsRow.appendChild(el("button", {
      type: "button",
      className: "btn btn-compact btn-amber",
      disabled: !connected ? "disabled" : null,
      onClick: async () => {
        try {
          clearBanner();
          await apiPost("/sim/v1/events", { runId: st.runId, eventId: nextEventId("retry"), type: "retry", caseId: c.caseId, data: {} });
          await pollOnce();
        } catch (err) {
          showBanner(`${err.code || "ERROR"}: ${err.message || "Retry failed"}`, true);
        }
      }
    }, "Retry Case"));
  }
  if (c.phase !== "closed") {
    actionsRow.appendChild(el("button", {
      type: "button",
      className: "btn btn-compact btn-rust",
      disabled: !connected ? "disabled" : null,
      onClick: async () => {
        try {
          clearBanner();
          await apiPost("/sim/v1/events", { runId: st.runId, eventId: nextEventId("close"), type: "close", caseId: c.caseId, data: { reason: "completed" } });
          await pollOnce();
        } catch (err) {
          showBanner(`${err.code || "ERROR"}: ${err.message || "Close failed"}`, true);
        }
      }
    }, "Close Case"));
  }
  bindDiv.appendChild(actionsRow);
  body.appendChild(bindDiv);

  // Ranked Candidates
  const candSec = el("div", { className: "insp-section" }, el("h3", {}, "Ranked Candidates"));
  const capEntries = Object.entries(c.candidates || {});
  if (capEntries.length === 0) {
    candSec.appendChild(el("p", { className: "muted" }, "No candidate search run (pin or dispatch capability required)."));
  } else {
    const tbl = el("table", { className: "cand-table" },
      el("thead", {}, el("tr", {},
        el("th", {}, "Cap"), el("th", {}, "Unit"), el("th", {}, "Home"), el("th", {}, "ETA (s)"), el("th", {}, "Eligibility")
      )),
      el("tbody", {}, ...capEntries.flatMap(([cap, rows]) =>
        rows.map(r => el("tr", {},
          el("td", {}, cap),
          el("td", { className: "mono" }, r.unitId),
          el("td", {}, r.homeZone),
          el("td", { className: "mono" }, r.etaSeconds > 0 ? `${r.etaSeconds} s` : "—"),
          el("td", {}, r.eligible ? "ELIGIBLE" : (r.exclusionReason || "EXCLUDED"))
        ))
      ))
    );
    candSec.appendChild(tbl);
  }
  body.appendChild(candSec);
}

function renderFleetAndTraces(st) {
  document.getElementById("units-count").textContent = `${st.units.length} units`;
  const fleet = document.getElementById("fleet-list");
  clear(fleet);

  const tbl = el("table", { className: "fleet-table" },
    el("thead", {}, el("tr", {},
      el("th", {}, "Unit"), el("th", {}, "Zone"), el("th", {}, "Cap"), el("th", {}, "Status"), el("th", {}, "Toggle")
    )),
    el("tbody", {}, ...st.units.map(u => el("tr", {},
      el("td", { className: "mono" }, u.id),
      el("td", {}, u.homeZone),
      el("td", {}, u.capability),
      el("td", {}, el("span", { className: `chip chip-${u.status}` }, u.status)),
      el("td", {}, el("button", {
        type: "button",
        className: "btn btn-compact",
        disabled: !connected ? "disabled" : null,
        onClick: async () => {
          try {
            clearBanner();
            await apiPost("/sim/v1/events", {
              runId: st.runId,
              eventId: nextEventId("avail"),
              type: "availability",
              data: { unitId: u.id, serviceable: !u.serviceable }
            });
            await pollOnce();
          } catch (err) {
            showBanner(`${err.code || "ERROR"}: ${err.message || "Toggle failed"}`, true);
          }
        }
      }, u.serviceable ? "Set Offline" : "Restore"))
    )))
  );
  fleet.appendChild(tbl);

  document.getElementById("traces-count").textContent = `${st.traces.length} entries`;
  const tList = document.getElementById("trace-list");
  clear(tList);
  for (const tr of [...st.traces].reverse()) {
    const ruleStr = tr.matchedRules.length ? tr.matchedRules.join(", ") : "—";
    const reqStr = tr.proposedEffects.length ? tr.proposedEffects.join(", ") : "—";
    const actStr = tr.actualChanges.length ? tr.actualChanges.join(", ") : "none";
    const rejStr = tr.rejectedReasons.length ? ` | blocked: ${tr.rejectedReasons.join(", ")}` : "";
    tList.appendChild(el("div", { className: "trace-item" },
      el("div", { className: "mono" }, `#${tr.seq} t=${tr.logicalTime}s ${tr.caseId || "GLOBAL"} (${tr.eventId})`),
      el("div", {}, `rules: ${ruleStr} → req: ${reqStr} → act: ${actStr}${rejStr}`)
    ));
  }
}

function renderPolicyOutline(rules) {
  document.getElementById("pol-rule-count").textContent = `${rules.length} rules`;
  const box = document.getElementById("pol-outline");
  clear(box);
  if (!rules.length) {
    box.appendChild(el("p", { className: "muted" }, "No compiled rules."));
    return;
  }
  box.appendChild(el("table", { className: "outline-table" },
    el("thead", {}, el("tr", {}, el("th", {}, "Priority"), el("th", {}, "Rule Name"), el("th", {}, "Src #"))),
    el("tbody", {}, ...rules.map(r => el("tr", {},
      el("td", { className: "mono" }, String(r.priority)),
      el("td", { className: "mono" }, r.name),
      el("td", { className: "mono" }, String(r.sourceIndex))
    )))
  ));
}

function renderDiagnostics(diags, valid, candidateHash) {
  const box = document.getElementById("pol-diags");
  clear(box);
  if (valid === true) {
    box.appendChild(el("div", { className: "diag-ok" }, `Valid IDRL policy (candidate hash: ${candidateHash.slice(0, 12)})`));
    return;
  }
  if (!diags || diags.length === 0) return;
  for (const d of diags) {
    box.appendChild(el("div", { className: "diag-err" },
      el("strong", {}, `[${d.stage} ${d.line}:${d.column}] ${d.code}`),
      d.token ? ` near "${d.token}"` : "",
      `: ${d.message}`
    ));
  }
}

async function loadActivePolicy(overwriteTextarea = true) {
  const pol = await apiGet("/sim/v1/policy");
  activePolicyHash = pol.hash;
  activePolicySource = pol.source;
  document.getElementById("pol-active-hash").textContent = `hash: ${pol.hash.slice(0, 12)}`;
  if (overwriteTextarea) {
    document.getElementById("policy-textarea").value = pol.source;
    policyDirty = false;
    policyValidatedOk = true;
    lastValidatedSource = pol.source;
    document.getElementById("pol-dirty-badge").textContent = "Clean";
    renderDiagnostics([], true, pol.hash);
    renderPolicyOutline(pol.rules);
  }
  updateActivateButton();
}

function renderAll() {
  if (!snapshot) return;
  renderHeader(snapshot);
  renderAlertsAndCases(snapshot);
  renderInspector(snapshot);
  renderFleetAndTraces(snapshot);
}

async function pollOnce() {
  if (pollInFlight) return;
  pollInFlight = true;
  const mySeq = ++pollSeq;
  try {
    const prevRun = snapshot ? snapshot.runId : null;
    const prevHash = snapshot ? snapshot.activePolicy.hash : null;
    const st = await apiGet("/sim/v1/state");
    if (mySeq !== pollSeq) return; // ignore older response
    snapshot = st;
    setConnected(true);
    renderAll();

    if (prevRun && prevRun !== st.runId) {
      selectedCaseId = null;
      await loadActivePolicy(true);
    } else if (!activePolicyHash || (prevHash && prevHash !== st.activePolicy.hash && !policyDirty)) {
      await loadActivePolicy(true);
    }
  } catch {
    setConnected(false);
    stopPlay();
  } finally {
    pollInFlight = false;
  }
}

function wireEvents() {
  const tabOps = document.getElementById("tab-ops");
  const tabPol = document.getElementById("tab-policy");
  const viewOps = document.getElementById("view-ops");
  const viewPol = document.getElementById("view-policy");

  tabOps.addEventListener("click", () => {
    tabOps.classList.add("is-active"); tabPol.classList.remove("is-active");
    tabOps.setAttribute("aria-selected", "true"); tabPol.setAttribute("aria-selected", "false");
    viewOps.classList.remove("hidden"); viewPol.classList.add("hidden");
  });
  tabPol.addEventListener("click", () => {
    tabPol.classList.add("is-active"); tabOps.classList.remove("is-active");
    tabPol.setAttribute("aria-selected", "true"); tabOps.setAttribute("aria-selected", "false");
    viewPol.classList.remove("hidden"); viewOps.classList.add("hidden");
  });

  document.querySelectorAll("button[data-scenario]").forEach(btn => {
    btn.addEventListener("click", async () => {
      stopPlay();
      if (!snapshot) return;
      const name = btn.getAttribute("data-scenario");
      try {
        clearBanner();
        await apiPost("/sim/v1/scenario", { runId: snapshot.runId, eventId: nextEventId(`sc-${name}`), name });
        await pollOnce();
        showBanner(`Loaded '${name}' scenario.`);
      } catch (err) {
        showBanner(`${err.code || "ERROR"}: ${err.message || "Scenario failed"}`, true);
      }
    });
  });

  document.querySelectorAll("button[data-tick]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!snapshot) return;
      const seconds = Number(btn.getAttribute("data-tick"));
      try {
        clearBanner();
        await apiPost("/sim/v1/events", { runId: snapshot.runId, eventId: nextEventId("tick"), type: "tick", data: { seconds } });
        await pollOnce();
      } catch (err) {
        showBanner(`${err.code || "ERROR"}: ${err.message || "Tick failed"}`, true);
      }
    });
  });

  document.getElementById("btn-play").addEventListener("click", () => {
    if (playing) {
      stopPlay();
      return;
    }
    playing = true;
    const btn = document.getElementById("btn-play");
    btn.textContent = "Pause";
    btn.setAttribute("aria-pressed", "true");
    let tickInFlight = false;
    playTimer = setInterval(async () => {
      if (!playing || !snapshot || tickInFlight) return;
      tickInFlight = true;
      try {
        await apiPost("/sim/v1/events", { runId: snapshot.runId, eventId: nextEventId("play"), type: "tick", data: { seconds: 1 } });
        await pollOnce();
      } catch {
        stopPlay();
      } finally {
        tickInFlight = false;
      }
    }, 1000);
  });

  const resetPanel = document.getElementById("reset-panel");
  document.getElementById("btn-reset-open").addEventListener("click", () => {
    stopPlay();
    document.getElementById("reset-run-id").value = `run-${Date.now()}`;
    resetPanel.classList.remove("hidden");
  });
  document.getElementById("btn-reset-cancel").addEventListener("click", () => resetPanel.classList.add("hidden"));
  document.getElementById("btn-reset-confirm").addEventListener("click", async () => {
    if (!snapshot) return;
    const newRunId = document.getElementById("reset-run-id").value.trim();
    const fixture = document.getElementById("reset-fixture").value;
    try {
      clearBanner();
      await apiPost("/sim/v1/reset", { currentRunId: snapshot.runId, newRunId, fixture });
      resetPanel.classList.add("hidden");
      selectedCaseId = null;
      await pollOnce();
      await loadActivePolicy(true);
      showBanner(`Reset complete: runId=${newRunId}, fixture=${fixture}`);
    } catch (err) {
      showBanner(`${err.code || "ERROR"}: ${err.message || "Reset failed"}`, true);
    }
  });

  const textarea = document.getElementById("policy-textarea");
  textarea.addEventListener("input", () => {
    policyDirty = textarea.value !== activePolicySource;
    if (textarea.value !== lastValidatedSource) {
      policyValidatedOk = false;
    }
    document.getElementById("pol-dirty-badge").textContent = policyDirty ? "Unsaved edits" : "Clean";
    updateActivateButton();
  });

  document.getElementById("btn-pol-revert").addEventListener("click", () => {
    textarea.value = activePolicySource;
    policyDirty = false;
    policyValidatedOk = true;
    lastValidatedSource = activePolicySource;
    document.getElementById("pol-dirty-badge").textContent = "Clean";
    document.getElementById("pol-conflict-banner").classList.add("hidden");
    updateActivateButton();
  });

  document.getElementById("btn-pol-validate").addEventListener("click", async () => {
    try {
      clearBanner();
      const res = await apiPost("/sim/v1/policy/validate", { source: textarea.value });
      if (res.valid) {
        policyValidatedOk = true;
        policyDirty = false; // validated candidate ready for activation
        lastValidatedSource = textarea.value;
        renderDiagnostics([], true, res.candidateHash);
        renderPolicyOutline(res.rules);
      } else {
        policyValidatedOk = false;
        renderDiagnostics(res.diagnostics, false, null);
      }
      updateActivateButton();
    } catch (err) {
      policyValidatedOk = false;
      updateActivateButton();
      showBanner(`${err.code || "ERROR"}: ${err.message || "Validation failed"}`, true);
    }
  });

  document.getElementById("btn-pol-activate").addEventListener("click", async () => {
    if (!snapshot) return;
    try {
      clearBanner();
      const res = await apiPost("/sim/v1/policy/activate", {
        runId: snapshot.runId,
        eventId: nextEventId("pol"),
        source: textarea.value,
        expectedHash: activePolicyHash
      });
      document.getElementById("pol-conflict-banner").classList.add("hidden");
      await loadActivePolicy(true);
      await pollOnce();
      showBanner(`Policy activated: ${res.newHash.slice(0, 12)} (reevaluated ${res.changedCaseIds.length} cases).`);
    } catch (err) {
      if (err && err.code === "STALE_POLICY_HASH") {
        document.getElementById("pol-conflict-msg").textContent =
          "Active policy hash changed before activation. Reload active policy or review your local draft.";
        document.getElementById("pol-conflict-banner").classList.remove("hidden");
      } else {
        showBanner(`${err.code || "ERROR"}: ${err.message || "Activation failed"}`, true);
      }
    }
  });

  document.getElementById("btn-pol-reload").addEventListener("click", async () => {
    await loadActivePolicy(false);
    policyDirty = textarea.value !== activePolicySource;
    document.getElementById("pol-dirty-badge").textContent = policyDirty ? "Unsaved edits" : "Clean";
    document.getElementById("pol-conflict-banner").classList.add("hidden");
    showBanner("Reloaded active policy hash without losing your draft. Click Validate then Activate to apply.");
  });
}

async function init() {
  wireEvents();
  await pollOnce();
  await loadActivePolicy(true).catch(() => {});
  setInterval(pollOnce, 500);
}

init();
