const paths = {
  Microphone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11v1a6 6 0 0 0 12 0v-1m-6 7v3m-3 0h6"/>',
  Phone: '<path d="M8 3H4c-1 0-1 2-1 3 0 8 7 15 15 15 1 0 3 0 3-1v-4l-5-2-2 2a13 13 0 0 1-6-6l2-2z"/>',
  Location: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
  Receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 4h8m-8 4h4"/>',
  Crash:
    '<path d="M3 15h8v4H3zM13 15h8v4h-8zM4 15l2-6h3l2 6m3 0 2-6h3l2 6M12 3v6m-4-4 2 3m6-3-2 3"/>',
  Medical: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  Fire: '<path d="M12 2c2 4 1 7 4 8l2-3c3 3 4 6 2 10-2 4-7 6-11 4-5-2-6-7-3-11l2 2c3-3 4-6 4-10Z"/><path d="M12 14c-3 2-3 5 0 7 3-2 3-5 0-7Z"/>',
  Rescue: '<path d="M4 19 12 5l8 14H4Zm8-8v4m0 2v1"/>',
  Other: '<path d="M4 4h16v16H4zM12 8v5m0 3v1"/>',
  Ambulance:
    '<path d="M3 6h12v11H3zM15 10h4l2 3v4h-6M9 8v6m-3-3h6"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
};
export function incidentGlyph(name) {
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' +
    (paths[name] ?? paths.Other) +
    "</svg>"
  );
}
