import { confirmAction } from "./confirmation.js";
import { discoveryFor, saveDiscovery } from "./pathfinder.js";
import { isCrewJournal } from "./journal-pages.js";
import { linksFor, physicalScene } from "./access.js";
import { isIceEntry, CUSTOM_ART, catalogChoiceInput, objectCatalog, rootArtwork, type CatalogEntry, type CatalogField } from "./architecture-catalog.js";
import { archiveBackground, backgroundChoices, meatspaceBackground, meatspaceBackgroundSource, renderBackgroundPreview } from "./architecture-backgrounds.js";
import { architectureScenes, hasExistingBackground, rebuildAfterSave, rebuildNetSpaceScene } from "./architecture-scene.js";
import { openNetCatalog } from "./net-catalog.js";
import { artwork } from "./architecture-catalog-ui.js";
import {
  addFloor, canEditArchitecture, newFloorObject, normalizeRoot, readArchitecture, removeFloor, rootCandidates, saveArchitecture,
  demonCapacity, isDemonEntry, type ArchDraft, type ArchFloor, type FloorObject,
} from "./architecture-model.js";

const windows = new Map<string, ArchitectureEditor>();

function editorDraft(item: Item) {
  const draft = readArchitecture(item);
  if (!draft.background && !hasExistingBackground(item)) draft.background = archiveBackground;
  return draft;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(label: string, icon: string, action: () => void, iconOnly = false) {
  const control = node("button");
  control.type = "button";
  const glyph = node("i", "fas " + icon);
  glyph.setAttribute("aria-hidden", "true");
  control.append(glyph);
  if (iconOnly) {
    control.title = label;
    control.setAttribute("aria-label", label);
    control.classList.add("pnt-icon-button");
  } else control.append(label);
  control.addEventListener("click", action);
  return control;
}

function art(src: string, className: string) {
  const image = node("img", className);
  image.src = src;
  image.alt = "";
  return image;
}

function floorAddress(floor: ArchFloor) {
  return floor.depth + floor.branch.toUpperCase();
}

function location(floor: ArchFloor) {
  return "Floor " + floorAddress(floor);
}

function floorContents(floor: ArchFloor, catalog: CatalogEntry[]) {
  return floor.objects.map(object => {
    const type = catalog.find(entry => entry.id === object.kind)?.label ?? "Unknown object";
    const name = object.properties.name;
    return typeof name === "string" && name.trim() ? name.trim() + " (" + type + ")" : type;
  }).join(", ");
}

function propertyValue(object: FloorObject, field: CatalogField): string | number {
  if (field.key === "dv") return object.dv === "N/A" ? "" : object.dv;
  if (field.key === "description") return object.description;
  if (field.key === "blackice") return object.blackice;
  if (!field.instanceOnly && field.initial !== "") return field.initial;
  return object.properties[field.key] ?? "";
}

function setProperty(object: FloorObject, key: string, value: string | number) {
  if (key === "dv" || key === "description" || key === "blackice") object[key] = String(value);
  else object.properties[key] = value;
}

function catalogSelect(catalog: CatalogEntry[], label: string, current: FloorObject | undefined, choose: (entry: CatalogEntry) => void) {
  const select = node("select");
  select.setAttribute("aria-label", label);
  const placeholder = new Option(current ? "Unknown object" : "Add object", "");
  placeholder.disabled = true;
  select.add(placeholder);
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const entry of catalog) {
    if (entry.id === "blackice" && current?.kind !== entry.id) continue;
    let group = groups.get(entry.group);
    if (!group) {
      group = node("optgroup");
      group.label = entry.group;
      groups.set(entry.group, group);
      select.append(group);
    }
    const option = new Option(entry.label, entry.id);
    option.disabled = entry.id === "blackice";
    group.append(option);
  }
  select.value = current && catalog.some(entry => entry.id === current.kind) ? current.kind : "";
  select.addEventListener("change", () => {
    const entry = catalog.find(candidate => candidate.id === select.value);
    if (entry) choose(entry);
  });
  return select;
}

class ArchitectureEditor extends foundry.applications.api.ApplicationV2 {
  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {
    classes: ["pnt-architecture-editor"], window: { icon: "fas fa-network-wired", resizable: true },
    position: { width: 920, height: 660 },
  };

  private draft: ArchDraft;
  private discovery:ReturnType<typeof discoveryFor>;
  private discoveryChanged=false;
  private selected: string | null;
  private dirty = false;
  private saving = false;
  private status = "";
  private error = false;

  constructor(private readonly item: Item) {
    super({window: {title: "NET Architecture Editor"}});
    this.draft = editorDraft(item);
    this.discovery=discoveryFor(item.uuid);
    this.selected = this.draft.floors[0]?.id ?? null;
  }

  private displayStatus(text: string, error = false) {
    this.status = text;
    this.error = error;
    const status = this.element?.querySelector<HTMLElement>(".pnt-editor-status");
    if (status) {
      status.textContent = text;
      status.classList.toggle("pnt-error", error);
    }
  }

  private updateBusyControls(shell: HTMLElement | null) {
    shell?.querySelector(".pnt-demons")?.toggleAttribute("inert", this.saving);
    shell?.querySelector(".pnt-editor-toolbar")?.toggleAttribute("inert", this.saving);
    shell?.querySelector(".pnt-editor-body")?.toggleAttribute("inert", this.saving);
    shell?.querySelector(".pnt-scene-actions")?.toggleAttribute("inert", this.saving);
    for (const button of shell?.querySelectorAll<HTMLButtonElement>(".pnt-editor-footer > button") ?? []) {
      button.disabled = this.saving;
    }
  }

  private setSaving(saving: boolean) {
    this.saving = saving;
    this.updateBusyControls(this.element.querySelector(".pnt-editor-shell"));
  }

  private changed() {
    this.dirty = true;
    this.displayStatus("Unsaved changes");
  }

  private async act(action: () => Promise<void> | void) {
    if (this.saving) return;
    try { await action(); }
    catch (error) { this.displayStatus(error instanceof Error ? error.message : String(error), true); }
  }

  private redraw() { return this.render(); }

  private appendFloor(parent: ArchFloor | undefined, mode: "continue" | "branch") {
    void this.act(async () => {
      const floor = addFloor(this.draft, parent?.id ?? null, mode);
      this.selected = floor.id;
      this.changed();
      await this.redraw();
    });
  }

  private async deleteFloor(floor: ArchFloor) {
    if (floor.objects.length && !await confirmAction("Remove " + location(floor) + "?",
      "<p>Remove this floor and its objects from the architecture draft?</p>", "Remove Floor")) return;
    removeFloor(this.draft, floor.id);
    this.selected = floor.parentId ?? this.draft.floors[0]?.id ?? null;
    this.changed();
    await this.redraw();
  }

  private demonRoster(catalog:CatalogEntry[]) {
    const {limit,count,placed}=demonCapacity(this.draft,catalog);
    const roster=node("section","pnt-demons");
    roster.setAttribute("aria-label","Architecture Demons");
    const title=node("h2","pnt-pane-title","Demons "+count+" / "+limit);
    title.title="One Demon per six floors, including branches and floor objects.";
    if(count>limit) title.classList.add("pnt-error");
    roster.append(title);
    const actors=Array.from(game.actors ?? []).filter(a=>String(a.type)==="demon")
      .sort((a,b)=>a.name.localeCompare(b.name));
    const picker=(label:string,uuid?:string)=>{
      const select=node("select");
      select.setAttribute("aria-label",label);
      for(const actor of actors) select.add(new Option(actor.name,actor.uuid));
      if(uuid){
        if(!actors.some(a=>a.uuid===uuid))select.add(new Option("Missing Demon",uuid));
        select.value=uuid;
      }
      return select;
    };
    const add=picker("Demon actor");
    if(!actors.length)add.add(new Option("No Demon actors",""));
    const create=button("Add Demon","fa-plus",()=>void this.act(async()=>{
      if(!add.value || demonCapacity(this.draft,catalog).count>=limit)return;
      this.draft.demons.push({actorUuid:add.value,floorId:this.selected ?? this.draft.rootId!});
      this.changed();
      await this.redraw();
    }));
    create.disabled=add.disabled=!actors.length || count>=limit;
    create.title=!actors.length ? "Create a Demon actor first." : count>=limit ?
      "One Demon per six floors. Add more floors to increase capacity." : "Start on the selected floor.";
    roster.append(add,create);
    for(const floor of new Set(placed)){
      const jump=button(location(floor)+" ("+placed.filter(f=>f===floor).length+")","fa-layer-group",()=>void this.act(async()=>{
        this.selected=floor.id;
        await this.redraw();
      }));
      jump.title="Edit existing Demon floor objects";
      roster.append(jump);
    }
    this.draft.demons.forEach((demon,index)=>{
      const label="Demon "+(index+1);
      const row=node("div","pnt-demon-row");
      const actor=picker(label+" actor",demon.actorUuid);
      actor.onchange=()=>{demon.actorUuid=actor.value;this.changed();};
      const floor=node("select");
      floor.setAttribute("aria-label",label+" starting floor");
      for(const target of this.draft.floors)floor.add(new Option(location(target),target.id));
      floor.value=demon.floorId;
      floor.onchange=()=>{demon.floorId=floor.value;this.changed();};
      row.append(actor,floor,button("Remove "+label,"fa-trash",()=>void this.act(async()=>{
        this.draft.demons.splice(index,1);
        this.changed();
        await this.redraw();
      }),true));
      roster.append(row);
    });
    return roster;
  }

  private floorMap(catalog: CatalogEntry[]) {
    const nav = node("nav", "pnt-floor-nav");
    nav.setAttribute("aria-label", "Architecture floors");
    nav.append(node("h2", "pnt-pane-title", "Floors"));
    const viewport = node("div", "pnt-map-scroll");
    const layout = node("div", "pnt-map-layout");
    const labels = node("div", "pnt-map-lanes");
    const plot = node("div", "pnt-map-plot");
    const floors = this.draft.floors;
    // Native branches alternate outwards: A in the middle, B above it, C below it.
    const laneOrder = ["h", "f", "d", "b", "a", "c", "e", "g"];
    const center = laneOrder.indexOf("a");
    const radius = Math.max(0, ...floors.map(floor => Math.abs(laneOrder.indexOf(floor.branch) - center)));
    const row = (floor: ArchFloor) => laneOrder.indexOf(floor.branch) - center + radius + 1;
    const columns = Math.max(1, ...floors.map(floor => floor.depth));
    const rows = 2 * radius + 1;
    layout.style.setProperty("--pnt-columns", String(columns));
    layout.style.setProperty("--pnt-rows", String(rows));
    for (const branch of new Set(floors.map(floor => floor.branch))) {
      const label = node("span", "", branch === "a" ? "Main path" : "Branch " + (branch.charCodeAt(0) - 96));
      label.style.gridRow = String(laneOrder.indexOf(branch) - center + radius + 1);
      labels.append(label);
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const lines = document.createElementNS(svgNS, "svg");
    lines.setAttribute("viewBox", `0 0 ${columns * 2} ${rows * 2}`);
    lines.setAttribute("preserveAspectRatio", "none");
    lines.setAttribute("aria-hidden", "true");
    plot.append(lines);
    const byId = new Map(floors.map(floor => [floor.id, floor]));
    for (const floor of floors) {
      const parent = floor.parentId && byId.get(floor.parentId);
      if (parent) {
        const startX = 2 * parent.depth - 1;
        const endX = 2 * floor.depth - 1;
        const path = document.createElementNS(svgNS, "path");
        path.setAttribute("d", `M ${startX} ${2 * row(parent) - 1} H ${endX - 1} V ${2 * row(floor) - 1} H ${endX}`);
        path.setAttribute("vector-effect", "non-scaling-stroke");
        lines.append(path);
      }
      const select = node("button", "pnt-floor-select");
      select.type = "button";
      select.dataset.floor = floor.id;
      select.style.gridArea = row(floor) + " / " + floor.depth;
      const isRoot = this.draft.rootId === floor.id;
      select.setAttribute("aria-label", location(floor) + (isRoot ? ", Root" : ""));
      if (this.selected === floor.id) select.setAttribute("aria-current", "true");
      select.append(node("span", "pnt-floor-label", floorAddress(floor)));
      if (isRoot) select.append(node("span", "pnt-root-tag", "Root"));
      select.title = floorContents(floor, catalog);
      select.addEventListener("click", () => void this.act(async () => {
        this.selected = floor.id;
        await this.redraw();
        this.element.querySelector<HTMLElement>('.pnt-floor-select[aria-current="true"]')?.focus({preventScroll: true});
      }));
      plot.append(select);
    }
    layout.append(labels, plot);
    viewport.append(layout);
    nav.append(viewport);
    return nav;
  }

  private tokenPicker(object: FloorObject) {
    const scenes = game.scenes?.contents ?? [];
    const hostIds = new Set<string>();
    for (const scene of scenes) {
      const link = linksFor(scene);
      if (link?.architectureUuid === this.item.uuid) hostIds.add(link.meatspaceSceneUuid);
    }
    const host = hostIds.size === 1 ? scenes.find(scene=>hostIds.has(scene.uuid) && (game.user?.isGM || scene.visible)) : undefined;
    const tokens = (host?.tokens.contents ?? []).filter(token=>game.user?.isGM || !token.hidden);
    tokens.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}) || a.id!.localeCompare(b.id!));
    const select = node("select");
    select.dataset.property = "tokenUuid";
    select.setAttribute("aria-label","Link to Token");
    select.title="The controlling player gains Owner permission on the token's actor until control ends. This affects other tokens that share the same actor.";
    const saved = String(object.properties.tokenUuid ?? "");
    select.add(new Option(!host ? "No linked meatspace scene" : !tokens.length ? "No tokens on this scene" : "None",""));
    for (const [index,token] of tokens.entries()) {
      const duplicate = tokens[index-1]?.name === token.name || tokens[index+1]?.name === token.name;
      const label = duplicate ? token.name+" ("+token.x+", "+token.y+")" : token.name;
      select.add(new Option(label,token.uuid));
    }
    if (saved && !tokens.some(token=>token.uuid === saved)) {
      const missing = new Option("Unavailable token (saved)",saved);
      missing.disabled = true;
      select.add(missing);
    }
    select.value = saved;
    select.disabled = !saved && !tokens.length;
    select.addEventListener("change",()=>{
      if (select.value) object.properties.tokenUuid = select.value;
      else delete object.properties.tokenUuid;
      this.changed();
    });
    return select;
  }

  private pageSelector(saved:string,none:string) {
    const select=node("select");
    select.add(new Option(none,""));
    const journals=Array.from(game.journal ?? []).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
    for (const journal of journals) {
      if (isCrewJournal(journal)) continue;
      const group=node("optgroup");
      group.label=journal.name;
      for (const page of journal.pages.contents.slice().sort((a,b)=>a.sort-b.sort)) {
        if (!game.user?.isGM && !page.testUserPermission(game.user!,"OBSERVER")) continue;
        group.append(new Option(journal.name+" / "+page.name,page.uuid));
      }
      if (group.childElementCount) select.append(group);
    }
    select.value=saved;
    if (saved && select.value!==saved) {
      const missing=new Option(saved==="legacy" ? "Select a page" : "Unavailable page (saved)",saved,true,true);
      missing.disabled=true;
      select.add(missing);
    }
    return select;
  }

  private journalPagePicker(object:FloorObject) {
    const select=this.pageSelector(String(object.properties.journalPageUuid ?? ""),"None (File artwork)");
    select.dataset.property="journalPageUuid";
    select.title="Successful Eye-Dee grants the runner Observer access to this page, including after Jack Out. Leave unlinked to open the File artwork.";
    select.onchange=()=>{
      if (select.value) object.properties.journalPageUuid=select.value;
      else delete object.properties.journalPageUuid;
      this.changed();
    };
    return select;
  }

  private propertyInput(object: FloorObject, field: CatalogField) {
    if (field.key==="journalPageUuid") return this.journalPagePicker(object);
    if (field.key === "tokenUuid") return this.tokenPicker(object);
    const current = propertyValue(object, field);
    const input = field.choices ? catalogChoiceInput(field, current)
      : field.type === "multiline" ? node("textarea") : node("input");
    if (input instanceof HTMLInputElement) {
      input.type = field.type === "number" ? "number" : "text";
      if (field.type === "number") {
        input.step = field.key === "dv" ? "1" : "any";
        if (field.min !== undefined) input.min = String(field.min);
        if (field.max !== undefined) input.max = String(field.max);
      }
    } else if (input instanceof HTMLTextAreaElement) input.rows = 2;
    if (field.key === "maxRez") input.title = "Maximum REZ";
    input.value = String(current);
    input.dataset.property = field.key;
    if (!field.instanceOnly) {
      if (input instanceof HTMLSelectElement) input.disabled = true;
      else input.readOnly = true;
      const savedFallback = field.initial === "" && Object.hasOwn(object.properties, field.key);
      const origin = savedFallback ? "Saved on this object" : "From object catalog";
      input.title = input.title ? input.title + " · " + origin : origin;
      return input;
    }
    input.addEventListener(input instanceof HTMLSelectElement ? "change" : "input", () => {
      const value = field.type === "number" && input.value !== "" ? Number(input.value) : input.value;
      setProperty(object, field.key, value);
      this.changed();
    });
    return input;
  }

  private statTable(object: FloorObject, stats: CatalogField[], label: string) {
    const table = node("table", "pnt-stat-table");
    table.setAttribute("aria-label", label);
    const headers = table.createTHead().insertRow();
    const values = table.createTBody().insertRow();
    for (const stat of stats) {
      const header = node("th", "", stat.label);
      header.scope = "col";
      headers.append(header);
      const input = this.propertyInput(object, stat);
      input.setAttribute("aria-label", stat.label);
      values.insertCell().append(input);
    }
    return table;
  }

  private properties(object: FloorObject, entry: CatalogEntry) {
    const fields = node("div", "pnt-object-fields");
    const stats = entry.fields.filter(field => field.stat);
    for (const field of entry.fields) {
      if (field.key === "description") continue; // Older custom catalogs can retain a legacy notes field.
      if (field.stat) {
        if (field === stats[0]) {
          const label = entry.group === "Demon" || entry.template === "demon" ? "Demon stats" : "Black ICE stats";
          fields.append(this.statTable(object, stats, label));
        }
        continue;
      }
      const label = node("label", "pnt-property");
      label.classList.toggle("pnt-wide", field.type === "multiline" || field.key==="journalPageUuid" || field.key==="tokenUuid");
      label.append(node("span", "", field.label), this.propertyInput(object, field));
      fields.append(label);
    }
    return fields;
  }

  private slots(floor: ArchFloor, catalog: CatalogEntry[]) {
    const {count,limit}=demonCapacity(this.draft,catalog);
    const slots = node("div", "pnt-object-slots");
    slots.addEventListener("input", event => {
      if (!(event.target instanceof HTMLInputElement) || event.target.dataset.property !== "name") return;
      const selected = this.element.querySelector<HTMLButtonElement>('.pnt-floor-select[aria-current="true"]');
      if (selected) selected.title = floorContents(floor, catalog);
    });
    for (let index = 0; index < Math.max(3, floor.objects.length); index++) {
      const object = floor.objects[index];
      const name = catalog.find(entry => entry.id === object?.kind);
      const slotName = "slot " + (index + 1) + " on " + location(floor);
      const select = catalogSelect(catalog, (object ? "Change object in " : "Add object to ") + slotName, object, entry => {
        void this.act(async () => {
          if (object) floor.objects.splice(index, 1, newFloorObject(entry));
          else floor.objects.push(newFloorObject(entry));
          this.changed();
          await this.redraw();
          const selects = this.element.querySelectorAll<HTMLSelectElement>(".pnt-filled-slot .pnt-object-type");
          selects[object ? index : floor.objects.length - 1]?.focus({preventScroll: true});
        });
      });
      if(count>=limit && !(name && isDemonEntry(name))){
        for(const option of select.options)
          if(catalog.some(entry=>entry.id===option.value && isDemonEntry(entry)))option.disabled=true;
      }
      if (!object) {
        const empty = node("label", "pnt-add-slot");
        empty.append(node("i", "fas fa-plus"), node("span", "", "Add object"), select);
        slots.append(empty);
        continue;
      }
      const card = node("section", "pnt-filled-slot");
      card.setAttribute("aria-label", "Object " + (index + 1));
      const heading = node("div", "pnt-object-head");
      const override = object.properties.artwork;
      if (name && isIceEntry(name)) {
        const portrait = document.createElement("img");
        portrait.src = name.art;
        portrait.alt = name.label;
        portrait.width = portrait.height = 48;
        heading.append(portrait);
      } else heading.append(artwork(typeof override === "string" && override ? override : undefined, name?.art ?? CUSTOM_ART, path => {
        if (!this.rendered || this.saving || !this.draft.floors.some(candidate => candidate.objects.includes(object))) return;
        if (path) object.properties.artwork = path;
        else delete object.properties.artwork;
        this.changed();
      }, true));
      select.className = "pnt-object-type";
      heading.append(select);
      const destinations = this.draft.floors.filter(target => target.id !== floor.id && target.objects.length < 3);
      if (destinations.length) {
        const moveWrap = node("label", "pnt-move-object");
        moveWrap.title = "Move object to another floor";
        const move = node("select");
        move.setAttribute("aria-label", "Move object from " + slotName);
        move.add(new Option("Move to floor…", ""));
        for (const target of destinations) move.add(new Option(location(target), target.id));
        move.addEventListener("change", () => void this.act(async () => {
          const target = this.draft.floors.find(candidate => candidate.id === move.value);
          if (!target || target.objects.length >= 3) return;
          floor.objects.splice(index, 1);
          target.objects.push(object);
          this.changed();
          await this.redraw();
        }));
        moveWrap.append(node("i", "fas fa-arrow-right-arrow-left"), move);
        heading.append(moveWrap);
      }
      heading.append(button("Remove object from " + slotName, "fa-trash", () => void this.act(async () => {
        floor.objects.splice(index, 1);
        this.changed();
        await this.redraw();
      }), true));
      card.append(heading);
      if (name) card.append(this.properties(object, name));
      else card.append(node("p", "pnt-unknown-kind", "Original object data will be preserved."));
      slots.append(card);
    }
    return slots;
  }

  private floorPanel(catalog: CatalogEntry[]) {
    const detail = node("section", "pnt-floor-detail");
    const floor = this.draft.floors.find(candidate => candidate.id === this.selected);
    if (!floor) {
      detail.append(button("Add first floor", "fa-plus", () => this.appendFloor(undefined, "continue")));
      return detail;
    }
    const heading = node("div", "pnt-floor-heading");
    const address = node("div", "pnt-floor-address");
    address.append(node("h2", "pnt-pane-title", floorAddress(floor)));
    const parent = this.draft.floors.find(candidate => candidate.id === floor.parentId);
    if (parent) address.append(node("small", "pnt-floor-origin", "From " + floorAddress(parent)));
    heading.append(address);
    const actions = node("div", "pnt-floor-actions");
    actions.append(button("Add floor", "fa-plus", () => this.appendFloor(floor, "continue")),
      button("Add branch", "fa-code-branch", () => this.appendFloor(floor, "branch")),
      button("Remove " + location(floor), "fa-trash", () => void this.act(() => this.deleteFloor(floor)), true));
    heading.append(actions);
    detail.append(heading);
    if (floor.objects.length > 3) detail.append(node("p", "pnt-error", "This imported floor exceeds three objects. Move or remove extras before saving."));
    detail.append(this.slots(floor, catalog));
    if (this.draft.rootId === floor.id) {
      const root = node("div", "pnt-root");
      root.append(art(this.draft.rootArt || rootArtwork(), "pnt-root-art"), node("strong", "", "Root"));
      detail.append(root);
    } else if (rootCandidates(this.draft).some(candidate => candidate.id === floor.id)) {
      detail.append(button("Set as Root", "fa-diagram-project", () => void this.act(async () => {
        this.draft.rootId = floor.id;
        normalizeRoot(this.draft);
        this.changed();
        await this.redraw();
      })));
    }
    return detail;
  }

  private async reload() {
    if (this.dirty && !await this.confirmDiscard()) return;
    this.draft = editorDraft(this.item);
    this.discovery=discoveryFor(this.item.uuid);
    this.discoveryChanged=false;
    if (!this.draft.floors.some(floor => floor.id === this.selected)) this.selected = this.draft.floors[0]?.id ?? null;
    this.dirty = false;
    this.displayStatus("Reloaded");
    await this.redraw();
  }

  private confirmDiscard() {
    return confirmAction("Discard unsaved changes?", "<p>Discard the unsaved edits to this NET Architecture?</p>", "Discard Changes");
  }

  private async save() {
    if (this.saving) return;
    const invalid = this.element.querySelector<HTMLInputElement>(".pnt-editor-shell :invalid");
    if (invalid) { invalid.reportValidity(); return; }
    if (!canEditArchitecture(this.item)) throw Error("You no longer have permission to edit this item.");
    this.setSaving(true);
    this.displayStatus("Saving architecture…");
    try {
      this.draft = await saveArchitecture(this.item, this.draft);
      if (this.discoveryChanged) {
        await saveDiscovery(this.discovery);
        this.discoveryChanged=false;
      }
      this.dirty = false;
      const scenes = architectureScenes(this.item);
      await rebuildAfterSave(this.item, scenes.length ? message => this.displayStatus(message) : undefined);
      const revision = foundry.utils.getProperty(this.item, "flags.pneuma-nettools.rebuildRevision");
      const rebuilt = scenes.length && game.user?.isActiveGM && scenes.every(scene =>
        foundry.utils.getProperty(scene, "flags.pneuma-nettools.builtRevision") === revision);
      this.displayStatus(rebuilt ? (scenes.length === 1 ? "Saved and scene rebuilt" : "Saved and scenes rebuilt") : "Saved");
    } finally {
      this.setSaving(false);
      await this.redraw();
    }
  }

  private itemControls() {
    const section = node("div","pnt-item-controls");
    const draft = this.draft;
    const current = this.item.img;
    const portrait = node("div","net-catalog-art");
    const choose = button("Change NetArch item image","fa-pen",()=>void this.act(async()=>{
      const picker = new foundry.applications.apps.FilePicker({
        type:"image", current:current ?? "",
        callback:path=>void this.act(async()=>{
          if (!path || !this.rendered || draft !== this.draft || this.item.img === path) return;
          this.setSaving(true);
          try {
            if (!canEditArchitecture(this.item)) throw Error("You no longer have permission to edit this item.");
            if (this.item.img !== current) throw Error("The item image changed. Choose the artwork again.");
            const updated = await this.item.update({img:path});
            if (!updated && this.item.img !== path) throw Error("Foundry did not save the item image.");
            draft.img = draft.originalItem.img = this.item.img;
            this.displayStatus(this.dirty ? "Unsaved changes" : "Item image saved");
          } finally {
            this.setSaving(false);
            await this.redraw();
          }
        }),
      });
      await picker.render({force:true});
    }),true);
    choose.className = "net-catalog-thumbnail";
    choose.prepend(art(current || "icons/svg/item-bag.svg",""));
    portrait.append(choose);
    const label = node("label","pnt-header-field","Name");
    const name = node("input");
    name.required = true;
    name.value = draft.name;
    name.setAttribute("aria-label","NetArch name");
    name.addEventListener("input",()=>{ draft.name = name.value; this.changed(); });
    label.append(name);
    section.append(portrait,label);
    return section;
  }

  private rootControls() {
    const section = node("div","pnt-root-controls");
    const draft = this.draft;
    section.append(node("strong","","Root"), artwork(draft.rootArt || undefined,rootArtwork(),path=>{
      if (!this.rendered || draft !== this.draft) return;
      draft.rootArt = path ?? "";
      this.changed();
      const marker = this.element.querySelector<HTMLImageElement>(".pnt-root-art");
      if (marker) marker.src = path || rootArtwork();
    },true,"Change Root image"));
    return section;
  }

  private sceneControls() {
    const section = node("div","pnt-scene-controls");
    const scenes = architectureScenes(this.item).filter(scene=>game.user?.isGM || scene.visible);
    const scene = scenes.length === 1 ? scenes[0] : scenes.find(candidate=>candidate === game.scenes?.viewed);
    const preview = node("div","pnt-background-preview");
    const label = node("label","pnt-header-field","Scene background");
    const select = node("select");
    select.setAttribute("aria-label","Scene background");
    const choices = backgroundChoices();
    const saved = this.draft.background;
    const meatspace = scene && physicalScene(scene);
    if (meatspace?.background?.src || saved?.id===meatspaceBackground.id) choices.push(meatspaceBackground);
    if (saved && !choices.some(choice=>choice.id===saved.id)) choices.push(saved);
    if (!saved) select.add(new Option("Keep existing scene background",""));
    for (const choice of choices) select.add(new Option(choice.name,choice.id));
    select.value = saved?.id ?? "";
    const updatePreview = () => {
      const choice = choices.find(entry=>entry.id===select.value);
      const source = meatspaceBackgroundSource(choice,meatspace);
      preview.classList.toggle("pnt-meatspace-preview",!!source);
      renderBackgroundPreview(preview,source ?? choice?.src ?? scene?.background.src);
    };
    preview.setAttribute("aria-hidden","true");
    updatePreview();
    select.addEventListener("change",()=>{
      this.draft.background = choices.find(choice=>choice.id===select.value);
      if (this.draft.background) {
        this.draft.entranceSide = undefined;
        this.draft.gridColor = undefined;
      }
      updatePreview();
      this.changed();
    });
    label.append(select);
    const actions = node("div","pnt-scene-actions");
    const config = button("Config Scene","fa-gear",()=>void this.act(async()=>{
      const sheet = scene?.sheet;
      if (!sheet) throw Error("Scene configuration is unavailable.");
      if (sheet instanceof foundry.applications.api.ApplicationV2) await sheet.render({force:true});
      else await sheet.render(true);
    }),true);
    const view = button("View Scene","fa-eye",()=>void this.act(async()=>{
      if (!scene || typeof await scene.view() === "number") throw Error("The NET scene could not be viewed.");
    }),true);
    config.disabled = !scene || !game.user || !scene.canUserModify(game.user,"update");
    view.disabled = !scene;
    if (!scene) {
      config.title = view.title = scenes.length > 1 ? "View the intended NET scene first." : "No associated NET scene is available.";
    }
    actions.append(config,view);
    if (game.user?.isGM) {
      const rebuild = button("Rebuild NetSpace Scene", "fa-arrows-rotate", () => void this.act(async () => {
        if (!scene || rebuild.disabled) return;
        rebuild.disabled = true;
        this.setSaving(true);
        try {
          if (!await confirmAction("Rebuild NetSpace Scene?", "<p>Rebuild the linked scene from the saved architecture? This ends its current NET run and resets its obstacles and token REZ. Unsaved editor changes stay in the editor.</p>", "Rebuild Scene")) return;
          await rebuildNetSpaceScene(scene, this.item, message => this.displayStatus(message));
          this.displayStatus(this.dirty ? "Scene rebuilt · Unsaved changes" : "Scene rebuilt");
        } finally {
          this.setSaving(false);
          rebuild.disabled = !game.user?.isActiveGM;
        }
      }), true);
      rebuild.disabled = !scene || !game.user.isActiveGM;
      if (!scene) rebuild.title = config.title;
      else if (!game.user.isActiveGM) rebuild.title = "The active GM can rebuild this scene.";
      const place=button("Place Access Point","fa-tower-broadcast",()=>void this.act(async()=>{
        if (!scene) return;
        const {placeAccessPoint}=await import("./netarch/placement.js");
        await placeAccessPoint(scene,this.item);
      }),true);
      place.disabled=!scene || !linksFor(scene);
      actions.append(rebuild,place);
    }
    section.append(preview,label);
    return {section,actions};
  }

  private pathfinderControls() {
    const row=node("div","pnt-pathfinder-config");
    const id=this.discovery.journalPageUuid;
    const journal=this.pageSelector(id,"None");
    journal.setAttribute("aria-label","Discovery Page");
    journal.title="Beating the Pathfinder DV grants Observer access to this Journal Page after Jack Out as well.";
    const dv=node("input");
    dv.type="number";
    dv.min="0";
    dv.required=true;
    dv.value=String(this.discovery.dv);
    dv.disabled=!id || id==="legacy";
    dv.setAttribute("aria-label","Pathfinder DV");
    journal.onchange=dv.oninput=()=>{
      dv.disabled=!journal.value;
      this.discovery.journalPageUuid=journal.value;
      this.discovery.dv=dv.valueAsNumber;
      this.discoveryChanged=true;
      this.changed();
    };
    const dvLabel=node("label","pnt-header-field","Pathfinder DV");
    const journalLabel=node("label","pnt-header-field","Discovery Page");
    dvLabel.append(dv);
    journalLabel.append(journal);
    row.append(dvLabel,journalLabel);
    return row;
  }

  protected override async _renderHTML() {
    const shell = node("div", "pnt-editor-shell");
    const top = node("div", "pnt-editor-toolbar");
    const scene=this.sceneControls();
    top.append(this.itemControls(),this.rootControls(),scene.section);
    if (game.user?.isGM) top.append(this.pathfinderControls());
    const body = node("div", "pnt-editor-body");
    const catalog = objectCatalog();
    body.append(this.floorMap(catalog), this.floorPanel(catalog));
    const footer = node("footer", "pnt-editor-footer");
    const status = node("span", "pnt-editor-status" + (this.error ? " pnt-error" : ""), this.status);
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    if (game.user?.isGM) footer.append(button("Object catalog", "fa-book-open", () => void this.act(async () => {
      await openNetCatalog("objects",()=>{ if (this.rendered) void this.redraw(); });
    })));
    footer.append(status, scene.actions, button("Reload item", "fa-rotate-left", () => void this.act(() => this.reload())),
      button("Save architecture", "fa-floppy-disk", () => void this.act(() => this.save())));
    shell.append(top, this.demonRoster(catalog), body, footer);
    this.updateBusyControls(shell);
    return shell;
  }

  protected override _replaceHTML(result: HTMLElement, content: HTMLElement) {
    const previous = content.querySelector<HTMLElement>(".pnt-map-scroll");
    const detail = content.querySelector<HTMLElement>(".pnt-floor-detail");
    const sameFloor = detail?.dataset.floor === this.selected;
    const detailScroll = detail && sameFloor ? detail.scrollTop : 0;
    const oldLeft = previous?.scrollLeft ?? 0;
    const oldTop = previous?.scrollTop ?? 0;
    content.replaceChildren(result);
    const nav = content.querySelector<HTMLElement>(".pnt-map-scroll");
    if (nav) {
      nav.scrollLeft = oldLeft;
      nav.scrollTop = oldTop;
      const selected = nav.querySelector<HTMLElement>('[aria-current="true"]');
      if (selected && !sameFloor) {
        const a = selected.getBoundingClientRect(), b = nav.getBoundingClientRect();
        if (a.right > b.left + nav.clientWidth) nav.scrollLeft += a.right - b.left - nav.clientWidth + 4;
        else if (a.left < b.left) nav.scrollLeft -= b.left - a.left + 4;
        if (a.bottom > b.top + nav.clientHeight) nav.scrollTop += a.bottom - b.top - nav.clientHeight + 4;
        else if (a.top < b.top) nav.scrollTop -= b.top - a.top + 4;
      }
    }
    const fresh = content.querySelector<HTMLElement>(".pnt-floor-detail");
    if (fresh) { fresh.dataset.floor = this.selected ?? ""; fresh.scrollTop = detailScroll; }
  }

  override async close(options?: {animate?: boolean}): Promise<this> {
    if (this.saving || this.dirty && !await this.confirmDiscard()) return this;
    await super.close(options);
    windows.delete(this.item.uuid);
    return this;
  }
}

export function refreshBackgroundChoices() {
  for (const editor of windows.values()) if (editor.rendered) void editor.render().catch(error=>ui.notifications?.error(String(error)));
}

export async function openArchitectureEditor(item: Item) {
  if (String(item.type) !== "netarch" || !canEditArchitecture(item)) throw Error("Choose an editable NET Architecture item.");
  const existing = windows.get(item.uuid);
  if (existing) { existing.bringToFront(); return existing; }
  const editor = new ArchitectureEditor(item);
  windows.set(item.uuid, editor);
  try { await editor.render({force: true}); }
  catch (error) { windows.delete(item.uuid); throw error; }
  return editor;
}
