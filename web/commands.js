import { $, esc } from "./ui.js";
import { translate } from "./language.js";

export function attachCommands(commands) {
  const dialog = $("#commands");
  const field = dialog.querySelector("input");
  const list = dialog.querySelector("#command-results");
  const hint = $("#shortcuts");
  let available = [];
  let recent = JSON.parse(sessionStorage.getItem("nida.commands") || "[]");
  function matches(text, query) {
    let index = 0;
    for (const ch of text.toLowerCase()) if (ch === query[index]) index++;
    return index === query.length;
  }
  function draw() {
    const query = field.value.toLowerCase().trim();
    available = commands().filter((c) =>
      matches(c.name + " " + translate(c.name), query),
    );
    if (!query)
      available.sort(
        (a, b) =>
          (recent.includes(a.name) ? recent.indexOf(a.name) : 1e3) -
          (recent.includes(b.name) ? recent.indexOf(b.name) : 1e3),
      );
    list.innerHTML = available.length
      ? available
          .slice(0, 14)
          .map(
            (c, i) =>
              '<button type="button" class="command-option" data-command="' +
              i +
              '"><span>' +
              esc(translate(c.name)) +
              "</span>" +
              (c.key ? "<kbd>" + esc(c.key) + "</kbd>" : "") +
              "</button>",
          )
          .join("")
      : '<p class="empty">No shortcut matches.</p>';
  }
  function open() {
    if (hint.open) hint.close();
    if (dialog.open) {
      dialog.close();
      return;
    }
    field.value = "";
    draw();
    dialog.showModal();
    field.focus();
  }
  function run(index) {
    const item = available[index];
    if (!item) return;
    recent = [item.name, ...recent.filter((name) => name !== item.name)].slice(
      0,
      8,
    );
    sessionStorage.setItem("nida.commands", JSON.stringify(recent));
    dialog.close();
    item.run();
  }
  field.oninput = draw;
  $("#command-open").onclick = open;
  $("#shortcuts-open").onclick = () => hint.showModal();
  list.onclick = (e) => {
    const option = e.target.closest("[data-command]");
    if (option) run(Number(option.dataset.command));
  };
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target === field) {
      event.preventDefault();
      run(0);
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const rows = [...list.querySelectorAll("[data-command]")];
    const pos = rows.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? pos + 1 : pos - 1;
    (rows[next] || field).focus();
    event.preventDefault();
  });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      open();
      return;
    }
    if (
      dialog.open ||
      hint.open ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target.closest(
        "input, textarea, select, [contenteditable], .leaflet-container",
      )
    )
      return;
    if (event.key === "?") {
      event.preventDefault();
      hint.showModal();
      return;
    }
    if (
      event.key.toLowerCase() === "a" &&
      document.body.dataset.screen === "desk"
    ) {
      const button = $("[data-act=approve]:enabled");
      if (button) {
        event.preventDefault();
        button.focus();
      }
      return;
    }
    const rows = [...document.querySelectorAll("[data-case]")];
    const active = rows.indexOf(document.activeElement);
    if (
      !rows.length ||
      !["ArrowDown", "ArrowUp"].includes(event.key) ||
      (active === -1 && event.target.closest("button, summary, a"))
    )
      return;
    const selected = rows.findIndex((row) => row.hasAttribute("aria-current"));
    const i = Math.max(
      0,
      Math.min(
        rows.length - 1,
        (active < 0 ? selected : active) + (event.key === "ArrowDown" ? 1 : -1),
      ),
    );
    rows[i].focus();
    event.preventDefault();
  });
}
