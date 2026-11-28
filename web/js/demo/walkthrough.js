/**
 * Repeatable 60-second / 2-minute Faizabad demonstration walkthrough harness (Section C M4 & F.2).
 * Uses ONLY genuine /api/v1 HTTP endpoints and genuine /api/v1/voice WebSocket framing
 * so the mock fixture behaves authentically without inventing any custom endpoints.
 */

import { api } from "../core/api.js";
import { getState, setSession, patchDispatcher } from "../core/store.js";
import { buildVoiceWsUrl } from "../audio/voice-client.js";
import { uuid } from "../core/utils.js";

const FAIZABAD_PIN = [73.08694, 33.66444];
const FAIZABAD_WITNESS = [73.0852, 33.6634];

/**
 * Open a real caller-role /api/v1/voice socket for a fixture case and send a 16 kHz PCM turn.
 * Per mock/api.py: first turn emits Faizabad crash Urdu phrase; subsequent turn emits fire phrase.
 */
export function triggerScriptedCallerVoiceTurn({ caseId, callerToken }) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(buildVoiceWsUrl());
    ws.binaryType = "arraybuffer";
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve();
    };

    const timeout = setTimeout(() => finish(new Error("Voice demo turn timed out")), 5000);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", case_id: caseId, token: callerToken }));
    };

    ws.onmessage = (evt) => {
      if (typeof evt.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === "ready") {
        // Generate 320 samples (640 bytes, multiple of 2) of subtle 16 kHz tone
        const pcm = new Int16Array(320);
        for (let i = 0; i < pcm.length; i++) {
          pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 1800);
        }
        ws.send(JSON.stringify({ type: "turn_start" }));
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(pcm.buffer);
            ws.send(JSON.stringify({ type: "turn_end" }));
            clearTimeout(timeout);
            setTimeout(() => finish(), 250);
          }
        }, 450);
      } else if (msg.type === "error") {
        clearTimeout(timeout);
        finish(new Error(msg.detail || "Voice demo error"));
      }
    };

    ws.onerror = () => {
      clearTimeout(timeout);
      finish(new Error("Voice socket error during demo turn"));
    };
  });
}

/**
 * Run the full Faizabad training scenario against the mock fixture:
 * 1. Ensure dispatcher signed into rawalpindi desk
 * 2. Create a training case near Faizabad Bridge (pin + witness pin, no text yet so voice drives the first turn)
 * 3. Select case so dispatcher voice socket joins
 * 4. Stream real caller voice turn -> Faizabad crash partial & final Urdu transcript + locating animation
 * 5. Confirm caller scene pin so eligible Rawalpindi units rank (excluding busy RWP-A3)
 */
export async function runSixtySecondDemo({
  onStepNotice = () => {},
  onCaseReady = async () => {},
} = {}) {
  const st = getState();
  let deskSession = st.sessions.dispatcher;

  if (!deskSession || deskSession.desk !== "rawalpindi") {
    onStepNotice("Step 1/4: Signing into Rawalpindi fixture desk...");
    const { data } = await api.signIn({ role: "dispatcher", id: "rawalpindi", passcode: "fixture" });
    deskSession = data;
    setSession("dispatcher", data);
  }

  onStepNotice("Step 2/4: Creating Faizabad training case...");
  const { data: created } = await api.createCase({
    desk: "rawalpindi",
    pin: FAIZABAD_PIN,
    witness_pin: FAIZABAD_WITNESS,
    text: null,
  });

  // Save caller session + demo caller token for subsequent fire-phrase turn
  setSession("caller", { case_id: created.case_id, token: created.caller_token, isTracking: false });
  patchDispatcher({
    demoCallerTokens: {
      ...getState().dispatcher.demoCallerTokens,
      [created.case_id]: created.caller_token,
    },
  });

  await onCaseReady(created.case_id);
  await delay(500);

  onStepNotice("Step 3/4: Streaming caller Urdu crash report over /api/v1/voice...");
  await triggerScriptedCallerVoiceTurn({ caseId: created.case_id, callerToken: created.caller_token });
  await delay(350);

  onStepNotice("Step 4/4: Confirming scene pin and ranking Rawalpindi units...");
  await api.caseAction(created.case_id, deskSession.token, {
    action: "confirm_pin",
    action_id: uuid(),
  });

  onStepNotice("Ready: review evidence, click Dispatch (or press A), then use 'Demo caller phrase' for the fire escalation.");
  return created;
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
