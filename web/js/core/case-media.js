import { api } from "./api.js";
import { t } from "./i18n.js";
import { el } from "./utils.js";

export function mediaControl(caseId, token, item, label) {
  const audio = item.kind === "voice";
  const element = el(audio ? "audio" : "img", audio
    ? { controls: true, className: "case-attachment hidden", "aria-label": label }
    : { alt: label, className: "case-attachment hidden" });
  const status = el("span", { role: "status", className: "field-hint" });
  const button = el("button", { type: "button", className: "btn btn-compact", onClick: async () => {
    button.disabled = true;
    status.textContent = "";
    try {
      if (!element.hasAttribute("src")) {
        const { data } = await api.caseMedia(caseId, token, item.kind, item.id);
        element.src = "data:" + data.mime + ";base64," + data.content;
        element.classList.remove("hidden");
      }
      if (audio) await element.play().catch(() => {});
      else button.classList.add("hidden");
    } catch (error) { status.textContent = error.detail || error.message; }
    finally { button.disabled = false; }
  } }, label);
  return el("div", { className: "field case-media-item" }, button, element, status);
}

export function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function scenePhotoInput(onChoose) {
  return el("label", { className: "field" }, el("span", { className: "field-label" }, t("scenePhotos")),
    el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", multiple: true,
      onChange: (event) => onChoose([...event.target.files]) }));
}
