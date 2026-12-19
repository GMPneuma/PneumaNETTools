import {changesSeatFields,commandOnly} from "./changed-fields.js";
import { NETWORK_COLOR_PATH } from "../network.js";
import {SceneWindow} from "./scene-window.js";
import {addSceneButton, type SceneTools} from "./scene-controls.js";
import type {APChanges, APDetails, ScannerOptions} from "./data.js";
import { accessPointTypes, typeInfo } from "./types.js";
import { MODULE_ID } from "./constants.js";
import { apData, isAP, sceneDistance, validateRadius, withinRadius } from "./model.js";
import { architectures, colorFor, saveUnassignedColor, hideAPs, pulseAPs, requireGM, applyAPControls, serverNow, saveAP } from "./actions.js";
import { setting, pulseLabel, pulseCount } from "./settings.js";

import { visibleControls, controlState, bulkControls, controlChange } from "./controls.js";

import { isNetrunner, isPlayerOwned } from "./runners.js";

const panels = new Map<string, ScannerPanel>();
const report = (error: unknown) => { console.error(`${MODULE_ID} |`, error); ui.notifications?.error((error instanceof Error ? error.message : String(error))); };

const refreshQueue = new Set<ScannerPanel>();
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function queuePanel(panel: ScannerPanel | undefined) {
  if (!panel?.rendered) return;
  refreshQueue.add(panel);
  if (refreshTimer) return;
  refreshTimer=setTimeout(()=>{
    refreshTimer=undefined;
    for (const pending of refreshQueue) if (panels.get(pending.scene.id!)===pending && pending.rendered && !pending.busy) pending.render(false);
    refreshQueue.clear();
  },50);
}
export function refreshPanels() { for (const panel of panels.values()) queuePanel(panel); }
const changed = (data: object, keys: string[]) => keys.some(key=>foundry.utils.hasProperty(data,key) || Object.keys(data).some(path=>path===key || path.startsWith(key+".")));

export class APEditor extends SceneWindow {
  constructor(readonly object: TokenDocument) { super(); }
  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {classes: ["pneuma-scanner", "pneuma-ap-editor"], window: {title: "Access Point"}, position: {width: 440, height: "auto"}};
  static override PARTS = {body: {template: `modules/${MODULE_ID}/templates/ap-editor.hbs`}};
  protected override closeAfterSave = true;
  private unassignedColor?: string;
  private stopColorRefresh?: () => void;

  override getData() {
    const data = apData(this.object);
    const items = architectures();
    const nets = items.map((item) => ({ uuid: item.uuid, label: item.parent ? `${item.name} (${item.parent.name})` : item.name, selected: item.uuid === data.netarch }));
    if (data.netarch && !nets.some((entry) => entry.uuid === data.netarch)) nets.unshift({ uuid: data.netarch, label: "Missing NET Architecture — clear or replace", selected: true });
    return {
      appId: this.id,
      name: this.object.name,
      types: [...accessPointTypes(), ...(!accessPointTypes().some((entry) => entry.id === data.type) ? [{ ...(typeInfo(data.type) ?? { id: data.type, label: data.type }), label: (typeInfo(data.type)?.label ?? data.type) + " (disabled)" }] : [])].map((entry) => ({ ...entry, selected: entry.id === data.type })),
      nets, noNet: !data.netarch, color: colorFor(data.netarch, this.object.parent), hasNet: Boolean(data.netarch),
    };
  }

  protected override bindContent(root: HTMLElement) {
    root.querySelector<HTMLButtonElement>('[data-action="token-properties"]')!.addEventListener("click", async () => {
      try {
        requireGM();
        const sheet = this.object.sheet;
        if (!sheet) throw new Error("Token properties are unavailable.");
        await sheet.render(true);
      } catch (error) { report(error); }
    });
    const select=root.querySelector<HTMLSelectElement>('[name="netarch"]')!;
    const color=root.querySelector<HTMLInputElement>('[name="color"]')!;
    const edit=root.querySelector<HTMLButtonElement>('[data-action="open-netarch"]')!;
    const create=root.querySelector<HTMLButtonElement>('[data-action="create-netarch"]')!;
    const notes=root.querySelector<HTMLElement>(".ap-color-notes")!;
    const syncColor=()=>{
      const uuid=select.value;
      color.value=(uuid ? undefined : this.unassignedColor) ?? colorFor(uuid,this.object.parent);
      color.disabled=!!uuid;
      create.hidden=!!uuid;
      edit.hidden=!uuid;
      edit.disabled=!uuid || (typeof fromUuidSync==="function" && !fromUuidSync(uuid));
      notes.textContent=uuid ? "Inherited from the selected NET Architecture." : "Shared by unassigned Access Points in this scene.";
    };
    color.addEventListener("input",()=>{if (!select.value) this.unassignedColor=color.value;});
    select.addEventListener("change",syncColor);
    syncColor();
    this.stopColorRefresh?.();
    const onItem=Hooks.on("updateItem",(item,changes)=>{
      if (item.uuid===select.value && changesSeatFields(changes,[NETWORK_COLOR_PATH])) syncColor();
    });
    const onScene=Hooks.on("updateScene",(scene,changes)=>{
      if (!select.value && scene===this.object.parent && changesSeatFields(changes,[`flags.${MODULE_ID}.unassignedColor`])) syncColor();
    });
    this.stopColorRefresh=()=>{Hooks.off("updateItem",onItem);Hooks.off("updateScene",onScene);};
    create.addEventListener("click",async()=>{
      create.disabled=true;
      try {
        requireGM();
        const scene=this.object.parent;
        if (!scene) throw Error("The Access Point scene is unavailable.");
        const {promptForNetArch}=await import("../interface.js");
        const uuid=await promptForNetArch(scene);
        if (!uuid) return;
        const item=await fromUuid(uuid as `Item.${string}`);
        if (!item || !("name" in item)) throw Error("The new NET Architecture is unavailable.");
        select.add(new Option(String(item.name),uuid));
        select.value=uuid;
        syncColor();
      } catch (error) { report(error); }
      finally { create.disabled=false; }
    });
    edit.addEventListener("click", async () => {
      const uuid=select.value;
      try {
        requireGM();
        const item = uuid ? await fromUuid(uuid as `Item.${string}`) : null;
        if (!item || !("type" in item) || String(item.type) !== "netarch") throw new Error("This NET Architecture is no longer available.");
        const {openArchitectureEditor}=await import("../architecture-editor.js");
        await openArchitectureEditor(item as Item);
      } catch (error) { report(error); }
    });
  }

  protected override async saveForm(_event: Event, data: Record<string, unknown>) {
    await saveAP(this.object, {...(data as unknown as APDetails),unassignedColor:this.unassignedColor});
  }

  protected override _onClose(options: object) {
    this.stopColorRefresh?.();
    this.stopColorRefresh=undefined;
    super._onClose(options);
  }
}

export class ScannerPanel extends SceneWindow {
  scene: Scene;
  runnerId: string;
  result: number | null;
  messageId: string | null;
  playerOwnedOnly: boolean;
  radius: number;
  selected: Set<string>;
  bulkChanges: APChanges;
  busy: boolean;
  pulseTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({ scene, runnerId = "", result = null, selected = [], messageId = null }: ScannerOptions & {scene: Scene}, options: {id?: string} = {}) {
    super({...options, id: `${MODULE_ID}-${scene.id}`});
    this.scene = scene;
    this.runnerId = runnerId;
    this.result = result;
    this.messageId = messageId;
    this.playerOwnedOnly = true;
    const configuredRadius = Number(setting("scannerRadius"));
    this.radius = Number.isFinite(configuredRadius) && configuredRadius >= 0 ? configuredRadius : 0;
    this.selected = new Set<string>(selected);
    this.bulkChanges = {};
    this.busy = false;
  }

  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {classes: ["pneuma-scanner", "pneuma-scanner-panel"], window: {title: "Scanner — Access Points", resizable: true}, position: {width: 900, height: "auto"}};
  static override PARTS = {body: {template: `modules/${MODULE_ID}/templates/scanner.hbs`, scrollable: [".ap-list"]}};

  get runners() { return this.scene.tokens.filter((doc) => isNetrunner(doc) && (!this.playerOwnedOnly || isPlayerOwned(doc))); }
  get runner() { const doc=this.scene.tokens.get(this.runnerId); return doc && isNetrunner(doc) && (!this.playerOwnedOnly || isPlayerOwned(doc)) ? doc : null; }
  get documents() { return this.scene.tokens.filter(isAP); }

  private snapshotControls(documents: TokenDocument[], runnerUuid: string | null) {
    const now = serverNow();
    const states = new Map<string, Record<string, boolean>>();
    let nextPulseEnd = Infinity;
    for (const doc of documents) {
      const data = apData(doc);
      const state = controlState(data, now, runnerUuid);
      states.set(doc.id!, state);
      if (state.five && data.pulse) {
        const {started, duration, count} = data.pulse;
        nextPulseEnd = Math.min(nextPulseEnd, started + duration * count);
      }
    }
    return {states, nextPulseEnd};
  }

  override getData() {
    if (setting("showRevealAll") === false && this.bulkChanges.reveal === "all") delete this.bulkChanges.reveal;
    const tokenNames = new Map<string,string>();
    const netNames = new Map<string,string>();
    const documents = this.documents;
    for (const doc of documents) {
      const data=apData(doc);
      for (const uuid of data.discovery?.runners ?? []) {
        const [,sceneId,,tokenId]=uuid.split(".");
        const token=game.scenes!.get(sceneId ?? "")?.tokens.get(tokenId ?? "");
        if (token) tokenNames.set(uuid,token.name);
      }
      if (data.netarch && !netNames.has(data.netarch)) {
        try {
          const item=fromUuidSync(data.netarch as Parameters<typeof fromUuidSync>[0]);
          if (item?.documentName==="Item") netNames.set(data.netarch,String(item.name ?? ""));
        } catch { /* Missing or invalid imported reference uses the row fallback. */ }
      }
    }
    const labels=new Map(accessPointTypes({includeDisabled:true}).map(type=>[type.id,type.label]));
    const runner = this.runner;
    const distances=new Map(documents.map(doc=>[doc.id!,sceneDistance(runner,doc,this.scene.grid)]));
    this.pruneSelection(distances);
    if (!runner) this.runnerId = "";
    const {states, nextPulseEnd} = this.snapshotControls(documents, runner?.uuid ?? null);
    const options = visibleControls();
    const selectedStates: Record<string, boolean>[] = [];
    const rows = documents.map((doc) => {
      const data = apData(doc);
      const distance = distances.get(doc.id!) ?? null;
      const visible = withinRadius(distance, this.radius);
      const state = states.get(doc.id!)!;
      if (visible && this.selected.has(doc.id!)) selectedStates.push(state);
      const discovery = data.discovery;
      const users = (discovery?.users ?? []).map((id) => game.users!.get(id)?.name).filter(Boolean);
      const recipients = (discovery?.runners ?? []).map((uuid) => tokenNames.get(uuid) ?? "Removed Netrunner token");
      return {
        id: doc.id, name: doc.name, type: labels.get(data.type ?? '') ?? "Access Point",
        netarch: data.netarch ? netNames.get(data.netarch) ?? "Missing Architecture" : "Undefined Scene NetArch",
        color: colorFor(data.netarch, this.scene), distance, distanceText: distance === null ? "—" : distance.toFixed(1),
        visible, selected: this.selected.has(doc.id!),
        controls: options.map((option) => ({ ...option, checked: state[option.key], apId: doc.id, name: doc.name })),
        status: !discovery?.revealed ? "Hidden" : discovery.public ? "All players" : recipients.join(", ") || (users.length ? `Players: ${users.join(", ")}` : "GM only"),
        statusTitle: discovery?.revealed && !discovery.public && users.length ? `Player access: ${users.join(", ")}` : "",
      };
    }).sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || a.name.localeCompare(b.name));
    return {
      showRevealAll: setting("showRevealAll") !== false, unassignedColor: colorFor("", this.scene), hasRollCard: Boolean(this.messageId), pulseLabel: pulseLabel(), pulseCount: pulseCount(), pulseUnit: pulseCount() === 1 ? "time" : "times", sceneName: this.scene.name, result: this.result, hasResult: this.result !== null,
      radius: this.radius, units: this.scene.grid.units || "units", rows,
      playerOwnedOnly: this.playerOwnedOnly, runnerMissing: !runner, runnerName: runner?.name ?? "None", hasRows: rows.length > 0,
      runners: this.runners
        .map((doc) => ({ id: doc.id, name: doc.name, selected: doc.id === this.runnerId })),
      bulkControls: bulkControls(selectedStates, this.bulkChanges, options),
      canApply: !this.busy && selectedStates.length > 0 && Object.keys(this.bulkChanges).length > 0,
      selectedCount: selectedStates.length, nextPulseEnd,
      visibleCount: rows.filter((row) => row.visible).length, totalCount: rows.length,
      busy: this.busy,
    };
  }

  protected override bindContent(root: HTMLElement, context: ReturnType<ScannerPanel["getData"]>) {
    root.querySelector<HTMLInputElement>('[name="unassignedColor"]')!.addEventListener("change", (event) => {
      saveUnassignedColor(this.scene, (event.target as HTMLInputElement).value).catch((error) => { report(error); this.render(false); });
    });
    root.querySelector<HTMLInputElement>('[name="playerOwnedOnly"]')!.addEventListener("change", (event) => {
      this.playerOwnedOnly = (event.target as HTMLInputElement).checked;
      if (!this.runner) this.runnerId = "";
      this.bulkChanges = {};
      this.render(false);
    });
    root.querySelector<HTMLInputElement>('[name="runner"]')!.addEventListener("change", (event) => {
      this.runnerId = (event.target as HTMLInputElement).value;
      this.bulkChanges = {};
      this.render(false);
    });
    root.querySelector<HTMLInputElement>('[name="radius"]')!.addEventListener("change", (event) => {
      try { this.radius = validateRadius((event.target as HTMLInputElement).value.trim() || "0"); this.bulkChanges = {}; }
      catch (error) { report(error); }
      this.render(false);
    });
    root.querySelectorAll<HTMLInputElement>("[data-ap-select]").forEach((checkbox) => checkbox.addEventListener("change", () => {
      if (checkbox.checked) this.selected.add(checkbox.dataset.apSelect!);
      else this.selected.delete(checkbox.dataset.apSelect!);
      this.bulkChanges = {};
      this.syncControls(root);
    }));
    root.querySelectorAll<HTMLInputElement>("[data-control]").forEach((checkbox) => checkbox.addEventListener("change", () => {
      this.readRunnerSelection(root);
      const changes = controlChange(checkbox.dataset.group, checkbox.dataset.control, checkbox.checked);
      if (checkbox.dataset.apId) this.applyControls([this.scene.tokens.get(checkbox.dataset.apId)!], changes).catch(report);
      else { Object.assign(this.bulkChanges, changes); this.syncControls(root); }
    }));
    const list = root.querySelector<HTMLInputElement>(".ap-list")!;
    const header = root.querySelector<HTMLInputElement>(".ap-list-header")!;
    const bulk = root.querySelector<HTMLInputElement>(".ap-bulk-bar")!;
    const syncHeader = () => { header.scrollLeft = list.scrollLeft; bulk.scrollLeft = list.scrollLeft; };
    list.addEventListener("scroll", syncHeader, { passive: true });
    syncHeader();
    this.renderRollCard(root);
    for (const control of root.querySelectorAll<HTMLInputElement>("[data-mixed]")) control.indeterminate = true;
    this.schedulePulseRefresh(root, context.nextPulseEnd);
    root.querySelectorAll<HTMLInputElement>("button[data-action]").forEach((button) => button.addEventListener("click", (event) => {
      event.preventDefault();
      this.readRunnerSelection(root);
      this.handleAction(button.dataset.action, button.dataset.apId).catch(report);
    }));
  }

  preview?:{message:ChatMessage;user:User|null|undefined;card:ReturnType<ChatMessage["renderHTML"]>};
  async renderRollCard(root: HTMLElement) {
    const host = root.querySelector<HTMLInputElement>(".ap-roll-card")!;
    if (!host) return;
    const messageId = this.messageId;
    const message = game.messages?.get(messageId ?? "");
    const canPreview=(card:ChatMessage)=>card.visible && card.isContentVisible!==false;
    if (!message || !canPreview(message)) {
      this.preview=undefined;
      host.textContent = "The original Scanner chat card is no longer available.";
      return;
    }
    try {
      if (this.preview?.message!==message || this.preview.user!==game.user)
        this.preview={message,user:game.user,card:message.renderHTML()};
      const preview=this.preview;
      const card=await preview.card;
      if (preview!==this.preview || preview.user!==game.user || !canPreview(message)) return;
      if (!host.isConnected || this.messageId !== messageId || game.messages!.get(messageId ?? "") !== message) return;
      if (!card) throw new Error("The Scanner chat card could not be rendered.");
      card.querySelectorAll<HTMLInputElement>(".pneuma-open-scanner").forEach((button) => button.remove());
      host.replaceChildren(card);
    } catch (error) {
      this.preview=undefined;
      if (host.isConnected && this.messageId === messageId) host.textContent = "The Scanner chat card could not be displayed. See the original message in chat.";
      console.error(`${MODULE_ID} | Scanner roll preview`, error);
    }
  }

  syncControls(root: HTMLElement) {
    const {states, nextPulseEnd} = this.snapshotControls(this.documents, this.runner?.uuid ?? null);
    root.querySelectorAll<HTMLInputElement>("[data-control][data-ap-id]").forEach((checkbox) => {
      checkbox.checked = Boolean(states.get(checkbox.dataset.apId!)?.[checkbox.dataset.control!]);
      checkbox.disabled = this.busy;
    });
    const docs = this.selectedDocuments();
    for (const option of bulkControls(docs.map(doc => states.get(doc.id!)!), this.bulkChanges)) {
      const checkbox = root.querySelector<HTMLInputElement>(`[data-control="${option.key}"]:not([data-ap-id])`)!;
      if (!checkbox) continue;
      checkbox.checked = Boolean(option.checked); checkbox.indeterminate = option.mixed;
      checkbox.disabled = this.busy || !docs.length;
    }
    root.querySelector<HTMLInputElement>(".ap-selection-count")!.textContent = `${docs.length} selected`;
    root.querySelector<HTMLInputElement>('[data-action="apply"]')!.disabled = this.busy || !docs.length || !Object.keys(this.bulkChanges).length;
    this.schedulePulseRefresh(root, nextPulseEnd);
  }

  private schedulePulseRefresh(root: HTMLElement, nextPulseEnd: number) {
    clearTimeout(this.pulseTimer);
    if (Number.isFinite(nextPulseEnd)) this.pulseTimer = setTimeout(() => {
      if (this.rendered && root.isConnected) this.syncControls(root);
    }, Math.min(2147483647, Math.max(50, nextPulseEnd - serverNow() + 30)));
  }

  readRunnerSelection(root: HTMLElement) {
    const select = root.querySelector<HTMLInputElement>('[name="runner"]')!;
    if (select && this.runnerId !== select.value) {
      this.runnerId = select.value;
      this.bulkChanges = {};
    }
  }

  async applyControls(docs: TokenDocument[], changes: APChanges) {
    requireGM();
    if (this.busy) return;
    const runner = this.runner;
    this.busy = true;
    this.element?.querySelector<HTMLElement>('[data-application-part="body"]')?.querySelectorAll<HTMLInputElement>("button, input, select").forEach(control => {control.disabled = true;});
    try {
      await applyAPControls(docs, changes, { runner });
      this.bulkChanges = {};
    } finally { this.busy = false; if (this.rendered) this.render(false); }
  }

  selectedDocuments() {
    this.pruneSelection();
    return Array.from(this.selected, id => this.scene.tokens.get(id)!);
  }

  pruneSelection(distances?:Map<string,number|null>) {
    const runner = this.runner;
    for (const id of this.selected) {
      const doc = this.scene.tokens.get(id);
      if (!isAP(doc) || !withinRadius(distances ? distances.get(id) ?? null : sceneDistance(runner, doc, this.scene.grid), this.radius)) {
        this.selected.delete(id);
        this.bulkChanges = {};
      }
    }
  }

  async handleAction(action: string | undefined, id?: string) {
    requireGM();
    if (this.busy) return;
    const doc = id ? this.scene.tokens.get(id) : null;
    if (action === "hide-all") {
      if (!this.documents.length) return;
      return this.applyControls(this.documents, { reveal: "hidden", pulse: "off", showName: false });
    }
    if (action === "edit" && doc) return new APEditor(doc).render(true);
    if (action === "locate" && doc) {
      if (canvas!.scene?.id !== this.scene.id!) throw new Error("View this scene to locate its access points.");
      const token = canvas!.tokens!.get(doc.id!);
      if (token) {
        await canvas!.animatePan({ ...token.center });
        token.control({ releaseOthers: true });
      }
      return;
    }
    if (action === "select-visible") {
      for (const row of this.getData().rows) if (row.visible) this.selected.add(row.id!);
      this.bulkChanges = {}; this.render(false); return;
    }
    if (action === "clear") { this.selected.clear(); this.bulkChanges = {}; this.render(false); return; }
    if (action === "apply") {
      if (this.radius > 0 && !this.runner) throw new Error("Choose a Netrunner token to use a selection radius.");
      return this.applyControls(this.selectedDocuments(), this.bulkChanges);
    }
  }

  override async close(options?: {animate?: boolean}) {
    clearTimeout(this.pulseTimer);
    refreshQueue.delete(this);
    panels.delete(this.scene.id!);
    return super.close(options);
  }
}

export function openScanner({ scene = canvas!.scene, runnerId = "", result = null, selected = [], messageId = null }: ScannerOptions = {}) {
  requireGM();
  if (!scene) throw new Error("View a scene before opening Scanner controls.");
  let panel = panels.get(scene.id!);
  if (!panel) {
    if (!runnerId && canvas!.scene?.id === scene.id!) {
      const controlled = canvas!.tokens!.controlled.filter((token) => isNetrunner(token.document));
      if (controlled.length === 1) runnerId = controlled[0]!.id!;
    }
    panel = new ScannerPanel({ scene, runnerId, result, selected, messageId });
    panels.set(scene.id!, panel);
  } else {
    if (runnerId || result !== null) panel.runnerId = runnerId;
    if (result !== null) { panel.result = result; panel.messageId = messageId; panel.selected.clear(); }
    if (selected.length) panel.selected = new Set<string>(selected);
  }
  if (selected.length) panel.radius = 0;
  panel.bulkChanges = {};
  panel.render(true);
  // Initial rendering is asynchronous; Foundry raises the window when it is ready.
  if (panel.rendered && panel.element?.isConnected) panel.bringToFront();
  return panel;
}

const wrappedTokenClasses = new WeakSet<typeof Token>();

export function installAPDoubleClick(tokenClass: typeof Token = CONFIG.Token.objectClass) {
  if (wrappedTokenClasses.has(tokenClass)) return;
  if (typeof globalThis.libWrapper?.register !== "function") throw new Error("Enable libWrapper to use NetArch Scanner.");
  if (typeof (tokenClass.prototype as unknown as {_onClickLeft2?: unknown})._onClickLeft2 !== "function") throw new Error("Token double-click handler is unavailable.");
  libWrapper.register(MODULE_ID, "CONFIG.Token.objectClass.prototype._onClickLeft2", function(this: Token, wrapped: (...args: unknown[]) => unknown, ...args: unknown[]) {
    if (game.user!.isGM && isAP(this.document)) return new APEditor(this.document).render(true);
    return wrapped(...args);
  }, "MIXED");
  wrappedTokenClasses.add(tokenClass);
}

export function registerUI() {
  // Token interaction callbacks bind before ready on an initial scene load.
  Hooks.once("setup", () => installAPDoubleClick());
  Hooks.on("canvasInit", () => installAPDoubleClick());
  Hooks.on("renderTokenHUD", (hud: TokenHUD, root: HTMLElement) => {
    const doc = hud.object?.document;
    if (!game.user!.isGM || !doc || !isAP(doc)) return;
    root.querySelectorAll(".pneuma-ap-action").forEach(button => button.remove());
    root.classList.add("pneuma-ap-hud");
    root.querySelectorAll<HTMLInputElement>('button[data-action], .control-icon, .attribute, .palette, .status-effects').forEach((element) => { element.hidden = true; });
    const column = root.querySelector<HTMLElement>(":scope > .col.left");
    if (!column) return;
    const add = (label: string, icon: string, callback: () => unknown) => {
      const button = document.createElement("button");
      button.type = "button"; button.className = "control-icon pneuma-ap-action";
      button.dataset.tooltip = label; button.setAttribute("aria-label", label);
      const glyph = document.createElement("i"); glyph.className = `fas ${icon}`; button.append(glyph);
      button.addEventListener("click", (event) => {
        event.preventDefault(); event.stopPropagation();
        Promise.resolve().then(callback).catch(report);
      });
      column.append(button);
    };
    add("Edit access point", "fa-pen-to-square", () => new APEditor(doc).render(true));
    add("Reveal access point…", "fa-eye", () => openScanner({ scene: doc.parent, selected: [doc.id!] }));
    if (apData(doc).discovery?.revealed) {
      add("Hide access point from everyone", "fa-eye-slash", () => hideAPs([doc]));
      add("Pulse access point", "fa-tower-broadcast", () => {
        return pulseAPs([doc]);
      });
    }
  });
  Hooks.on("getSceneControlButtons", (controls: SceneTools) => {
    addSceneButton(controls, "tokens", MODULE_ID+"-access-points", "NET Tools - Access Points", "fas fa-tower-broadcast", () => {
      try { openScanner(); } catch (error) { report(error); }
    });
  });
  for (const hook of ["createToken", "updateToken", "deleteToken"] as const) {
    Hooks.on(hook, (doc: TokenDocument, changes: object) => {
      if (hook==="updateToken" && !changed(changes,["name","x","y","width","height","actorId","actorLink","delta",`flags.${MODULE_ID}`])) return;
      if (isAP(doc) || isNetrunner(doc) || hook === "deleteToken" || hook === "updateToken" && changed(changes,["actorId","actorLink","delta",`flags.${MODULE_ID}`])) queuePanel(panels.get(doc.parent?.id ?? ""));
    });
  }
  for (const hook of ["updateChatMessage", "deleteChatMessage"] as const) {
    Hooks.on(hook, (message: ChatMessage) => {
      for (const panel of panels.values()) {
        if (panel.messageId !== message.id) continue;
        panel.preview=undefined;
        if (panel.rendered && !panel.busy) panel.render(false);
      }
    });
  }
  Hooks.on("updateScene", (scene: Scene, changes: object) => { if (changed(changes,["name","grid",`flags.${MODULE_ID}`])) queuePanel(panels.get(scene.id!)); });
  Hooks.on("updateActor", (actor: Actor, changes: object) => {
    if (!changed(changes,["name","ownership","items","system.roleInfo"])) return;
    for (const panel of panels.values()) if (panel.scene.tokens.some(token=>token.actorId===actor.id)) queuePanel(panel);
  });
  Hooks.on("updateUser", (_user,changes) => { if (!commandOnly(changes)) refreshPanels(); });
  for (const hook of ["createItem", "updateItem", "deleteItem"] as const) {
    Hooks.on(hook, (item: Item) => {
      if (!["netarch", "role"].includes(item.type)) return;
      refreshPanels();
    });
  }
}
