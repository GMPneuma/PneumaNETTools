import {saveSetting} from "./gm-edits.js";
import { bundledActorId } from "./bundled-net-actors.js";
import {validateIceProfile, type IceAttackProfile} from "./ice-attack-profile.js";

export interface CatalogField {
  key: string;
  label: string;
  type: "text" | "number" | "multiline";
  initial: string | number;
  min?: number;
  max?: number;
  stat?: boolean;
  instanceOnly?: boolean;
  choices?: Record<string, string>;
}

export const architectureTemplates = {
  architecture: "General", password: "Password", file: "File", controlnode: "Control Node",
} as const;
export type CustomTemplate = keyof typeof architectureTemplates | "blackice" | "demon";

export interface CatalogEntry {
  id: string;
  label: string;
  art: string;
  group: "Architecture" | "Black ICE" | "Demon" | "Custom";
  fields: CatalogField[];
  actorUuid?: string;
  playerArt?: string;
  iceProfile?: IceAttackProfile;
  template?: CustomTemplate;
  templateDefaults?: Record<string, string | number>;
  native?: {content: string; blackice: string};
}

type CatalogData = {
  overrides: Record<string, {label?: string; art?: string; actorUuid?: string; playerArt?: string; defaults?: Record<string, string | number>}>;
  custom: CatalogEntry[];
  rootArt?: string;
};

declare global {
  interface SettingConfig {
    "pneuma-nettools.objectCatalog": CatalogData;
  }
}

const moduleId = "pneuma-nettools";
const key = "objectCatalog";
const floor = "CPR.netArchitecture.floor.options.";
const ice = "CPR.global.programClass.blackice";
const artPath = "systems/cyberpunk-red-core/tiles/netarch/WebP/";
export const ROOT_ART = artPath + "Root.webp";
export const CUSTOM_ART = "icons/svg/item-bag.svg";
const blank = (): CatalogData => ({overrides: {}, custom: []});
const placementName = () => instanceField("name", "Name");
const description = () => instanceField("description", "Description", "multiline");
const dv = (): CatalogField => ({...instanceField("dv", "DV", "number"), initial: 6, min: 4, max: 20});

function field(key: string, label: string, type: CatalogField["type"] = "text"): CatalogField {
  return {key, label, type, initial: "", ...(type === "number" ? {min: 0} : {})};
}

function instanceField(key: string, label: string, type: CatalogField["type"] = "text"): CatalogField {
  return {...field(key, label, type), instanceOnly: true};
}

function stat(key: string, label: string): CatalogField {
  return {...field(key, label, "number"), stat: true};
}

function coreObject(id: string, label: string, image: string, details: CatalogField[] = []): CatalogEntry {
  return {id, label, art: artPath + image + ".webp", group: "Architecture",
    fields: [placementName(), dv(), ...details],
    native: {content: floor + id, blackice: "--"}};
}

export function catalogChoiceInput(field: CatalogField, value: string | number): HTMLSelectElement {
  const select = document.createElement("select");
  const choices = field.choices ?? {};
  if (field.key !== "playerMovement") select.add(new Option("Unspecified", ""));
  for (const [key, label] of Object.entries(choices)) select.add(new Option(label, key));
  const current = String(value);
  if (current && !Object.hasOwn(choices, current)) select.add(new Option(current + " (saved)", current));
  select.value = current;
  return select;
}

const iceFields = [placementName()];
export function isIceEntry(entry: CatalogEntry) {
  return entry.group === "Black ICE" || entry.template === "blackice";
}

export function catalogActor(entry: CatalogEntry) {
  if (entry.actorUuid) {
    const actor=game.actors?.get?.(entry.actorUuid.split(".")[1]!) ?? game.actors?.find(row=>row.uuid===entry.actorUuid);
    return actor?.uuid===entry.actorUuid && String(actor.type)==="blackIce" ? actor : undefined;
  }
  if (entry.id.startsWith("ice-")) return bundledBlackIceActors().get(entry.id);
}

function bundledBlackIceActors(byUuid?:Map<string,Actor>) {
  const actors = new Map<string, Actor>();
  for (const actor of game.actors ?? []) {
    if (String(actor.type)!=="blackIce") continue;
    byUuid?.set(actor.uuid,actor);
    const id = bundledActorId(actor);
    if (id?.startsWith("ice-")) actors.set(id, actor);
  }
  return actors;
}

export function catalogEntryForToken(token: TokenDocument) {
  const type = String(token.actor?.type).toLowerCase();
  const name = token.name.trim().toLowerCase();
  const matches = objectCatalog().filter(entry=>{
    if (entry.id === "blackice") return false;
    if (isIceEntry(entry)) return !!token.actorId && !!entry.actorUuid && catalogActor(entry)?.id===token.actorId;
    return (type==="container" || type==="demon") &&
      (entry.label.toLowerCase()===name || (entry.art!==CUSTOM_ART && entry.art===token.texture.src));
  });
  return matches.find(entry=>entry.label.toLowerCase()===name) ?? (matches.length===1 ? matches[0] : undefined);
}
const demonFields: CatalogField[] = [
  placementName(), stat("interface", "Interface"), stat("actions", "NET Actions"),
  stat("combatNumber", "Combat Number"), stat("maxRez", "REZ"),
];

function creatureFields(fields: CatalogField[], generic: boolean): CatalogField[] {
  return generic ? fields.map(field => ({...field, instanceOnly: true})) : fields;
}

function blackIce(name: string): CatalogEntry {
  const generic = name === "Black ICE";
  const id = name.toLowerCase();
  return {id: generic ? "blackice" : "ice-" + id, label: name, art: artPath + (generic ? "BlackIce" : name) + ".webp",
    group: "Black ICE", fields: creatureFields(iceFields, generic),
    native: {content: ice, blackice: generic ? "--" : floor + "blackIce." + id}};
}

export const DEFAULT_OBJECTS: CatalogEntry[] = [
  coreObject("password", "Password", "Password"),
  coreObject("file", "File", "File", [instanceField("journalPageUuid","Link to Journal Page")]),
  coreObject("controlnode", "Control Node", "ControlNode", [
    instanceField("tokenUuid", "Link to Token"),
    {...instanceField("playerMovement","Player Movement"), choices:{fixed:"Fixed",rotate:"Rotate Only",unrestricted:"Unrestricted"}},
  ]),
  ...["Black ICE", "Asp", "Dragon", "Giant", "Hellhound", "Killer", "Kraken", "Liche", "Raven", "Sabertooth", "Scorpion", "Skunk", "Wisp"].map(blackIce),
  ...["Gremlin","Shade","Typhoid Mary","Watcher"].map(name=>{
    const kind=name.toLowerCase().replaceAll(" ","-");
    // CPR restricts native floor choices. Store expansion ICE in NET Tools layout slots.
    const entry:CatalogEntry={id:"ice-"+kind,label:name,art:artPath+"BlackIce.webp",
      group:"Black ICE",fields:creatureFields(iceFields,false)};
    if (kind==="typhoid-mary") entry.fields=[...entry.fields,{
      ...instanceField("disguise","Black ICE disguise"),
      choices:Object.fromEntries(["Asp","Dragon","Giant","Gremlin","Hellhound","Killer","Kraken","Liche","Raven","Sabertooth","Scorpion","Shade","Skunk","Watcher","Wisp"]
        .map(label=>["ice-"+label.toLowerCase(),label])),
    }];
    return entry;
  }),
  ...["Demon", "Balron", "Efreet", "Imp"].map((name): CatalogEntry => ({
    id: name === "Demon" ? "demon" : "demon-" + name.toLowerCase(), label: name,
    art: artPath + name + ".webp", group: "Demon", fields: creatureFields(demonFields, name === "Demon"),
  })),
];

function stored(): CatalogData {
  return typeof game === "undefined" ? blank() : game.settings?.get(moduleId, key) ?? blank();
}

export function playerIceArtwork(programName: string, actorId?: string | null) {
  const data=stored();
  const normalize=(name:string)=>name.trim().toLowerCase().replace(/\.+$/,"");
  const name=normalize(programName);
  const stock=data.overrides["ice-"+name]?.playerArt;
  if (stock) return stock;
  const custom=data.custom.filter(entry=>isIceEntry(entry) && entry.playerArt);
  if (actorId) {
    const uuid="Actor."+actorId;
    const actorArt=custom.find(entry=>entry.actorUuid===uuid)?.playerArt ??
      Object.values(data.overrides).find(entry=>entry.actorUuid===uuid && entry.playerArt)?.playerArt;
    if (actorArt) return actorArt;
  }
  return custom.find(entry=>normalize(entry.label)===name)?.playerArt;
}

export function customIceProfile(kind: string) {
  return stored().custom.find(entry => entry.id === kind && entry.template === "blackice")?.iceProfile;
}

export function registerObjectCatalog(): void {
  game.settings!.register(moduleId, key, {
    scope: "world", config: false, type: Object, default: blank(),
  });
}

export function hasCatalogDefault(field: CatalogField) {
  return !field.instanceOnly || field.key === "dv";
}

function withDefaults(fields: CatalogField[], defaults?: Record<string, string | number>): CatalogField[] {
  return fields.map(field => {
    const saved = hasCatalogDefault(field) ? defaults?.[field.key] : undefined;
    const initial = field.key === "dv" && saved === "" ? field.initial : saved ?? field.initial;
    return {...field, initial};
  });
}

export function passwordKinds() {
  return new Set(["password",...stored().custom.filter(entry=>entry.template==="password").map(entry=>entry.id)]);
}

export function objectCatalog(artwork=true): CatalogEntry[] {
  const data = stored();
  const byUuid=new Map<string,Actor>();
  const bundled = !artwork || typeof game === "undefined" ? undefined : bundledBlackIceActors(byUuid);
  const entries = structuredClone([
    ...DEFAULT_OBJECTS.map(entry => {
      const change = data.overrides[entry.id];
      return {...entry, actorUuid:change?.actorUuid ?? bundled?.get(entry.id)?.uuid, playerArt:change?.playerArt, label: change?.label ?? entry.label, art: change?.art ?? entry.art,
        fields: withDefaults(entry.fields, change?.defaults)};
    }),
    ...data.custom,
  ]);
  for (const entry of entries) {
    if (artwork && isIceEntry(entry)) entry.art = byUuid.get(entry.actorUuid ?? "")?.img || CUSTOM_ART;
    if (entry.group !== "Custom") continue;
    // Unscoped custom fields in older worlds contained editable placement values.
    for (const field of entry.fields) {
      if (field.key.startsWith("attr-") && field.instanceOnly !== false) {
        field.instanceOnly = true;
        field.initial = "";
      }
    }
    if (entry.template) {
      setCustomTemplate(entry, entry.template);
      continue;
    }
    // Legacy custom objects predate the template selector and kept notes in the fields array.
    const notes = entry.fields.find(field => field.key === "description");
    if (notes && notes.initial !== "") (entry.templateDefaults ??= {}).description = notes.initial;
    entry.fields = [placementName(), description(), ...entry.fields.filter(field => field.key.startsWith("attr-"))];
  }
  return entries;
}

export function rootArtwork(): string { return stored().rootArt || ROOT_ART; }

export function catalogRevision(): string { return JSON.stringify(stored()); }

function templateFields(template: CustomTemplate): CatalogField[] {
  if (template === "architecture") return [placementName(), dv()];
  if (template === "blackice") return iceFields;
  if (template === "demon") return demonFields;
  if (!Object.hasOwn(architectureTemplates, template))
    throw Error("Choose a valid item type.");
  return DEFAULT_OBJECTS.find(entry => entry.id === template)!.fields;
}

function templateDefaults(entry: CatalogEntry): Record<string, string | number> {
  const defaults = {...entry.templateDefaults};
  const schema = entry.template ? templateFields(entry.template) : [description()];
  for (const field of schema) {
    if (!hasCatalogDefault(field)) continue;
    const current = entry.fields.find(value => value.key === field.key);
    if (!current) continue;
    const value = fieldDefault({...field, initial: current.initial});
    if (value === field.initial) delete defaults[field.key];
    else defaults[field.key] = value;
  }
  return defaults;
}

export function setCustomTemplate(entry: CatalogEntry, template: CustomTemplate) {
  if (entry.group !== "Custom") throw Error("Choose a custom object.");
  const schema = templateFields(template);
  const defaults = templateDefaults(entry);
  const extra = entry.fields.filter(field => field.key.startsWith("attr-"));
  entry.fields = [...withDefaults(schema, defaults), ...extra];
  entry.template = template;
  entry.templateDefaults = defaults;
}

export function customEntry(): CatalogEntry {
  const entry: CatalogEntry = {id: "custom-" + foundry.utils.randomID(), label: "New object", art: CUSTOM_ART, group: "Custom", fields: []};
  setCustomTemplate(entry, "architecture");
  return entry;
}

export function customField(): CatalogField {
  return {key: "attr-" + foundry.utils.randomID(), label: "New property", type: "text", initial: "", instanceOnly: true};
}

function fieldDefault(field: CatalogField): string | number {
  if (field.key === "dv" && field.initial === "") return 6;
  if (field.type !== "number" || field.initial === "") return String(field.initial);
  const value = Number(field.initial);
  if (!Number.isFinite(value) || (field.min !== undefined && value < field.min)
    || (field.max !== undefined && value > field.max) || (field.key === "dv" && !Number.isInteger(value)))
    throw Error("Enter a valid numeric default for " + field.label + ".");
  return value;
}

export async function saveObjectCatalog(entries: CatalogEntry[], rootArt: string, revision: string) {
  if (!game.user?.isGM) throw Error("Only a GM can change the NET object catalog.");
  if (catalogRevision() !== revision) throw Error("Another GM changed the catalog. Reopen it to use those changes.");

  const previous = stored();
  const bundled = bundledBlackIceActors();
  const next = blank();
  if (rootArt.trim() && rootArt.trim() !== ROOT_ART) next.rootArt = rootArt.trim();
  const ids = new Set<string>();
  for (const entry of entries) {
    const label = entry.label.trim();
    if (!label) throw Error("Enter a name for every object.");
    if (ids.has(entry.id)) throw Error("Duplicate catalog ID.");
    ids.add(entry.id);
    const base = DEFAULT_OBJECTS.find(value => value.id === entry.id);
    const art = entry.art.trim() || base?.art || CUSTOM_ART;
    const playerArt=isIceEntry(entry) ? entry.playerArt?.trim() : undefined;
    if (base) {
      const override: CatalogData["overrides"][string] = {};
      if (label !== base.label) override.label = label;
      if (isIceEntry(entry) && entry.actorUuid && entry.actorUuid !== bundled.get(base.id)?.uuid)
        override.actorUuid = entry.actorUuid;
      if (playerArt) override.playerArt = playerArt;
      if (!isIceEntry(entry) && art !== base.art) override.art = art;
      // Older catalogs can contain retired or placement-specific defaults. Keep them in storage
      // while updating only the defaults this editor owns.
      const defaults = {...previous.overrides[base.id]?.defaults};
      for (const field of base.fields) {
        if (!hasCatalogDefault(field)) continue;
        const edited = entry.fields.find(value => value.key === field.key);
        if (!edited) continue;
        const initial = fieldDefault({...field, initial: edited.initial});
        if (initial === field.initial) delete defaults[field.key];
        else defaults[field.key] = initial;
      }
      if (Object.keys(defaults).length) override.defaults = defaults;
      if (Object.keys(override).length) next.overrides[base.id] = override;
      continue;
    }
    if (!/^custom-[A-Za-z0-9]+$/.test(entry.id)) throw Error("Invalid custom object ID.");
    const schema = entry.template ? templateFields(entry.template) : [placementName()];
    const previousFields = previous.custom.find(stored => stored.id === entry.id)?.fields;
    const keys = new Set<string>();
    const fields: CatalogField[] = [];
    for (const field of entry.fields) {
      if (keys.has(field.key)) throw Error("Invalid property ID.");
      keys.add(field.key);
      if (schema.some(standard => standard.key === field.key)) continue;
      if (!(field.key === "description" || /^attr-[A-Za-z0-9]+$/.test(field.key))) throw Error("Invalid property ID.");
      const fieldLabel = field.label.trim();
      if (!fieldLabel) throw Error("Enter a property name for " + label + ".");
      if (!["text", "number", "multiline"].includes(field.type)) throw Error("Choose a valid property type.");
      if (field.key === "description") {
        fields.push({...description(), initial: entry.templateDefaults?.description ?? ""});
        continue;
      }
      const instanceOnly = field.instanceOnly !== false;
      const initial = instanceOnly
        ? previousFields?.find(stored => stored.key === field.key)?.initial ?? ""
        : fieldDefault(field);
      fields.push({key: field.key, label: fieldLabel, type: field.type, initial, instanceOnly});
    }
    const custom: CatalogEntry = {id: entry.id, label, art:isIceEntry(entry) ? CUSTOM_ART : art, ...(isIceEntry(entry) && entry.actorUuid ? {actorUuid:entry.actorUuid} : {}), group: "Custom", fields};
    if (playerArt) custom.playerArt = playerArt;
    if (entry.template) {
      custom.template = entry.template;
      custom.templateDefaults = templateDefaults(entry);
      if (entry.template === "blackice" && entry.iceProfile) custom.iceProfile = validateIceProfile(entry.iceProfile);
    }
    next.custom.push(custom);
  }
  return saveSetting(key,next,JSON.stringify(game.settings!.get(moduleId,key)));
}
