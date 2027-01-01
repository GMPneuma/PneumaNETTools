import {tokenArtwork} from "./token-artwork.js";
import { catalogActor, isIceEntry, architectureTemplates, hasCatalogDefault, catalogChoiceInput, CUSTOM_ART, catalogRevision, customEntry, customField, DEFAULT_OBJECTS, objectCatalog, rootArtwork, ROOT_ART, saveObjectCatalog, setCustomTemplate, type CatalogEntry, type CatalogField, type CustomTemplate } from "./architecture-catalog.js";
import {defaultIceProfile, iceChecks, iceClasses, iceDurations, iceEffects, iceFireLevels, iceProgramTargets, iceStats, nativeIceClass,
  newIceEffect, type IceEffect, type IceEffectKind} from "./ice-attack-profile.js";

function input(value: string, onInput: (value: string) => void, type = "text") {
  const node = document.createElement("input");
  node.type = type;
  node.value = value;
  node.addEventListener("input", () => onInput(node.value));
  return node;
}

function labelled(parent: HTMLElement, title: string, control: HTMLElement) {
  const label = document.createElement("label");
  label.className = "net-catalog-field";
  control.setAttribute("aria-label", title);
  label.append(title, control);
  parent.append(label);
  return label;
}

function command(parent: HTMLElement, label: string, act: () => void) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.addEventListener("click", act);
  parent.append(node);
  return node;
}

function iceSelect<Key extends string>(host: HTMLElement, label: string, choices: Record<Key, string>,
  value: Key, set: (value: Key) => void) {
  const select = document.createElement("select");
  for (const [key, text] of Object.entries<string>(choices)) select.add(new Option(text, key));
  select.value = value;
  select.onchange = () => set(select.value as Key);
  labelled(host, label, select);
  return select;
}

function iceCheckbox(host: HTMLElement, label: string, value: boolean, set: (checked: boolean) => void) {
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = value;
  check.onchange = () => set(check.checked);
  labelled(host, label, check).classList.add("net-ice-checkbox");
}

function iceFieldset(host: HTMLElement, title: string, className: string) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = title;
  fieldset.className = className;
  fieldset.append(legend);
  host.append(fieldset);
  return fieldset;
}

function iceChoices<Key extends string>(host: HTMLElement, title: string, choices: Record<Key, string>, selected: Key[]) {
  const list = iceFieldset(host, title, "net-ice-choices");
  for (const [key, label] of Object.entries(choices) as [Key, string][]) {
    iceCheckbox(list, label, selected.includes(key), enabled => {
      if (enabled) selected.push(key);
      else selected.splice(selected.indexOf(key), 1);
    });
  }
}

function iceEffectFields(host: HTMLElement, effect: IceEffect, redraw: () => void) {
  if ("amount" in effect) labelled(host, "Modifier", input(effect.amount, value => { effect.amount = value; }));
  if ("minimum" in effect) {
    const control = input(effect.minimum === null ? "" : String(effect.minimum), value => {
      if (effect.kind === "stats") effect.minimum = value === "" ? null : Number(value);
      else effect.minimum = Number(value);
    }, "number");
    control.min = "0";
    control.step = "1";
    if (effect.kind === "stats") control.placeholder = "None";
    labelled(host, "Minimum", control);
  }
  if ("duration" in effect) {
    iceSelect(host, "Duration", iceDurations, effect.duration, value => { effect.duration = value; redraw(); });
    if (effect.duration !== "nextTurn") labelled(host, effect.duration === "rounds" ? "Rounds" : "Hours",
      input(effect.time, value => { effect.time = value; }));
  }
  switch (effect.kind) {
    case "stats": iceChoices(host, "Affected stats", iceStats, effect.stats); break;
    case "checks": iceChoices(host, "Affected NET checks", iceChecks, effect.checks); break;
    case "restrict":
      iceCheckbox(host, "Block movement deeper into the NET", effect.movement, checked => { effect.movement = checked; });
      iceCheckbox(host, "Block safe jack-out", effect.jackOut, checked => { effect.jackOut = checked; });
      break;
    case "program":
      iceSelect(host, "Program effect", {derez:"Derez", destroy:"Destroy"}, effect.action, value => { effect.action = value; });
      iceSelect(host, "Program target", iceProgramTargets, effect.target, value => { effect.target = value; redraw(); });
      if (effect.target !== "hit") {
        const count = input(String(effect.count), value => { effect.count = Number(value); }, "number");
        count.min = "1";
        count.step = "1";
        labelled(host, "Program count", count);
      }
      if (effect.target === "installed" || effect.target === "active")
        iceCheckbox(host, "Include Black ICE programs", effect.includeIce, checked => { effect.includeIce = checked; });
      break;
    case "ignite":
      iceSelect(host, "Fire level", iceFireLevels, effect.severity ?? "mild", value => { effect.severity = value; });
      iceCheckbox(host, "Insulation prevents fire", effect.respectInsulation, checked => { effect.respectInsulation = checked; });
      break;
    case "manual": {
      const text = document.createElement("textarea");
      text.value = effect.text;
      text.oninput = () => { effect.text = text.value; };
      labelled(host, "Effect for the GM to resolve", text).classList.add("net-catalog-wide");
      break;
    }
  }
}

function iceProfileEditor(host: HTMLElement, entry: CatalogEntry, redraw: () => void) {
  const profile = entry.iceProfile ?? defaultIceProfile(nativeIceClass(catalogActor(entry)));
  const changed = () => { entry.iceProfile = profile; };
  const attack = iceFieldset(host, "Black ICE attack", "net-catalog-details net-ice-fields");
  iceSelect(attack, "Attack class", iceClasses, profile.target, value => { profile.target = value; changed(); redraw(); });
  const damage = input(profile.damage, value => { profile.damage = value; changed(); });
  damage.placeholder = "e.g. 2d6";
  labelled(attack, profile.target === "program" ? "REZ damage" : "Brain damage", damage);
  if (profile.target === "program") iceCheckbox(attack, "Destroy the target at 0 REZ", profile.destroyAtZero, checked => {
    profile.destroyAtZero = checked;
    changed();
  });
  profile.effects.forEach((effect, index) => {
    const card = iceFieldset(host, iceEffects[effect.kind], "net-catalog-details net-ice-fields");
    iceEffectFields(card, effect, redraw);
    const remove = command(card, "Remove effect", () => { profile.effects.splice(index, 1); changed(); redraw(); });
    remove.setAttribute("aria-label", "Remove " + iceEffects[effect.kind]);
  });
  const add = iceSelect<IceEffectKind | "">(host, "Add effect", {"": "Choose an effect", ...iceEffects}, "", value => {
    if (!value) return;
    profile.effects.push(newIceEffect(value));
    changed();
    redraw();
  });
  add.options[0]!.disabled = true;
}

export function artwork(override: string | undefined, fallback: string, set: (value: string | undefined) => void, placement = false, label?: string, type: "image" | "imagevideo" = "imagevideo") {
  const wrap = document.createElement("div");
  wrap.className = "net-catalog-art";
  let selected = override ?? fallback;
  let image = tokenArtwork(selected);
  const choose = command(wrap, "", () => {
    const picker = new (foundry.applications.apps.FilePicker.implementation ?? foundry.applications.apps.FilePicker)({
      type, current: selected, callback: path => { if (path) update(path); },
    });
    void picker.render({force: true}).catch(error => ui.notifications?.error(String(error.message ?? error)));
  });
  choose.className = "net-catalog-thumbnail";
  choose.title = label ?? (placement ? "Choose artwork for this object" : "Choose artwork");
  choose.setAttribute("aria-label", choose.title);
  const pencil = document.createElement("i");
  pencil.className = "fa-solid fa-pen";
  pencil.setAttribute("aria-hidden", "true");
  choose.append(image, pencil);
  const reset = command(wrap, "", () => { update(undefined); choose.focus(); });
  reset.className = "net-catalog-reset";
  reset.title = placement ? "Use catalog artwork" : "Restore default artwork";
  reset.setAttribute("aria-label", reset.title);
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-rotate-left";
  icon.setAttribute("aria-hidden", "true");
  reset.append(icon);
  reset.hidden = !override || (!placement && override === fallback);
  function update(value: string | undefined) {
    selected = value ?? fallback;
    set(value);
    const next = tokenArtwork(selected);
    image.replaceWith(next);
    image = next;
    reset.hidden = !value || (!placement && value === fallback);
  }
  return wrap;
}

function itemTypeControls(host: HTMLElement, entry: CatalogEntry, redraw: () => void) {
  function picker(label: string, options: Record<string, string>, current?: CustomTemplate) {
    const select = document.createElement("select");
    if (!current) select.add(new Option("Choose a type", ""));
    for (const [value, text] of Object.entries(options)) select.add(new Option(text, value));
    select.value = current ?? "";
    if (!current) select.options[0]!.disabled = true;
    labelled(host, label, select);
    select.addEventListener("change", () => {
      try {
        setCustomTemplate(entry, select.value as CustomTemplate);
      } catch (error) {
        select.value = current ?? "";
        ui.notifications?.error(error instanceof Error ? error.message : String(error));
        return;
      }
      redraw();
      host.querySelector<HTMLSelectElement>('[aria-label="' + label + '"]')?.focus();
    });
  }

  const architecture = entry.template !== undefined && Object.hasOwn(architectureTemplates, entry.template);
  picker("Item type", {architecture: "Architecture", blackice: "Black ICE", demon: "Demon"}, architecture ? "architecture" : entry.template);
  if (architecture) picker("Architecture kind", architectureTemplates, entry.template);
}

function valueControl(field: CatalogField, label = field.label) {
  let control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (field.choices) {
    const select = catalogChoiceInput(field, field.initial);
    select.addEventListener("change", () => { field.initial = select.value; });
    control = select;
  } else if (field.type === "multiline") {
    const textarea = document.createElement("textarea");
    textarea.rows = 2;
    textarea.value = String(field.initial);
    textarea.addEventListener("input", () => { field.initial = textarea.value; });
    control = textarea;
  } else {
    const edit = input(String(field.initial), value => { field.initial = value; }, field.type);
    if (field.type === "number") {
      if (field.min !== undefined) edit.min = String(field.min);
      if (field.max !== undefined) edit.max = String(field.max);
      edit.step = field.key === "dv" ? "1" : "any";
    }
    control = edit;
  }
  control.setAttribute("aria-label", label);
  return control;
}

function statTable(fields: CatalogField[]) {
  const table = document.createElement("table");
  table.className = "net-catalog-stats";
  table.setAttribute("aria-label", "Stats");
  const headings = table.createTHead().insertRow();
  const values = table.createTBody().insertRow();
  for (const field of fields) {
    const title = document.createElement("th");
    title.scope = "col";
    title.textContent = field.label;
    headings.append(title);
    values.insertCell().append(valueControl(field));
  }
  return table;
}

export function blackIceStats(actor: Actor, className: string) {
  const table = document.createElement("table");
  table.className = className;
  table.setAttribute("aria-label", "Black ICE stats");
  const headers = table.createTHead().insertRow();
  const values = table.createTBody().insertRow();
  for (const key of ["per", "spd", "atk", "def", "rez"]) {
    const title = document.createElement("th");
    title.scope = "col";
    title.textContent = key.toUpperCase();
    headers.append(title);
    const path = "system.stats." + key;
    const raw = foundry.utils.getProperty(actor, path);
    const value = foundry.utils.getProperty(actor, path + ".value") ??
      (typeof raw === "number" ? raw : undefined);
    const max = foundry.utils.getProperty(actor, path + ".max");
    values.insertCell().textContent = value == null ? "—" : key === "rez" && max != null && value !== max
      ? value + " / " + max : String(value);
  }
  return table;
}

function customProperties(host: HTMLElement, entry: CatalogEntry, savedFields: Set<string>, redraw: () => void) {
  const fields = entry.fields.filter(field => field.key.startsWith("attr-"));
  if (fields.length) {
    const table = document.createElement("table");
    table.className = "net-catalog-custom-fields";
    table.setAttribute("aria-label", "Custom properties");
    const headings = table.createTHead().insertRow();
    for (const title of ["Property", "Type", "Set on", ""]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = title;
      headings.append(cell);
    }
    const body = table.createTBody();
    for (const field of fields) {
      const row = body.insertRow();
      row.setAttribute("aria-label", field.label);
      const name = input(field.label, value => {
        field.label = value;
        row.setAttribute("aria-label", value || "Property");
      });
      name.setAttribute("aria-label", "Property name");
      row.insertCell().append(name);
      const type = document.createElement("select");
      for (const [value, text] of [["text", "Text"], ["number", "Number"], ["multiline", "Long text"]])
        type.add(new Option(text, value));
      type.value = field.type;
      type.disabled = savedFields.has(entry.id + "/" + field.key);
      type.setAttribute("aria-label", "Type");
      type.addEventListener("change", () => {
        field.type = type.value as CatalogField["type"];
        field.initial = "";
        redraw();
      });
      row.insertCell().append(type);
      const scope = document.createElement("select");
      scope.add(new Option("Placed object", "instance"));
      scope.add(new Option("Catalog type", "type"));
      scope.value = field.instanceOnly ? "instance" : "type";
      scope.setAttribute("aria-label", "Set on");
      scope.addEventListener("change", () => {
        field.instanceOnly = scope.value === "instance";
        redraw();
      });
      row.insertCell().append(scope);
      const actions = row.insertCell();
      if (!type.disabled) {
        const remove = command(actions, "×", () => {
          entry.fields = entry.fields.filter(property => property !== field);
          redraw();
        });
        remove.title = "Remove property";
        remove.setAttribute("aria-label", remove.title);
      }
      if (!field.instanceOnly) {
        const valueCell = body.insertRow().insertCell();
        valueCell.colSpan = 4;
        labelled(valueCell, "Fixed value", valueControl(field, "Fixed value"));
      }
    }
    host.append(table);
  }
  command(host, "Add property", () => { entry.fields.push(customField()); redraw(); }).className = "net-catalog-add-property";
}

export function objectPanel(changed:()=>void) {
  if (!game.user?.isGM) throw Error("Only a GM can edit the object catalog.");
  const entries = objectCatalog();
  let original = catalogRevision();
  const savedFields = new Set(entries.flatMap(entry => entry.fields.map(field => entry.id + "/" + field.key)));
  let markerArt = rootArtwork();
  let selection = entries[0]!.id;

  type Folder = CatalogEntry["group"];
  const groups: Folder[] = ["Architecture", "Demon", "Black ICE", "Custom"];
  const expanded = new Set<Folder>([entries[0]!.group]);

  const snapshot=()=>JSON.stringify([entries,markerArt]);
  let saved=snapshot();
  function draw(host: HTMLElement) {
    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", "Catalog objects");
    const filter = document.createElement("label");
    filter.className = "pnt-reference-search";
    filter.innerHTML = '<i class="fas fa-search" aria-hidden="true"></i><input type="search" aria-label="Search NET Objects" placeholder="Search objects">';
    const search = filter.querySelector("input")!;
    const noMatches = document.createElement("p");
    noMatches.setAttribute("role", "status");
    noMatches.textContent = "No matching objects";
    noMatches.hidden = true;
    const tree = document.createElement("div");
    tree.className = "net-catalog-folders";
    nav.append(filter, tree, noMatches);

    function filterObjects() {
      const query = search.value.trim().toLowerCase();
      let matched = false;
      for (const folder of tree.querySelectorAll("details")) {
        const group = folder.dataset.group as Folder;
        let found = false;
        for (const button of folder.querySelectorAll("button")) {
          button.hidden = !`${group} ${button.textContent}`.toLowerCase().includes(query);
          if (!button.hidden) found = true;
        }
        folder.hidden = !!query && !found;
        folder.open = query ? found : expanded.has(group);
        if (found) matched = true;
      }
      noMatches.hidden = !query || matched;
    }
    search.oninput = filterObjects;
    const pane = document.createElement("section");
    pane.className = "net-catalog-properties";
    pane.setAttribute("aria-label", "Selected object");
    host.replaceChildren(nav, pane);

    const rows = new Map<string, HTMLButtonElement>();
    function select(id: string) {
      rows.get(selection)?.removeAttribute("aria-current");
      selection = id;
      const row = rows.get(id)!;
      row.setAttribute("aria-current", "true");
      drawProperties(pane, row);
      pane.scrollTop = 0;
    }
    function addRow(folder: HTMLDetailsElement, id: string, label: string) {
      const row = command(folder, label, () => select(id));
      rows.set(id, row);
    }

    for (const group of groups) {
      const folder = document.createElement("details");
      folder.dataset.group = group;
      const summary = document.createElement("summary");
      summary.textContent = group === "Architecture" ? "Arch" : group;
      folder.append(summary);
      folder.open = expanded.has(group);
      folder.addEventListener("toggle", () => {
        if (!folder.isConnected || search.value.trim()) return;
        if (folder.open) expanded.add(group);
        else expanded.delete(group);
      });
      tree.append(folder);
      for (const entry of entries) {
        // Keep legacy ICE overrides in the save data without offering the generic entry.
        if (entry.group === group && entry.id !== "blackice") addRow(folder, entry.id, entry.label);
      }
      if (group === "Architecture") addRow(folder, "root", "Root marker");
      if (group === "Custom") {
        const empty = document.createElement("p");
        empty.textContent = "No custom objects";
        if (!entries.some(entry => entry.group === group)) folder.append(empty);
        command(nav, "Add custom object", () => {
          search.value = "";
          filterObjects();
          const entry = customEntry();
          entries.push(entry);
          empty.remove();
          folder.open = true;
          addRow(folder, entry.id, entry.label);
          select(entry.id);
          rows.get(entry.id)!.scrollIntoView({block: "nearest"});
          pane.querySelector<HTMLInputElement>('[aria-label="Type label"]')?.select();
        });
      }
    }
    select(selection);
  }

  function drawProperties(host: HTMLElement, row: HTMLButtonElement) {
    host.replaceChildren();
    const redraw = () => drawProperties(host, row);
    const top = document.createElement("div");
    top.className = "net-catalog-identity";
    const identity = document.createElement("div");
    identity.className = "net-catalog-identity-fields";
    host.append(top);
    if (selection === "root") {
      const name = document.createElement("strong");
      name.textContent = "Root marker";
      top.append(artwork(markerArt, ROOT_ART, value => { markerArt = value ?? ROOT_ART; changed(); }), name);
      return;
    }
    const entry = entries.find(value => value.id === selection)!;
    const base = DEFAULT_OBJECTS.find(value => value.id === entry.id);
    const fallback = base?.art ?? CUSTOM_ART;
    if (isIceEntry(entry)) {
      const actor = catalogActor(entry);
      const portrait = document.createElement("img");
      portrait.width = portrait.height = 64;
      portrait.alt = "Black ICE actor portrait";
      portrait.src = actor?.img || CUSTOM_ART;
      top.append(portrait, identity);
      const select = document.createElement("select");
      select.add(new Option(entry.id.startsWith("ice-") ? "Use bundled Black ICE actor" : "Choose a world Black ICE actor", ""));
      for (const actor of (game.actors?.filter(actor => String(actor.type) === "blackIce") ?? []).sort((a,b)=>a.name.localeCompare(b.name))) {
        select.add(new Option(actor.name,actor.uuid));
      }
      if (entry.actorUuid && !actor) select.add(new Option("Missing actor - choose a replacement",entry.actorUuid));
      select.value = entry.actorUuid ?? "";
      labelled(identity,"Black ICE actor",select);
      select.onchange = () => {
        entry.actorUuid = select.value || undefined;
        changed();
        redraw();
        host.querySelector<HTMLSelectElement>('[aria-label="Black ICE actor"]')?.focus({preventScroll:true});
      };
      if (actor) host.append(blackIceStats(actor, "net-catalog-stats"));
      const player = document.createElement("div");
      player.className = "net-catalog-identity net-player-ice-art";
      const label = document.createElement("span");
      label.textContent = "Player Rez Artwork";
      player.append(artwork(entry.playerArt, CUSTOM_ART, value => {
        entry.playerArt = value;
        changed();
      }, false, "Choose player rez artwork"), label);
      host.append(player);
    } else top.append(artwork(entry.art, fallback, value => { entry.art = value ?? fallback; changed(); }), identity);
    if (entry.group === "Custom") {
      labelled(identity, "Type label", input(entry.label, value => {
        entry.label = value;
        row.textContent = value || "Unnamed type";
      }));
      itemTypeControls(identity, entry, redraw);
    } else {
      const title = document.createElement("strong");
      title.textContent = entry.label;
      identity.append(title);
    }
    const fixed = entry.fields.filter(hasCatalogDefault);
    const stats = fixed.filter(field => field.stat);
    if (stats.length) host.append(statTable(stats));
    const details = document.createElement("div");
    details.className = "net-catalog-details";
    for (const field of fixed) {
      if (field.stat || field.key.startsWith("attr-")) continue;
      const parent = field.key === "class" ? identity : details;
      const label = field.key === "dv" ? "Default DV" : field.label;
      const line = labelled(parent, label, valueControl(field,label));
      if (field.type === "multiline") line.classList.add("net-catalog-wide");
    }
    if (details.childElementCount) host.append(details);
    if (entry.group === "Custom" && entry.template === "blackice") iceProfileEditor(host, entry, redraw);
    if (entry.group === "Custom") customProperties(host, entry, savedFields, redraw);
  }

  const element=document.createElement("div");
  element.className="standard-form net-catalog-entries";
  draw(element);
  element.addEventListener("input",changed);
  element.addEventListener("change",changed);
  element.addEventListener("click",changed);
  return {element,dirty:()=>snapshot()!==saved,validate:()=>true,async save(){
    await saveObjectCatalog(entries,markerArt,original);
    original=catalogRevision();
    saved=snapshot();
  }};
}
