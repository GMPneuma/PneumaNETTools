const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

/** Shared submit handling for windows whose template contains its own form. */
export class SceneWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static override DEFAULT_OPTIONS: typeof ApplicationV2.DEFAULT_OPTIONS = {classes: ["pneuma-scene-window"]};
  getData(): object { return {}; }
  protected override async _prepareContext(options: Parameters<InstanceType<typeof ApplicationV2>["render"]>[1] & {isFirstRender: boolean}) {
    return {...await super._prepareContext(options), ...this.getData()};
  }
  protected bindContent(_root: HTMLElement, _context: object): void {}
  protected async saveForm(_event: Event, _data: Record<string, unknown>): Promise<void> {}
  protected closeAfterSave = false;
  protected captureRows = false;
  private saving = false;
  protected override async _onRender(context: object, options: object) {
    await super._onRender(context, options);
    const part = this.element.querySelector<HTMLElement>('[data-application-part="body"]')!;
    const form = part.matches("form") ? part as HTMLFormElement : part.querySelector<HTMLFormElement>("form");
    this.bindContent(part, context);
    if (!form) return;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const submit = async (event: Event) => {
      if (event.type === "submit" && event.target !== form) return;
      event.preventDefault();
      if (this.saving || (this.captureRows && !form.reportValidity())) return;
      this.saving = true;
      if (button && this.captureRows) button.disabled = true;
      try {
        // The type manager reads its editable rows directly, including unnamed fields.
        const data = this.captureRows ? {} :
          new ((foundry.applications as unknown as {ux:{FormDataExtended: typeof FormDataExtended}}).ux.FormDataExtended)(form).object;
        await this.saveForm(event, data as Record<string, unknown>);
        if (this.closeAfterSave) await this.close();
      } catch (error) {
        ui.notifications?.error(error instanceof Error ? error.message : String(error));
      } finally {
        this.saving = false;
        if (button && this.captureRows) button.disabled = false;
      }
    };
    if (this.captureRows) button?.addEventListener("click", submit);
    form.addEventListener("submit", submit);
  }
}
