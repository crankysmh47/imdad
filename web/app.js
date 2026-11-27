const $ = (id) => document.getElementById(id);

let lastAction = null;
let socket = null;

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function setBanner(msg, isError = false) {
  const el = $("status-banner");
  el.textContent = msg;
  el.className = isError ? "status-banner error" : "status-banner";
}

function showJson(targetId, data) {
  $(targetId).textContent = JSON.stringify(data, null, 2);
}

function parseJsonOrNull(raw) {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") return null;
  return JSON.parse(trimmed);
}

async function api(path, { method = "GET", token = "", body = undefined } = {}) {
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    throw new Error(`${res.status}: ${payload.detail || JSON.stringify(payload)}`);
  }
  return payload;
}

function renderWhatsapp(preview) {
  const box = $("whatsapp-box");
  if (!preview) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = "";
  const title = document.createElement("div");
  title.innerHTML = `<strong>WhatsApp preview · ${preview.simulated ? "Simulated" : "Live"}</strong> (${preview.receipt_id})`;
  const text = document.createElement("div");
  text.textContent = preview.text;
  const link = document.createElement("a");
  link.href = preview.tracking_path;
  link.textContent = preview.tracking_path;
  link.target = "_blank";
  link.rel = "noopener";
  box.append(title, text, link);
}

function syncFromCase(data) {
  if (data.assessment && data.assessment.revision != null) {
    $("approve-rev").value = String(data.assessment.revision);
  }
  if (data.candidates && data.candidates.length) {
    $("approve-unit").value = data.candidates[0].unit_id;
    $("approve-cap").value = data.candidates[0].capability;
  }
  if (data.assignments && data.assignments.length) {
    const latest = data.assignments[data.assignments.length - 1];
    $("assignment-id").value = latest.assignment_id;
    $("crew-id").value = latest.unit_id;
  }
  if ("whatsapp_preview" in data) {
    renderWhatsapp(data.whatsapp_preview);
  }
}

async function checkHealth() {
  const pill = $("health-pill");
  try {
    const data = await api("/health");
    pill.textContent = `mode: ${data.mode} · ready: ${data.ready}`;
    pill.className = data.ready ? "badge badge-ok" : "badge badge-warn";
  } catch (err) {
    pill.textContent = `health error: ${err.message}`;
    pill.className = "badge badge-err";
  }
}

async function createCase() {
  const rawText = $("caller-text").value.trim();
  const data = await api("/cases", {
    method: "POST",
    body: {
      desk: $("caller-desk").value,
      pin: parseJsonOrNull($("caller-pin").value),
      witness_pin: parseJsonOrNull($("caller-witness-pin").value),
      text: rawText && rawText !== "null" ? rawText : null,
    },
  });
  $("active-case-id").value = data.case_id;
  $("caller-token").value = data.caller_token;
  setBanner(`Created case ${data.case_id}`);
  await refreshCaller();
}

async function refreshCaller() {
  const caseId = $("active-case-id").value.trim();
  const token = $("caller-token").value.trim();
  if (!caseId || !token) return;
  const view = await api(`/cases/${encodeURIComponent(caseId)}`, { token });
  showJson("caller-out", view);
  syncFromCase(view);
}

async function setPin() {
  const caseId = $("active-case-id").value.trim();
  const token = $("caller-token").value.trim();
  const payload = {
    action: "set_pin",
    action_id: uuid(),
    pin: parseJsonOrNull($("caller-pin").value),
    witness_pin: parseJsonOrNull($("caller-witness-pin").value),
  };
  const view = await api(`/cases/${encodeURIComponent(caseId)}/actions`, {
    method: "POST",
    token,
    body: payload,
  });
  showJson("caller-out", view);
  setBanner("Caller pin updated.");
}

async function login(role, id, passcode, tokenInputId, outId) {
  const data = await api("/session", {
    method: "POST",
    body: { role, id, passcode },
  });
  $(tokenInputId).value = data.token;
  showJson(outId, data);
  setBanner(`Signed in as ${role} ${data.unit_id || data.desk}`);
  return data;
}

async function runCaseAction(action, extra = {}, replayPayload = null) {
  const caseId = $("active-case-id").value.trim();
  const token = $("desk-token").value.trim();
  const payload = replayPayload || { action, action_id: uuid(), ...extra };
  lastAction = { caseId, payload };
  const view = await api(`/cases/${encodeURIComponent(caseId)}/actions`, {
    method: "POST",
    token,
    body: payload,
  });
  showJson("desk-out", view);
  syncFromCase(view);
  setBanner(`Dispatcher action ${payload.action} applied.`);
  return view;
}

async function runCrewAction(action) {
  const assignmentId = $("assignment-id").value.trim();
  const token = $("crew-token").value.trim();
  const updated = await api(`/crew/assignments/${encodeURIComponent(assignmentId)}/actions`, {
    method: "POST",
    token,
    body: { action, action_id: uuid() },
  });
  showJson("crew-out", updated);
  setBanner(`Crew action ${action} -> ${updated.status}`);
  return updated;
}

async function runWorkedExample() {
  setBanner("Running worked example…");
  await createCase();
  await login("dispatcher", $("caller-desk").value, "fixture", "desk-token", "desk-out");
  await runCaseAction("confirm_pin");
  const revRaw = $("approve-rev").value.trim();
  await runCaseAction("approve", {
    unit_id: $("approve-unit").value.trim(),
    capability: $("approve-cap").value,
    revision: revRaw ? Number(revRaw) : null,
    reason: $("desk-reason").value.trim() || null,
  });
  await login("crew", $("crew-id").value.trim(), "fixture", "crew-token", "crew-out");
  await runCrewAction("acknowledge");
  await runCrewAction("depart");
  await refreshCaller();
  setBanner("Worked example completed: case assigned, crew en_route, caller updated.");
}

function appendVoiceLog(line) {
  const el = $("voice-log");
  el.textContent = `${el.textContent}\n${line}`.trim();
}

function connectVoice() {
  if (socket) socket.close();
  const role = $("voice-role").value;
  const caseId = $("active-case-id").value.trim();
  const token = (role === "caller" ? $("caller-token") : $("desk-token")).value.trim();
  const proto = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${proto}://${location.host}/api/v1/voice`);
  socket.binaryType = "arraybuffer";
  $("voice-log").textContent = `Connecting as ${role}…`;
  socket.onopen = () => {
    socket.send(JSON.stringify({ type: "join", case_id: caseId, token }));
  };
  socket.onmessage = (event) => {
    if (typeof event.data === "string") {
      appendVoiceLog(`<- JSON ${event.data}`);
    } else {
      appendVoiceLog(`<- PCM ${event.data.byteLength} bytes`);
    }
  };
  socket.onclose = (event) => appendVoiceLog(`Closed (${event.code})`);
  socket.onerror = () => appendVoiceLog("WebSocket error");
}

function sendSyntheticTurn() {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    setBanner("Connect the voice socket first.", true);
    return;
  }
  const pcm = new Int16Array(320);
  socket.send(JSON.stringify({ type: "turn_start" }));
  socket.send(pcm.buffer);
  socket.send(JSON.stringify({ type: "turn_end" }));
  appendVoiceLog("-> Sent turn_start + 640 PCM bytes + turn_end");
}

async function wrap(fn) {
  try {
    await fn();
  } catch (err) {
    setBanner(err.message, true);
  }
}

$("btn-worked-example").addEventListener("click", () => wrap(runWorkedExample));
$("btn-create-case").addEventListener("click", () => wrap(createCase));
$("btn-set-pin").addEventListener("click", () => wrap(setPin));
$("btn-refresh-caller").addEventListener("click", () => wrap(refreshCaller));
$("btn-desk-login").addEventListener("click", () =>
  wrap(() => login("dispatcher", $("desk-id").value.trim(), $("desk-pass").value, "desk-token", "desk-out"))
);
$("btn-list-cases").addEventListener("click", () =>
  wrap(async () => showJson("desk-out", await api("/cases", { token: $("desk-token").value.trim() })))
);
$("btn-get-desk-case").addEventListener("click", () =>
  wrap(async () => {
    const view = await api(`/cases/${encodeURIComponent($("active-case-id").value.trim())}`, {
      token: $("desk-token").value.trim(),
    });
    showJson("desk-out", view);
    syncFromCase(view);
  })
);
document.querySelectorAll("[data-case-action]").forEach((btn) => {
  btn.addEventListener("click", () =>
    wrap(() => {
      const action = btn.dataset.caseAction;
      const reason = $("desk-reason").value.trim();
      const extra = ["close", "refer", "reopen"].includes(action) ? { reason } : {};
      return runCaseAction(action, extra);
    })
  );
});
$("btn-approve").addEventListener("click", () =>
  wrap(() => {
    const revRaw = $("approve-rev").value.trim();
    const reason = $("desk-reason").value.trim();
    return runCaseAction("approve", {
      unit_id: $("approve-unit").value.trim(),
      capability: $("approve-cap").value,
      revision: revRaw ? Number(revRaw) : null,
      ...(reason ? { reason } : {}),
    });
  })
);
$("btn-replay-action").addEventListener("click", () =>
  wrap(() => {
    if (!lastAction) throw new Error("No prior dispatcher action to replay.");
    return runCaseAction(lastAction.payload.action, {}, lastAction.payload);
  })
);
$("btn-crew-login").addEventListener("click", () =>
  wrap(() => login("crew", $("crew-id").value.trim(), $("crew-pass").value, "crew-token", "crew-out"))
);
$("btn-crew-inbox").addEventListener("click", () =>
  wrap(async () => {
    const data = await api("/crew/assignments", { token: $("crew-token").value.trim() });
    showJson("crew-out", data);
    if (data.assignments && data.assignments.length) {
      $("assignment-id").value = data.assignments[data.assignments.length - 1].assignment_id;
    }
  })
);
document.querySelectorAll("[data-crew-action]").forEach((btn) => {
  btn.addEventListener("click", () => wrap(() => runCrewAction(btn.dataset.crewAction)));
});
$("btn-voice-connect").addEventListener("click", () => wrap(async () => connectVoice()));
$("btn-voice-turn").addEventListener("click", () => wrap(async () => sendSyntheticTurn()));
$("btn-voice-disconnect").addEventListener("click", () => {
  if (socket) socket.close();
  socket = null;
});

window.addEventListener("DOMContentLoaded", () => {
  checkHealth();
  const params = new URLSearchParams(location.search);
  const track = params.get("track");
  const caseId = params.get("case");
  if (track && caseId) {
    $("caller-token").value = track;
    $("active-case-id").value = caseId;
    setBanner(`Loaded tracking link for case ${caseId}`);
    wrap(refreshCaller);
  }
});
