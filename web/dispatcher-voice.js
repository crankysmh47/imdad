import { mountVoice } from "./voice.js";
import { findLandmarks } from "./dispatch-display.js";
import { translate } from "./language.js";

/** Dispatcher-only canvas and transcript presentation over the existing v1 voice transport. */
export function mountDispatcherVoice(
  el,
  { caseId, token, onTranscript, onRefresh, onLocation },
) {
  el.classList.add("dispatch-signal");
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", "Voice strip. Hold Space to talk.");
  el.innerHTML = `
    <div class="signal-transport"></div>
    <div class="signal-summary"><span class="signal-label" role="status" aria-live="polite">Hold to talk</span><time class="signal-time">0:00</time><small>Space to talk</small></div>
    <canvas class="signal-canvas" aria-hidden="true"></canvas>
    <div class="signal-transcript"><small class="signal-caption">Urdu transcript</small><p dir="auto" lang="ur" data-raw></p></div>
    <div class="signal-tools"><button type="button" data-stop>Stop</button><button type="button" data-clear>Clear</button></div>`;
  const transport = el.querySelector(".signal-transport");
  const label = el.querySelector(".signal-label");
  const timer = el.querySelector(".signal-time");
  const transcript = el.querySelector(".signal-transcript p");
  const caption = el.querySelector(".signal-caption");
  const canvas = el.querySelector("canvas");
  const context = canvas.getContext("2d");
  const handlers = new AbortController();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const listen = (target, name, fn) =>
    target.addEventListener(name, fn, { signal: handlers.signal });
  let disposed = false,
    visible = true,
    state = "idle",
    raf = 0,
    lastSignal = 0,
    started = 0;
  let lastRendered = "",
    finalText = "",
    provisional = false,
    currentDirection = "";
  let audio,
    analyser,
    gain,
    nextAudio = 0,
    audioEnabled = false;
  let cream = "#dbe2ce",
    amber = "#dcb75b";
  let finalAnimations = [],
    lastTick = -1;
  const sources = new Set();
  const levels = new Float32Array(512);
  const target = new Float32Array(512);
  const samples = new Uint8Array(256);
  let width = 0,
    height = 0,
    ratio = 1;

  function reducedMotion() {
    try {
      return (
        reduced.matches ||
        document.body.classList.contains("dispatcher-reduced") ||
        localStorage.getItem("nida.dispatch.reduced") === "true"
      );
    } catch {
      return reduced.matches;
    }
  }
  function setState(value) {
    if (state === value) return;
    state = value;
    el.dataset.voiceState = value;
    label.textContent = translate(
      {
        idle: "Hold to talk",
        listening: "Listening",
        processing: "Interpreting",
        speaking: "Reply",
        error: "Voice unavailable",
      }[value],
    );
    if (value === "listening" || value === "speaking") {
      if (!started) started = performance.now();
    } else if (value === "idle" || value === "error") started = 0;
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(draw);
  }

  function startAnalyser() {
    if (audio || disposed) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      audio = new Audio();
      analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      gain = audio.createGain();
      gain.gain.value = 0;
      analyser.connect(gain);
      gain.connect(audio.destination);
      audio
        .resume()
        .then(() => {
          audioEnabled = !disposed && audio.state === "running";
        })
        .catch(() => {});
    } catch {
      audioEnabled = false;
    }
  }
  function signal(buffer, direction) {
    if (disposed || !buffer.byteLength || buffer.byteLength % 2) return;
    const now = performance.now();
    lastSignal = now;
    currentDirection = direction;
    setState(direction === "remote" ? "listening" : "speaking");
    const input = new DataView(buffer);
    const count = input.byteLength / 2;
    const bars = Math.min(512, Math.max(1, Math.floor(width / 4)));
    const bucket = Math.max(1, Math.floor(count / bars));
    for (let bar = 0; bar < bars; bar++) {
      let peak = 0;
      for (
        let index = bar * bucket;
        index < Math.min(count, (bar + 1) * bucket);
        index++
      )
        peak = Math.max(
          peak,
          Math.abs(input.getInt16(index * 2, true)) / 32768,
        );
      target[bar] = Math.sqrt(peak);
    }
    if (!audioEnabled || !audio || audio.state !== "running" || !analyser)
      return;
    const clip = audio.createBuffer(1, count, 16000);
    const channel = clip.getChannelData(0);
    for (let index = 0; index < count; index++)
      channel[index] = input.getInt16(index * 2, true) / 32768;
    const node = audio.createBufferSource();
    node.buffer = clip;
    node.connect(analyser);
    const at = Math.max(audio.currentTime, nextAudio);
    node.start(at);
    nextAudio = at + clip.duration;
    sources.add(node);
    node.onended = () => {
      sources.delete(node);
      node.disconnect();
    };
  }

  function cancelReveal() {
    for (const animation of finalAnimations) animation.cancel();
    finalAnimations = [];
  }
  function renderText(text, draft) {
    if (text === lastRendered && draft === provisional) return;
    cancelReveal();
    lastRendered = text;
    provisional = draft;
    transcript.dataset.provisional = String(draft);
    caption.textContent = translate(
      draft ? "Provisional Urdu" : "Urdu transcript",
    );
    transcript.replaceChildren();
    const matches = findLandmarks(text);
    const terms = matches.flatMap((match) =>
      match.terms.map((term) => ({ term, match })),
    );
    const lower = text.toLowerCase();
    let offset = 0;
    while (offset < text.length) {
      let next;
      for (const item of terms) {
        const index = lower.indexOf(item.term.toLowerCase(), offset);
        if (index >= 0 && (!next || index < next.index ||
          (index === next.index && item.term.length > next.term.length)))
          next = { ...item, index };
      }
      if (!next) {
        appendWords(text.slice(offset), draft);
        break;
      }
      appendWords(text.slice(offset, next.index), draft);
      const anchor = document.createElement("button");
      anchor.type = "button";
      anchor.className = "signal-place";
      anchor.textContent = text.slice(
        next.index,
        next.index + next.term.length,
      );
      anchor.addEventListener("pointerenter", () => onLocation?.(next.match), {
        signal: handlers.signal,
      });
      anchor.addEventListener("focus", () => onLocation?.(next.match), {
        signal: handlers.signal,
      });
      anchor.addEventListener("click", () => onLocation?.(next.match), {
        signal: handlers.signal,
      });
      transcript.append(anchor);
      offset = next.index + next.term.length;
    }
    if (!text)
      transcript.textContent = translate("Awaiting caller audio or report.");
    if (draft && matches.length === 1) onLocation?.(matches[0]);
  }
  function appendWords(text, draft) {
    if (draft || reducedMotion() || !Element.prototype.animate) {
      transcript.append(document.createTextNode(text));
      return;
    }
    for (const word of text.split(/(\s+)/u)) {
      if (!word.trim()) {
        transcript.append(document.createTextNode(word));
        continue;
      }
      const span = document.createElement("span");
      span.className = "signal-word";
      span.textContent = word;
      transcript.append(span);
      const delay = Math.min(300, finalAnimations.length * 22);
      finalAnimations.push(
        span.animate(
          [
            { opacity: 0, transform: "translateY(2px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 120, delay, fill: "both" },
        ),
      );
    }
  }

  const disposeTransport = mountVoice(transport, {
    caseId,
    token,
    onSignal: signal,
    onDisconnect: () => {
      if (disposed) return;
      lastSignal = 0;
      started = 0;
      setState("idle");
    },
    onTranscript: (text) => {
      if (disposed) return;
      onTranscript?.(text);
      if (text) {
        renderText(text, true);
        setState("processing");
      } else {
        renderText(finalText, false);
        setState("idle");
      }
    },
    onRefresh: () => onRefresh?.(),
  });
  const talk = transport.querySelector("[data-talk]");
  const join = transport.querySelector("[data-join]");
  const voiceStatus = transport.querySelector(".voice-state");
  const observer = new MutationObserver(() => {
    const status = voiceStatus.textContent || "";
    if (
      /denied|unavailable|failed|could not|slow|permission|منع|دستیاب نہیں/iu.test(
        status,
      )
    ) {
      setState("error");
      return;
    }
    if (talk.getAttribute("aria-pressed") === "true") {
      setState("speaking");
      return;
    }
    if (state === "speaking") setState("idle");
    if (talk.disabled && state !== "error") setState("idle");
  });
  observer.observe(transport, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-pressed", "disabled"],
  });

  function stop() {
    talk.dispatchEvent(new Event("blur"));
    started = 0;
    setState("idle");
  }
  listen(join, "click", startAnalyser);
  listen(el.querySelector("[data-stop]"), "click", stop);
  listen(el.querySelector("[data-clear]"), "click", () => {
    finalText = "";
    renderText("", false);
    onTranscript?.("");
  });
  listen(el, "keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      stop();
      return;
    }
    if (event.target !== el || event.key !== " ") return;
    event.preventDefault();
    if (!event.repeat)
      talk.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: false }),
      );
  });
  listen(el, "keyup", (event) => {
    if (event.target === el && event.key === " ") {
      event.preventDefault();
      talk.dispatchEvent(
        new KeyboardEvent("keyup", { key: " ", bubbles: false }),
      );
    }
  });
  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    ratio = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const style = getComputedStyle(el);
    cream = style.getPropertyValue("--signal-cream").trim() || "#dbe2ce";
    amber = style.getPropertyValue("--signal-action").trim() || "#dcb75b";
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  const intersection = new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    if (!visible) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf && !document.hidden) raf = requestAnimationFrame(draw);
  });
  intersection.observe(el);
  listen(document, "visibilitychange", () => {
    if (document.hidden) {
      stop();
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (visible && !raf) raf = requestAnimationFrame(draw);
  });

  function draw(now) {
    raf = 0;
    if (disposed || !visible || document.hidden || !context) return;
    const elapsed = started
      ? Math.max(0, Math.floor((now - started) / 1000))
      : 0;
    if (elapsed !== lastTick) {
      timer.textContent =
        Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
      lastTick = elapsed;
    }
    if (
      lastSignal &&
      now - lastSignal > 380 &&
      ["listening", "speaking"].includes(state)
    ) {
      setState(currentDirection === "remote" ? "processing" : "idle");
    }
    if (state === "processing" && lastSignal && now - lastSignal > 5000)
      setState("idle");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = cream;
    context.globalAlpha = 0.22;
    context.lineWidth = 1 / ratio;
    context.beginPath();
    context.moveTo(0, height / 2);
    context.lineTo(width, height / 2);
    context.stroke();
    const bars = Math.min(512, Math.max(1, Math.floor(width / 4)));
    let analyserLevel = 0;
    if (analyser && audioEnabled) {
      analyser.getByteTimeDomainData(samples);
      for (let i = 0; i < samples.length; i++)
        analyserLevel = Math.max(
          analyserLevel,
          Math.abs(samples[i] - 128) / 128,
        );
    }
    const calm = reducedMotion();
    const scroll = state === "listening" && !calm ? Math.floor(now / 95) : 0;
    const sweep = state === "processing" && !calm ? (now % 1200) / 1200 : -1;
    for (let i = 0; i < bars; i++) {
      const source = (i + scroll) % bars;
      let goal =
        lastSignal && now - lastSignal < 380
          ? Math.max(target[source], analyserLevel * 0.4)
          : 0;
      if (state === "idle")
        goal = calm ? 0.045 : 0.045 + Math.sin(now / 850 + i * 0.08) * 0.015;
      levels[i] += (goal - levels[i]) * (goal > levels[i] ? 0.65 : 0.11);
      const amount = calm ? Math.round(levels[i] * 6) / 6 : levels[i];
      const amplitude = Math.max(
        1.5,
        Math.min(height / 2 - 2, 2 + amount * (height / 2 - 3)),
      );
      context.strokeStyle =
        state === "listening" || Math.abs(i / bars - sweep) < 0.07
          ? amber
          : cream;
      context.globalAlpha = 0.38 + Math.min(0.62, amount);
      const x = Math.round((i * 4 + 2) * ratio) / ratio;
      context.beginPath();
      context.moveTo(x, height / 2 - amplitude);
      context.lineTo(x, height / 2 + amplitude);
      context.stroke();
    }
    context.globalAlpha = 0.7;
    context.strokeStyle = cream;
    context.beginPath();
    context.moveTo(0, 1);
    context.lineTo(5, 1);
    context.moveTo(width - 5, 1);
    context.lineTo(width, 1);
    context.moveTo(0, height - 1);
    context.lineTo(5, height - 1);
    context.moveTo(width - 5, height - 1);
    context.lineTo(width, height - 1);
    context.stroke();
    if (!raf) raf = requestAnimationFrame(draw);
  }
  el.dataset.voiceState = state;
  resize();
  renderText("", false);
  raf = requestAnimationFrame(draw);
  return {
    update(turns = []) {
      if (disposed) return;
      const last = turns.filter((turn) => turn.role === "caller").at(-1);
      const text = last?.text || "";
      if (text === finalText) return;
      finalText = text;
      if (!provisional) renderText(finalText, false);
      if (text) setState("idle");
    },
    destroy() {
      disposed = true;
      handlers.abort();
      observer.disconnect();
      resizeObserver.disconnect();
      intersection.disconnect();
      cancelAnimationFrame(raf);
      cancelReveal();
      disposeTransport();
      for (const source of sources) {
        try {
          source.stop();
        } catch {}
        source.disconnect();
      }
      sources.clear();
      if (audio && audio.state !== "closed") audio.close().catch(() => {});
      analyser?.disconnect();
      gain?.disconnect();
      el.replaceChildren();
    },
  };
}
