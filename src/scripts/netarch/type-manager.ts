import {tokenArtwork} from "../token-artwork.js";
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
  protected override captureRows = true;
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
      const row = input.closest<HTMLElement>("[data-type-row]")!;
      const label = row.querySelector<HTMLInputElement>('[data-field="label"]')!.value + " icon";
      const media = tokenArtwork(input.value.trim() || iconPath("generic"),"ap-type-preview",label);
      media.addEventListener("error", () => media.replaceWith(tokenArtwork(iconPath("generic"),"ap-type-preview",label)), {once:true});
      row.querySelector(".ap-type-preview")!.replaceWith(media);
      input.title = input.value;
    };
    root.querySelectorAll<HTMLInputElement>('[data-field="img"]').forEach(input => {
      preview(input);
      input.addEventListener("input", () => preview(input));
    });
    root.querySelectorAll<HTMLInputElement>('[data-action="browse-type"]').forEach((button) => button.addEventListener("click", () => {
      const input = button.closest<HTMLElement>("[data-type-row]")!.querySelector<HTMLInputElement>('[data-field="img"]')!;
      const picker = new (foundry.applications.apps.FilePicker.implementation ?? foundry.applications.apps.FilePicker)({ type: "imagevideo", current: input.value, callback: (path) => { input.value = path; preview(input); } });
      void picker.render({force: true}).catch(error => ui.notifications?.error(String(error.message ?? error)));
    }));
  }
  protected override async saveForm() {
    if (!game.user!.isGM) throw new Error("Only a GM can manage access point types.");
    this.capture(this.element);
    const entries = validateTypes(this.types);
    await saveSetting("apTypes",{entries},this.revision);
    this.revision=JSON.stringify({entries});
    await ensureTemplates();
  }
}
