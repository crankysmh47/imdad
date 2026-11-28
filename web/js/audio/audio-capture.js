/**
 * Microphone audio capture for push-to-talk.
 * Uses AudioWorklet with ScriptProcessor fallback. Resamples to 16 kHz mono signed 16-bit LE PCM.
 * Exposes AnalyserNode for real-time waveform rendering. Releases all resources cleanly on stop/destroy.
 */

import { float32ToPcm16k } from "./pcm.js";

export function classifyMicError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "denied";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "no_device";
  }
  if (name === "NotSupportedError" || name === "TypeError") {
    return "unsupported";
  }
  return "denied";
}

export function createAudioCapture() {
  let audioCtx = null;
  let stream = null;
  let sourceNode = null;
  let analyser = null;
  let workletNode = null;
  let scriptNode = null;
  let silentGain = null;
  let active = false;

  async function start(onPcmChunk) {
    if (active) return { analyser };
    if (typeof navigator === "undefined" || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const err = new Error("Microphone capture unsupported");
      err.code = "unsupported";
      throw err;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      const err = new Error("Web Audio API unsupported");
      err.code = "unsupported";
      throw err;
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      const wrapped = new Error(err?.message || "Microphone error");
      wrapped.code = classifyMicError(err);
      throw wrapped;
    }

    audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    sourceNode = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.65;

    // Zero-gain sink keeps capture graph alive without feeding mic to speakers
    silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    sourceNode.connect(analyser);

    const sampleRate = audioCtx.sampleRate;
    let usedWorklet = false;

    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        await audioCtx.audioWorklet.addModule("/js/audio/worklet-processor.js");
        workletNode = new AudioWorkletNode(audioCtx, "nida-pcm-capture", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        workletNode.port.onmessage = (evt) => {
          if (!active) return;
          const samples = evt.data;
          if (samples && samples.length) {
            const pcm = float32ToPcm16k(samples, sampleRate);
            if (pcm.byteLength > 0 && pcm.byteLength % 2 === 0) {
              onPcmChunk(pcm);
            }
          }
        };
        analyser.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        usedWorklet = true;
      } catch {
        usedWorklet = false;
      }
    }

    if (!usedWorklet && typeof audioCtx.createScriptProcessor === "function") {
      scriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
      scriptNode.onaudioprocess = (evt) => {
        if (!active) return;
        const input = evt.inputBuffer.getChannelData(0);
        const pcm = float32ToPcm16k(input, sampleRate);
        if (pcm.byteLength > 0 && pcm.byteLength % 2 === 0) {
          onPcmChunk(pcm);
        }
      };
      analyser.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    }

    active = true;
    return { analyser, sampleRate };
  }

  function stop() {
    active = false;
    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      } catch {
        // ignore
      }
      workletNode = null;
    }
    if (scriptNode) {
      try {
        scriptNode.onaudioprocess = null;
        scriptNode.disconnect();
      } catch {
        // ignore
      }
      scriptNode = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // ignore
      }
      analyser = null;
    }
    if (silentGain) {
      try {
        silentGain.disconnect();
      } catch {
        // ignore
      }
      silentGain = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // ignore
      }
      sourceNode = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      stream = null;
    }
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      ctx.close().catch(() => {});
    }
  }

  return {
    start,
    stop,
    getAnalyser: () => analyser,
    isActive: () => active,
  };
}
