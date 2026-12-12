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
  protected override async _onRender(context: object, options: object) {
    await super._onRender(context, options);
    const part = this.element.querySelector<HTMLElement>('[data-application-part="body"]')!;
    const form = part.matches("form") ? part as HTMLFormElement : part.querySelector<HTMLFormElement>("form");
    this.bindContent(part, context);
    form?.addEventListener("submit", async event => {
      if (event.target !== form) return;
      event.preventDefault();
      const data = new ((foundry.applications as unknown as {ux:{FormDataExtended: typeof FormDataExtended}}).ux.FormDataExtended)(form);
      try {
        await this.saveForm(event, data.object as Record<string, unknown>);
        if (this.closeAfterSave) await this.close();
      } catch (error) { ui.notifications?.error(String(error)); }
    });
  }
}
