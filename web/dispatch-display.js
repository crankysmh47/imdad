// Known Twin Cities landmarks. Coordinates are approximate scene suggestions.
const aliases = [
  [
    "Faizabad Bridge",
    [73.08694, 33.66444],
    ["فیض آباد", "فیضاباد", "فیضاباد پل", "faizabad", "faiz abad"],
  ],
  ["Blue Area", [73.0783, 33.7107], ["بلیو ایریا", "بلو ایریا", "blue area"]],
  ["Saddar", [73.05127, 33.59539], ["صدر", "saddar"]],
  ["Shamsabad", [73.078, 33.649], ["شمس آباد", "شمساباد", "shamsabad"]],
  [
    "Chaklala Cantonment",
    [73.09067, 33.60819],
    ["چکلالہ", "چکلا لہ", "chaklala cantonment"],
  ],
  ["Bahria Town", [73.12397, 33.55019], ["بحریہ ٹاؤن", "bahria town"]],
  ["Westridge", [73.02192, 33.61012], ["ویسٹریج", "ویسٹ رج", "westridge"]],
];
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
    .map(([name, point]) => ({ name, point }));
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
