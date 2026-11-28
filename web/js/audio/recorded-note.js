import { buildVoiceWsUrl } from "./voice-client.js";

export function waveFile(chunks) {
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

export function sendVoiceNote(caseId, token, chunks, signal, onReceived, recordingId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(buildVoiceWsUrl());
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
      socket.send(JSON.stringify({ type: "turn_end", receipt: true, recording_id: recordingId }));
    };
  });
}
