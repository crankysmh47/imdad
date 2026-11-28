import { capturePcmInput } from "./audio-capture.js";
import { pcmEncoder } from "./voice.js";
import { incidentGlyph } from "./glyphs.js";

export function voiceNote(el, onState) {
  el.innerHTML = `
    <div class="note-controls">
      <button type="button" class="intake-record" data-record>${incidentGlyph("Microphone")}<span>Record message</span></button>
      <button type="button" data-reset hidden>Discard recording</button>
      <progress value="0" max="1" aria-label="Microphone level" hidden></progress><audio controls hidden aria-label="Preview voice message"></audio>
    </div>
    <p class="fine muted" role="status">Record up to 40 seconds.</p>`;
  const record = el.querySelector("[data-record]");
  const recordText = record.querySelector("span");
  const reset = el.querySelector("[data-reset]");
  const player = el.querySelector("audio");
  const level = el.querySelector("progress");
  const status = el.querySelector("[role=status]");
  let context,
    stream,
    disconnectInput,
    timer,
    url,
    chunks = [],
    active = false,
    disposed = false,
    captureVersion = 0;

  function closeInput() {
    active = false;
    level.hidden = true;
    level.value = 0;
    clearTimeout(timer);
    disconnectInput?.();
    disconnectInput = null;
    stream?.getTracks().forEach((track) => track.stop());
    context?.close().catch(() => {});
    stream = context = null;
  }

  function discard() {
    captureVersion++;
    closeInput();
    player.removeAttribute("src");
    player.load();
    if (url) URL.revokeObjectURL(url);
    url = null;
    chunks = [];
    player.hidden = reset.hidden = true;
    recordText.textContent = "Record message";
    status.textContent = "Record up to 40 seconds.";
    onState(false);
  }

  function stop() {
    closeInput();
    if (!chunks.length) {
      status.textContent = "No audio was captured. Try recording again.";
      recordText.textContent = "Record message";
      onState(false);
      return;
    }
    url = URL.createObjectURL(waveFile(chunks));
    player.src = url;
    player.hidden = reset.hidden = false;
    recordText.textContent = "Record again";
    status.textContent = "Listen back or send your message.";
    onState(true);
  }

  record.onclick = async () => {
    if (active) return stop();
    discard();
    const version = captureVersion;
    record.disabled = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Microphone requires a secure connection.");
      const Context = window.AudioContext || window.webkitAudioContext;
      context = new Context();
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true },
        video: false,
      });
      if (disposed || version !== captureVersion) {
        acquired.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = acquired;
      await context.resume();
      if (disposed || version !== captureVersion) return;
      const encoder = pcmEncoder(context.sampleRate);
      const disconnect = await capturePcmInput(context, stream, (samples) => {
        if (!active) return;
        chunks.push(encoder(samples));
        let peak = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        level.value = peak;
      });
      if (disposed || version !== captureVersion) {
        disconnect();
        return;
      }
      disconnectInput = disconnect;
      level.hidden = false;
      active = true;
      recordText.textContent = "Stop recording";
      status.textContent = "Recording";
      timer = setTimeout(stop, 40000);
    } catch (e) {
      closeInput();
      status.textContent =
        e.name === "NotAllowedError"
          ? "Microphone permission denied. You can choose what happened instead."
          : e.message || "Microphone unavailable.";
    } finally {
      record.disabled = false;
    }
  };
  reset.onclick = discard;
  return {
    getAudio: () => chunks,
    discard,
    destroy() {
      disposed = true;
      discard();
      record.onclick = reset.onclick = null;
    },
  };
}

function waveFile(chunks) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset, value) =>
    [...value].forEach((char, i) =>
      header.setUint8(offset + i, char.charCodeAt(0)),
    );
  text(0, "RIFF");
  header.setUint32(4, 36 + size, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint32(28, 32000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, size, true);
  return new Blob([header, ...chunks], { type: "audio/wav" });
}

export function sendVoiceNote(caseId, token, chunks, signal, onReceived) {
  return new Promise((resolve, reject) => {
    const url = new URL("/api/v1/voice", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    let timer = setTimeout(
      () =>
        finish(new Error("Voice connection timed out. Retry the same ticket.")),
      10000,
    );
    let finished = false;
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      if (error) reject(error);
      else resolve();
    }
    function cancel() {
      finish(new Error("Voice transfer canceled."));
    }
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) return cancel();
    socket.onopen = () =>
      socket.send(JSON.stringify({ type: "join", case_id: caseId, token }));
    socket.onerror = socket.onclose = () =>
      finish(
        new Error("Voice message connection failed. Retry the same ticket."),
      );
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      const message = JSON.parse(event.data);
      if (message.type === "error") return finish(new Error(message.detail));
      if (message.type === "turn_saved") return finish();
      if (message.type === "turn_received") {
        clearTimeout(timer);
        timer = setTimeout(
          () => finish(new Error("Transcription is taking longer than expected. Retry this ticket.")),
          75000,
        );
        onReceived?.();
        return;
      }
      if (message.type !== "ready") return;
      socket.send(JSON.stringify({ type: "turn_start" }));
      // Group small capture buffers to reduce the number of WebSocket frames.
      const samples = new Uint8Array(
        chunks.reduce((size, chunk) => size + chunk.byteLength, 0),
      );
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(new Uint8Array(chunk), offset);
        offset += chunk.byteLength;
      }
      for (let i = 0; i < samples.length; i += 16000)
        socket.send(samples.subarray(i, i + 16000));
      socket.send(JSON.stringify({ type: "turn_end", receipt: true }));
    };
  });
}
