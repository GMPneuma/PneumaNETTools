import { openArchitectureEditor } from "./architecture-editor.js";

declare module "fvtt-types/configuration" {
  namespace Hooks {
    interface HookConfig {
      renderCPRItemSheet: (sheet: {item: Item; isEditable: boolean}, root: HTMLElement) => void;
    }
  }
}

export function registerArchitectureSheet() {
  Hooks.on("renderCPRItemSheet", (sheet, root) => {
    const item = sheet.item;
    if (String(item.type) !== "netarch" || !item.isOwner || !sheet.isEditable || root.querySelector("[data-nettools-edit-architecture]")) return;
    const host = root.querySelector(".item-top-pane") ?? root.querySelector(".item-netarch-section");
    if (!host) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.nettoolsEditArchitecture = "";
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-diagram-project";
    icon.setAttribute("aria-hidden", "true");
    button.append(icon, " Edit NET Architecture");
    button.addEventListener("click", event => {
      event.stopPropagation();
      void openArchitectureEditor(item).catch(error => ui.notifications?.error(String(error.message ?? error)));
    });
    host.append(button);
  });
}
