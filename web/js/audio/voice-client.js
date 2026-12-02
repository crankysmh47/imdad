/**
 * WebSocket voice transport strictly following contracts/v1.md (/api/v1/voice).
 * Derives ws:// or wss:// from window.location. Handles join/ready, push-to-talk
 * turn_start/binary PCM/turn_end framing, partial/final/error events, and capped backoff reconnect.
 */

import { API_ORIGIN } from "../../api-origin.js";

export function buildVoiceWsUrl(loc = window.location) {
  if (API_ORIGIN) {
    const base = API_ORIGIN.replace(/\/+$/, "");
    const url = new URL(`${base}/api/v1/voice`, loc.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
  }
  const proto = loc.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${loc.host}/api/v1/voice`;
}

export function createVoiceClient({
  onReady = () => {},
  onPartial = () => {},
  onFinal = () => {},
  onCaseUpdated = () => {},
  onAudio = () => {},
  onConversation = () => {},
  onError = () => {},
  onStatus = () => {},
} = {}) {
  let ws = null;
  let params = null; // { caseId, token }
  let ready = false;
  let intentionalClose = false;
  let reconnectTimer = null;
  let connectionTimer = null;
  let heartbeatTimer = null;
  let reconnectAttempt = 0;

  function clearReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearSocketTimers() {
    clearTimeout(connectionTimer);
    clearInterval(heartbeatTimer);
  }

  function connect({ caseId, token }) {
    disconnect();
    if (!caseId || !token) return;
    params = { caseId, token };
    intentionalClose = false;
    reconnectAttempt = 0;
    openSocket();
  }

  function openSocket() {
    if (!params) return;
    clearReconnect();
    ready = false;
    onStatus("connecting");

    try {
      ws = new WebSocket(buildVoiceWsUrl());
      ws.binaryType = "arraybuffer";
    } catch (err) {
      onError(err?.message || "Failed to create voice socket");
      scheduleReconnect();
      return;
    }

    const current = ws;
    connectionTimer = setTimeout(() => current.close(), 12000);

    current.onopen = () => {
      if (ws !== current) return;
      current.send(JSON.stringify({ type: "join", case_id: params.caseId, token: params.token }));
    };

    current.onmessage = (evt) => {
      if (ws !== current) return;
      if (evt.data instanceof ArrayBuffer) {
        onAudio(evt.data);
        return;
      }
      if (typeof evt.data !== "string") return;
      let msg = null;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === "ready") {
        clearTimeout(connectionTimer);
        ready = true;
        reconnectAttempt = 0;
        clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          if (ws === current && current.readyState === WebSocket.OPEN) current.send('{"type":"ping"}');
        }, 20000);
        onStatus("ready");
        onReady();
      } else if (msg.type === "conversation") {
        onConversation(msg.joined === true);
      } else if (msg.type === "partial") {
        onPartial(msg.text || "");
      } else if (msg.type === "final") {
        onFinal(msg.turn || null);
      } else if (msg.type === "case_updated") {
        onCaseUpdated(msg);
      } else if (msg.type === "error") {
        onError(msg.detail || "Voice error");
      }
    };

    current.onerror = () => {
      if (ws !== current) return;
      onStatus("error");
    };

    current.onclose = (evt) => {
      if (ws !== current) return;
      clearSocketTimers();
      ready = false;
      ws = null;
      if (intentionalClose) {
        onStatus("closed");
        return;
      }
      // Policy violation (1008) from server auth/conflict should not aggressively spam reconnect
      if (evt.code === 1008) {
        onStatus("error");
        return;
      }
      onStatus("reconnecting");
      scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (intentionalClose || !params) return;
    clearReconnect();
    reconnectAttempt += 1;
    const delay = Math.min(8000, 600 * Math.pow(1.7, reconnectAttempt - 1));
    reconnectTimer = setTimeout(() => {
      openSocket();
    }, delay);
  }

  function retry() {
    if (!params) return;
    intentionalClose = false;
    reconnectAttempt = 0;
    clearSocketTimers();
    if (ws) {
      const old = ws;
      ws = null;
      try {
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        old.onclose = null;
        old.close();
      } catch {
        // ignore
      }
    }
    openSocket();
  }

  function sendTurnStart() {
    if (!ws || ws.readyState !== WebSocket.OPEN || !ready) return false;
    ws.send(JSON.stringify({ type: "turn_start" }));
    return true;
  }

  function sendPcm(arrayBuffer) {
    if (!ws || ws.readyState !== WebSocket.OPEN || !ready) return false;
    if (!arrayBuffer || arrayBuffer.byteLength === 0 || arrayBuffer.byteLength % 2 !== 0) return false;
    if (ws.bufferedAmount > 64000) return false;
    ws.send(arrayBuffer);
    return true;
  }

  function sendTurnEnd() {
    if (!ws || ws.readyState !== WebSocket.OPEN || !ready) return false;
    ws.send(JSON.stringify({ type: "turn_end" }));
    return true;
  }

  function disconnect() {
    intentionalClose = true;
    clearReconnect();
    clearSocketTimers();
    ready = false;
    if (ws) {
      const old = ws;
      ws = null;
      try {
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        old.onclose = null;
        old.close();
      } catch {
        // ignore
      }
    }
    params = null;
  }

  return {
    connect,
    disconnect,
    retry,
    sendConversation(joined) {
      if (!ready || ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify({ type: joined ? "join_conversation" : "leave_conversation" }));
      return true;
    },
    sendTurnStart,
    sendPcm,
    sendTurnEnd,
    isReady: () => ready && Boolean(ws && ws.readyState === WebSocket.OPEN),
  };
}
