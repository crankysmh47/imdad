const landmarkFile = new URL("./maps/location-landmarks.json", import.meta.url);
const aliases = typeof document === "undefined"
  ? JSON.parse(await (await import("node:fs/promises")).readFile(landmarkFile, "utf8"))
  : await fetch(landmarkFile, { signal: AbortSignal.timeout(2500) })
      .then((response) => response.json())
      .catch(() => []);

const normalize = (value) =>
  " " +
  value
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[ؐ-ًؚ-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";
export function findLandmarks(text) {
  const heard = normalize(text);
  return aliases
    .filter(([, , names]) =>
      names.some((name) => heard.includes(normalize(name))),
    )
    .map(([name, point, terms]) => ({ name, point, terms }));
}

export function voiceMeter(el) {
  const bars = Array.from({ length: 41 }, () => document.createElement("i"));
  el.append(...bars);
  let last = 0,
    clear,
    started,
    lastRole,
    interval;
  const tag = el.parentElement.querySelector("[data-voice-activity]");
  function count() {
    const seconds = Math.floor((performance.now() - started) / 1000);
    tag.textContent =
      lastRole +
      " · " +
      Math.floor(seconds / 60) +
      ":" +
      String(seconds % 60).padStart(2, "0");
  }
  function reset() {
    clearTimeout(clear);
    clearInterval(interval);
    started = null;
    el.dataset.active = "";
    tag.textContent = "";
    bars.forEach((bar) => bar.style.removeProperty("--signal"));
  }
  return {
    draw(buffer, direction) {
      const now = performance.now();
      if (now - last < 43) return;
      last = now;
      if (started == null) {
        started = now;
        interval = setInterval(count, 1000);
      }
      lastRole = direction === "remote" ? "Caller speaking" : "Desk speaking";
      count();
      const view = new Int16Array(buffer);
      const width = Math.max(1, Math.floor(view.length / bars.length));
      bars.forEach((bar, index) => {
        let peak = 0;
        for (
          let i = index * width;
          i < Math.min(view.length, (index + 1) * width);
          i++
        )
          peak = Math.max(peak, Math.abs(view[i]));
        bar.style.setProperty(
          "--signal",
          String(0.087 + 0.91 * Math.sqrt(peak / 32768)),
        );
      });
      el.dataset.active = direction;
      clearTimeout(clear);
      clear = setTimeout(() => {
        clearInterval(interval);
        interval = setInterval(count, 1000);
        lastRole = "Listening";
        count();
        el.dataset.active = "";
        bars.forEach((bar) => bar.style.removeProperty("--signal"));
      }, 420);
    },
    reset,
  };
}
