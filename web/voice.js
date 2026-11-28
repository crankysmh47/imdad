import { capturePcmInput } from "./audio-capture.js";
const RATE = 16000;

// Average samples over each output interval, carrying fractional intervals
// between Web Audio callbacks (including on devices running at 44.1 kHz).
export function pcmEncoder(inputRate) {
  const width = inputRate / RATE;
  let filled = 0;
  let sum = 0;
  return (samples) => {
    const bytes = new DataView(
      new ArrayBuffer(2 * Math.ceil((samples.length + filled) / width + 1)),
    );
    let written = 0;
    for (const sample of samples) {
      let remaining = 1;
      while (remaining > 1e-8) {
        const take = Math.min(remaining, width - filled);
        sum += sample * take;
        filled += take;
        remaining -= take;
        if (width - filled < 1e-8) {
          const value = Math.max(-1, Math.min(1, sum / width));
          bytes.setInt16(
            written,
            Math.round(value * (value < 0 ? 32768 : 32767)),
            true,
          );
          written += 2;
          sum = 0;
          filled = 0;
        }
      }
    }
    return bytes.buffer.slice(0, written);
  };
}

export function mountVoice(
  el,
  {
    caseId,
    token,
    onTranscript,
    onRefresh,
    onSignal,
    onDisconnect,
    autoConnect = false,
    joinLabel = "Connect voice",
  },
) {
  el.innerHTML = `<div class="voice-panel">
    <p class="voice-state" role="status" aria-live="polite">Voice disconnected</p>
    <div class="voice-controls"><button type="button" data-join>Connect voice</button>
    <button type="button" data-talk aria-pressed="false" disabled>Hold to talk</button>
    <button type="button" data-sound hidden>Enable call audio</button></div>
    </div>`;
  const join = el.querySelector("[data-join]");
  const talk = el.querySelector("[data-talk]");
  const sound = el.querySelector("[data-sound]");
  const status = el.querySelector("[role=status]");
  join.textContent = joinLabel;
  talk.style.touchAction = "none";
  const events = new AbortController();
  const listen = (node, name, fn) =>
    node.addEventListener(name, fn, { signal: events.signal });
  let socket, audio, stream, disconnectInput, encode;
  let live = true,
    ready = false,
    held = false,
    recording = false,
    pendingMic = false;
  let nextPlayback = 0,
    turnTimer,
    reconnectTimer,
    retries = 0,
    generation = 0;
  const players = new Set();

  function stopPlayback() {
    for (const node of players) node.stop();
    players.clear();
    nextPlayback = 0;
  }

  function play(buffer) {
    if (!buffer.byteLength || buffer.byteLength % 2) return;
    onSignal?.(buffer, "remote");
    if (!audio || recording || audio.state !== "running") return;
    const data = new DataView(buffer);
    const clip = audio.createBuffer(1, data.byteLength / 2, RATE);
    const channel = clip.getChannelData(0);
    for (let i = 0; i < channel.length; i++)
      channel[i] = data.getInt16(i * 2, true) / 32768;
    const node = audio.createBufferSource();
    node.buffer = clip;
    node.connect(audio.destination);
    const at = Math.max(audio.currentTime + 0.015, nextPlayback);
    node.start(at);
    nextPlayback = at + clip.duration;
    players.add(node);
    node.onended = () => {
      players.delete(node);
      node.disconnect();
    };
  }

  function release() {
    held = false;
    clearTimeout(turnTimer);
    if (!recording) return;
    recording = false;
    for (const track of stream?.getAudioTracks() || []) track.enabled = false;
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ type: "turn_end" }));
    talk.setAttribute("aria-pressed", "false");
    talk.textContent = "Hold to talk";
    status.textContent = "Connected · Listening";
  }

  function stopMicrophone() {
    release();
    disconnectInput?.();
    disconnectInput = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  async function press() {
    if (!ready || held || pendingMic) return;
    held = true;
    const version = generation;
    try {
      await audio.resume();
      if (!live || !ready || version !== generation) return;
      sound.hidden = true;
      if (!stream) {
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error(
            "A secure connection is required for the microphone.",
          );
        pendingMic = true;
        status.textContent = "Waiting for microphone permission";
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
          video: false,
        });
        if (!live || version !== generation || !ready) {
          acquired.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = acquired;
        for (const track of stream.getAudioTracks()) track.enabled = false;
        const disconnect = await capturePcmInput(audio, stream, (samples) => {
          if (!recording || socket?.readyState !== WebSocket.OPEN) return;
          if (socket.bufferedAmount > 256000) {
            release();
            status.textContent =
              "Connection slow. Pause, then repeat your last phrase.";
            return;
          }
          const pcm = encode(samples);
          if (!pcm.byteLength) return;
          socket.send(pcm);
          onSignal?.(pcm, "local");
        });
        if (!live || version !== generation || !ready) {
          disconnect();
          return;
        }
        disconnectInput = disconnect;
      }
      if (!live || !ready || version !== generation) return;
      if (!held) {
        status.textContent = "Microphone ready · Hold to talk";
        return;
      }
      stopPlayback();
      encode = pcmEncoder(audio.sampleRate);
      socket.send(JSON.stringify({ type: "turn_start" }));
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
      recording = true;
      talk.setAttribute("aria-pressed", "true");
      talk.textContent = "Release to listen";
      status.textContent = "Transmitting";
      turnTimer = setTimeout(release, 59000);
    } catch (error) {
      held = false;
      if (live && version === generation) {
        stopMicrophone();
        status.textContent =
          error.name === "NotAllowedError"
            ? "Microphone permission denied. You can still listen."
            : "Microphone unavailable. Check your audio device and try again.";
      }
    } finally {
      pendingMic = false;
    }
  }

  function disconnect(message) {
    generation++;
    clearTimeout(reconnectTimer);
    ready = false;
    stopMicrophone();
    stopPlayback();
    if (socket) {
      socket.onclose = socket.onmessage = socket.onopen = socket.onerror = null;
      socket.close();
      socket = null;
    }
    onTranscript?.("");
    onDisconnect?.();
    talk.disabled = true;
    sound.hidden = true;
    join.disabled = false;
    join.textContent = joinLabel;
    status.textContent = message;
  }

  function openSocket() {
    const url = new URL("/api/v1/voice", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const connection = new WebSocket(url);
    socket = connection;
    connection.binaryType = "arraybuffer";
    join.disabled = false;
    join.textContent = "Disconnect";
    status.textContent = "Connecting voice";
    connection.onopen = () =>
      connection.send(JSON.stringify({ type: "join", case_id: caseId, token }));
    connection.onmessage = (event) => {
      if (typeof event.data !== "string") {
        play(event.data);
        return;
      }
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (message.type) {
        case "ready":
          retries = 0;
          ready = true;
          talk.disabled = false;
          sound.hidden = audio.state === "running";
          status.textContent = "Connected · Listening";
          break;
        case "partial":
          onTranscript?.(message.text);
          break;
        case "final":
          onTranscript?.("");
          onRefresh?.();
          break;
        case "error":
          disconnect(
            message.detail || "Voice unavailable. Reconnect to try again.",
          );
          break;
      }
    };
    connection.onclose = (event) => {
      disconnect("Voice disconnected. Reconnect when ready.");
      if (live && ![1000, 1008].includes(event.code) && retries < 3) {
        retries++;
        status.textContent = "Connection interrupted · Reconnecting";
        reconnectTimer = setTimeout(openSocket, 1000 * retries);
      }
    };
  }

  listen(join, "click", async () => {
    if (socket) {
      disconnect("Voice disconnected");
      return;
    }
    clearTimeout(reconnectTimer);
    join.disabled = true;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!audio) audio = new Context();
      await audio.resume();
      if (live) openSocket();
    } catch {
      disconnect("Audio could not start. Check browser audio permissions.");
    }
  });
  listen(sound, "click", async () => {
    try {
      await audio.resume();
      sound.hidden = true;
    } catch {
      status.textContent = "Audio could not start. Check browser audio permissions.";
    }
  });
  if (autoConnect) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (Context) {
      audio = new Context();
      openSocket();
    }
  }
  listen(talk, "pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    talk.focus();
    talk.setPointerCapture(event.pointerId);
    press();
  });
  for (const event of [
    "pointerup",
    "pointercancel",
    "lostpointercapture",
    "blur",
  ])
    listen(talk, event, release);
  listen(talk, "contextmenu", (event) => event.preventDefault());
  listen(talk, "keydown", (event) => {
    if (![" ", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) press();
  });
  listen(talk, "keyup", (event) => {
    if (![" ", "Enter"].includes(event.key)) return;
    event.preventDefault();
    release();
  });
  // Assistive technologies can issue a click without pointer or key events.
  listen(talk, "click", (event) => {
    if (!event.detail) held ? release() : press();
  });
  listen(window, "blur", release);
  listen(document, "visibilitychange", () => {
    if (document.hidden) release();
  });
  return () => {
    live = false;
    events.abort();
    disconnect("Voice disconnected");
    if (audio && audio.state !== "closed") audio.close().catch(() => {});
    el.replaceChildren();
  };
}
