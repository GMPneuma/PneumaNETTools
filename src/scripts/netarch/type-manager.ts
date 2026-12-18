import {saveSetting} from "../gm-edits.js";
import {SceneWindow} from "./scene-window.js";
import type {APType} from "./data.js";
import { MODULE_ID, iconPath } from "./constants.js";
import { accessPointTypes, validateTypes } from "./types.js";
import { ensureTemplates } from "./templates.js";

export class APTypeManager extends SceneWindow {
  private revision=JSON.stringify(game.settings!.get(MODULE_ID,"apTypes"));
  types: APType[];

  constructor() { super(); this.types = accessPointTypes({ includeDisabled: true }); }
  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {classes: ["pneuma-scanner", "pneuma-type-manager"], window: {title: "Manage Access Point Types", resizable: true}, position: {width: 760, height: "auto"}};
  static override PARTS = {body: {template: `modules/${MODULE_ID}/templates/type-manager.hbs`}};
  protected override closeAfterSave = true;
  override getData() {
    if (!game.user!.isGM) throw new Error("Only a GM can manage access point types.");
    return { types: this.types };
  }
  capture(root: HTMLElement) {
    this.types = [...root.querySelectorAll<HTMLInputElement>("[data-type-row]")].map((row) => ({
      id: row.dataset.typeRow!, label: row.querySelector<HTMLInputElement>('[data-field="label"]')!.value,
      img: row.querySelector<HTMLInputElement>('[data-field="img"]')!.value,
      enabled: row.querySelector<HTMLInputElement>('[data-field="enabled"]')!.checked,
    }));
  }
  protected override bindContent(root: HTMLElement) {
    root.querySelector<HTMLInputElement>('[data-action="add-type"]')!.addEventListener("click", () => {
      this.capture(root);
      this.types.push({ id: foundry.utils.randomID(), label: "", img: iconPath("generic"), enabled: true });
      this.render(false);
    });
    const preview = (input: HTMLInputElement) => {
      const image = input.closest<HTMLElement>("[data-type-row]")!.querySelector<HTMLImageElement>(".ap-type-preview")!;
      image.src = input.value.trim() || iconPath("generic");
      input.title = input.value;
    };
    root.querySelectorAll<HTMLInputElement>('[data-field="img"]').forEach(input => input.addEventListener("input", () => preview(input)));
    root.querySelectorAll<HTMLImageElement>(".ap-type-preview").forEach(image => image.addEventListener("error", () => {
      if(image.getAttribute("src") !== iconPath("generic"))image.src = iconPath("generic");
    }));
    root.querySelectorAll<HTMLInputElement>('[data-action="browse-type"]').forEach((button) => button.addEventListener("click", () => {
      const input = button.closest<HTMLElement>("[data-type-row]")!.querySelector<HTMLInputElement>('[data-field="img"]')!;
      const picker = new foundry.applications.apps.FilePicker({ type: "image", current: input.value, callback: (path) => { input.value = path; preview(input); } });
      void picker.render({force: true}).catch(error => ui.notifications?.error(String(error.message ?? error)));
    }));
  }
  protected override async saveForm() {
    if (!game.user!.isGM) throw new Error("Only a GM can manage access point types.");
    try {
      this.capture(this.element);
      const entries = validateTypes(this.types);
      await saveSetting("apTypes",{entries},this.revision);
      this.revision=JSON.stringify({entries});
      await ensureTemplates();
    } catch (error) { ui.notifications?.error((error instanceof Error ? error.message : String(error))); throw error; }
  }
}
