export function mountResizers(grid) {
  const controls = new AbortController();
  const options = { signal: controls.signal };
  for (const handle of grid.querySelectorAll("[data-resize]")) {
    const pane = handle.dataset.resize;
    const prop = "--" + pane + "-width";
    const key = "nida.pane." + pane;
    const [min, max, fallback] =
      pane === "queue" ? [176, 320, 218] : [320, 520, 370];
    let size = Number(localStorage.getItem(key)) || fallback;
    const set = (width) => {
      size = Math.round(Math.max(min, Math.min(max, width)));
      grid.style.setProperty(prop, size + "px");
      handle.setAttribute("aria-valuemin", min);
      handle.setAttribute("aria-valuemax", max);
      handle.setAttribute("aria-valuenow", size);
    };
    set(size);
    let drag;
    const factor = () =>
      (pane === "queue" ? 1 : -1) * (document.dir === "rtl" ? -1 : 1);
    handle.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        drag = { x: e.clientX, size };
      },
      options,
    );
    handle.addEventListener(
      "pointermove",
      (e) => {
        if (drag) set(drag.size + (e.clientX - drag.x) * factor());
      },
      options,
    );
    handle.addEventListener(
      "lostpointercapture",
      () => {
        if (!drag) return;
        drag = null;
        localStorage.setItem(key, size);
      },
      options,
    );
    handle.addEventListener(
      "keydown",
      (e) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        set(
          e.key === "Home"
            ? min
            : e.key === "End"
              ? max
              : size + (e.key === "ArrowRight" ? 8 : -8) * factor(),
        );
        localStorage.setItem(key, size);
      },
      options,
    );
  }
  return () => controls.abort();
}
