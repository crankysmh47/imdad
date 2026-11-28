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
  const count = el("span", { className: "field-hint", role: "status" });
  const previews = el("span", { className: "scene-photo-previews", "aria-hidden": "true" });
  const previewUrls = new Set();
  return el("label", { className: "scene-photo-picker" },
    el("span", { className: "btn btn-compact", "aria-hidden": "true" }, t("scenePhotos")),
    el("input", { type: "file", className: "sr-only", "aria-label": t("scenePhotos"),
      accept: "image/jpeg,image/png,image/webp", multiple: true, onChange: (event) => {
        const files = [...event.target.files];
        count.textContent = files.length ? t("photoSelectionCount") + " " + Math.min(files.length, 4) : "";
        previewUrls.forEach((url) => URL.revokeObjectURL(url));
        previewUrls.clear();
        previews.replaceChildren();
        for (const file of files.slice(0, 4)) {
          if (file.size > 4 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) continue;
          const src = URL.createObjectURL(file);
          previewUrls.add(src);
          const img = el("img", { alt: "", decoding: "async" });
          const release = () => {
            previewUrls.delete(src);
            URL.revokeObjectURL(src);
          };
          img.onload = release;
          img.onerror = () => { release(); img.remove(); };
          img.src = src;
          previews.appendChild(img);
        }
        onChoose(files);
      } }),
    count, previews);
}
