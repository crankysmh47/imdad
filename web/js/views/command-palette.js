/**
 * Command Palette (Cmd/Ctrl+K) and Keyboard Shortcuts modal (?) for Nida-Grid.
 * Accessible dialog semantics, Escape close, focus restoration.
 */

import { el, clearNode } from "../core/utils.js";
import { t } from "../core/i18n.js";
import { icon } from "../core/icons.js";

export function openCommandPalette({ commands = [] } = {}) {
  const prevFocus = document.activeElement;
  let query = "";

  const searchInput = el("input", {
    type: "search",
    className: "input",
    placeholder: "Type a command...",
    "aria-label": "Filter commands",
    onInput: (evt) => {
      query = evt.target.value.trim().toLowerCase();
      renderList();
    },
  });

  const listWrap = el("div", { style: "display:flex;flex-direction:column;gap:6px;margin-top:12px;" });

  function close() {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
  }

  function renderList() {
    clearNode(listWrap);
    const filtered = commands.filter((c) => !query || c.label.toLowerCase().includes(query) || (c.hint || "").toLowerCase().includes(query));
    if (!filtered.length) {
      listWrap.appendChild(el("div", { style: "padding:12px;font-size:13px;color:var(--ink-2);" }, "No matching commands."));
      return;
    }
    for (const cmd of filtered) {
      listWrap.appendChild(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-ghost",
            style: "width:100%;justify-content:space-between;",
            onClick: () => {
              close();
              cmd.run();
            },
          },
          el("span", {}, cmd.label),
          cmd.shortcut ? el("span", { className: "chip chip-neutral mono" }, cmd.shortcut) : null
        )
      );
    }
  }

  const onKey = (evt) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      close();
    }
  };

  const backdrop = el(
    "div",
    {
      className: "modal-backdrop",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t("commandPaletteBtn"),
      onClick: (evt) => {
        if (evt.target === backdrop) close();
      },
    },
    el(
      "div",
      { className: "modal-panel" },
      el(
        "div",
        { className: "modal-header" },
        el("strong", { className: "display-title", style: "font-size:1.1rem;" }, t("commandPaletteBtn")),
        el("button", { type: "button", className: "btn btn-compact btn-ghost", "aria-label": "Close", onClick: close }, icon("close", { size: 15 }))
      ),
      el("div", { className: "modal-body" }, searchInput, listWrap)
    )
  );

  renderList();
  document.body.appendChild(backdrop);
  window.addEventListener("keydown", onKey);
  searchInput.focus();
  return close;
}

export function openShortcutsSheet() {
  const prevFocus = document.activeElement;

  function close() {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
  }

  const onKey = (evt) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      close();
    }
  };

  const rows = [
    ["A", t("scDispatch")],
    ["Up / Down", t("scQueueNav")],
    ["Ctrl/Cmd + K", t("scPalette")],
    ["?", t("scShortcuts")],
    ["Space", t("scPtt")],
    ["Esc", t("scEscape")],
  ];

  const backdrop = el(
    "div",
    {
      className: "modal-backdrop",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t("shortcutsTitle"),
      onClick: (evt) => {
        if (evt.target === backdrop) close();
      },
    },
    el(
      "div",
      { className: "modal-panel" },
      el(
        "div",
        { className: "modal-header" },
        el("strong", { className: "display-title", style: "font-size:1.1rem;" }, t("shortcutsTitle")),
        el("button", { type: "button", className: "btn btn-compact btn-ghost", "aria-label": "Close", onClick: close }, icon("close", { size: 15 }))
      ),
      el(
        "div",
        { className: "modal-body", style: "display:flex;flex-direction:column;gap:8px;" },
        ...rows.map(([keys, desc]) =>
          el(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:12px;padding:6px 0;border-bottom:1px solid var(--line-subtle);" },
            el("span", { style: "font-size:13px;" }, desc),
            el("span", { className: "chip chip-neutral mono" }, keys)
          )
        )
      )
    )
  );

  document.body.appendChild(backdrop);
  window.addEventListener("keydown", onKey);
  return close;
}
