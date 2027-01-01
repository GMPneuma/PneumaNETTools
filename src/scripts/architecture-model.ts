import { entranceSides, resolveBackground, type EntranceSide, type SceneBackground } from "./architecture-backgrounds.js";
import { objectCatalog, type CatalogEntry } from "./architecture-catalog.js";
import { isAP } from "./netarch/model.js";

const layoutPath = "flags.pneuma-nettools.architecture";
const branches = "abcdefgh";

import { isNetworkColor, type Network } from "./network.js";

interface NativeRow {
  index: number;
  floor: string;
  branch: string | null;
  content: string;
  blackice: string;
  description: string;
  dv: string;
  [field: string]: unknown;
}

export interface FloorObject {
  id: string;
  kind: string;
  dv: string;
  description: string;
  blackice: string;
  properties: Record<string, string | number>;
  native?: NativeRow;
}
export interface ArchFloor {
  id: string;
  parentId: string | null;
  depth: number;
  branch: string;
  objects: FloorObject[];
}

export interface DemonPlacement {actorUuid:string; floorId:string}
export interface ArchDraft {
  network:Network;
  ownerActorIds: string[];
  demons: DemonPlacement[];
  name: string;
  img: Item["img"];
  originalItem: Pick<Item,"name" | "img">;
  background?: SceneBackground;
  rootArt?: string;
  gridColor?: string;
  entranceSide?: EntranceSide;
  floors: ArchFloor[];
  rootId: string | null;
  revision: string;
}

// Scene tokens and their action targets must describe the same build. Keep native
// rows and private descriptions off the scene, and leave network branding live.
export function buildLayout(source:string,draft:ArchDraft) {
  const {background:bg,rootArt,gridColor,entranceSide,ownerActorIds,rootId}=draft;
  const addresses=new Map(draft.floors.map(f=>[f.id,address(f.depth,f.branch)]));
  const settings=JSON.stringify([bg?.src,bg?.id,bg?.entranceSide,bg?.gridColor,bg?.floorColor,bg?.edgeMargin,
    rootArt || null,gridColor,entranceSide ?? "left",draft.demons.map(d=>[d.actorUuid,addresses.get(d.floorId)])]);
  const floors=draft.floors.map(({id,parentId,depth,branch,objects})=>({
    id,parentId,depth,branch,objects:objects.map(({id,kind,dv,blackice,properties})=>({
      id,kind,dv,blackice,properties:{...properties}
    }))
  }));
  return {source,settings,ownerActorIds:[...ownerActorIds],rootId,floors};
}

type BuiltLayout=ReturnType<typeof buildLayout>;
export function builtLayout(scene:Scene,source:string|undefined) {
  const layout=foundry.utils.getProperty(scene,"flags.pneuma-nettools.builtLayout") as BuiltLayout|undefined;
  return layout && layout.source===source ? layout : undefined;
}

// Native imports have temporary IDs until first saved. Compare addresses and slots.
function layoutKey(layout:BuiltLayout) {
  const addresses=new Map(layout.floors.map(f=>[f.id,address(f.depth,f.branch)]));
  return JSON.stringify([layout.settings,layout.ownerActorIds,layout.rootId && addresses.get(layout.rootId),
    layout.floors.map(f=>[addresses.get(f.id),f.parentId && addresses.get(f.parentId),
      f.objects.map(o=>[o.kind,o.dv,o.blackice,Object.entries(o.properties).sort()])])]);
}

export function needsRebuild(scene:Scene,item:Item,draft=readArchitecture(item)) {
  const built=builtLayout(scene,item.uuid);
  return !built || layoutKey(built)!==layoutKey(buildLayout(item.uuid,draft));
}

export function newFloorObject(entry: CatalogEntry): FloorObject {
  return {
    id: foundry.utils.randomID(), kind: entry.id, dv: String(entry.fields.find(field => field.key === "dv")?.initial || "N/A"),
    description: "", blackice: entry.native?.blackice ?? "--",
    properties: (entry.template ?? entry.id) === "controlnode" ? {playerMovement:"rotate"} : {},
  };
}

interface NativeSlot {
  id: string;
  index: number;
  signature: string;
  properties: FloorObject["properties"];
}
type ExtraSlot = Omit<FloorObject, "native">;
type SavedSlot = NativeSlot | ExtraSlot;
interface SavedFloor extends Omit<ArchFloor, "objects"> {
  slots: SavedSlot[];
}
interface Layout {
  network?:Network;
  ownerActorIds?: string[];
  demons?: DemonPlacement[];
  background?: SceneBackground;
  rootArt?: string;
  gridColor?: string | null;
  entranceSide?: EntranceSide | null;
  version: 1 | 2;
  rootId: string | null;
  floors: SavedFloor[];
}

function freshId() {
  return foundry.utils.randomID();
}
function address(depth: number, branch: string) {
  return depth + branch;
}
function compare(a: ArchFloor, b: ArchFloor) {
  return a.depth - b.depth || a.branch.localeCompare(b.branch);
}
function fail(message: string): never {
  throw new Error(message);
}
function snapshot(item: Item) {
  if (String(item.type) !== "netarch") fail("Choose a native NET Architecture item.");
  const rows = (foundry.utils.getProperty(item, "system.floors") ?? []) as NativeRow[];
  const layout = foundry.utils.getProperty(item, layoutPath) as Layout | undefined;
  if (!Array.isArray(rows) || (layout && (![1, 2].includes(layout.version) || !Array.isArray(layout.floors)))) {
    fail("This NET Architecture uses an unsupported layout. The item has not been edited.");
  }
  return { rows, layout, revision: JSON.stringify([rows, layout ?? null]) };
}

// Native rows have an order index but no persistent ID. Keep a short signature so moving two
// rows up/down in the native sheet (which swaps their indices) preserves each object's extensions.
function signature(row: NativeRow) {
  const words = JSON.stringify([row.content, row.blackice, row.dv, row.description]);
  let hash = 2166136261;
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

function nativeKind(row: NativeRow, catalog: CatalogEntry[]) {
  const entries = catalog.filter((entry) => entry.native?.content === row.content);
  return (
    (
      entries.find((entry) => entry.native!.blackice === row.blackice) ??
      (row.content !== "CPR.global.programClass.blackice" ? entries[0] : undefined)
    )?.id ?? "native-unknown"
  );
}

interface SourceObject {
  row: NativeRow;
  depth: number;
  branch: string;
  address: string;
  signature: string;
  match?: { floor: SavedFloor; slot: NativeSlot };
}

function matchSources(rows: NativeRow[], saved: SavedFloor[]) {
  const sources: SourceObject[] = [...rows]
    .sort((a, b) => a.index - b.index)
    .map((row) => {
      const depth = Number(row.floor),
        branch = row.branch || "a";
      return { row, depth, branch, address: address(depth, branch), signature: signature(row) };
    });
  const available = saved.flatMap((floor) =>
    floor.slots.flatMap((slot) => ("index" in slot ? [{ floor, slot }] : [])),
  );
  type Matcher = (source: SourceObject, match: (typeof available)[number]) => boolean;
  const sameAddress: Matcher = (source, match) =>
    source.address === address(match.floor.depth, match.floor.branch);
  const passes: Matcher[] = [
    (s, m) => sameAddress(s, m) && s.row.index === m.slot.index && s.signature === m.slot.signature,
    (s, m) => sameAddress(s, m) && s.signature === m.slot.signature,
    (s, m) => sameAddress(s, m) && s.row.index === m.slot.index,
    (s, m) => s.row.index === m.slot.index && s.signature === m.slot.signature,
    (s, m) => s.row.index === m.slot.index,
  ];
  for (const matches of passes)
    for (const source of sources) {
      if (source.match) continue;
      const i = available.findIndex((match) => matches(source, match));
      if (i >= 0) source.match = available.splice(i, 1)[0];
    }
  return sources;
}

// Native data records floor addresses. For an imported fork with no explicit parent, use the
// nearest preceding floor on this lane; a new lane starts at the nearest preceding depth.
function inferParent(floor: ArchFloor, floors: ArchFloor[]) {
  const previous = floors
    .filter((other) => other.depth < floor.depth)
    .sort(
      (a, b) =>
        b.depth - a.depth ||
        Math.abs(a.branch.charCodeAt(0) - floor.branch.charCodeAt(0)) -
          Math.abs(b.branch.charCodeAt(0) - floor.branch.charCodeAt(0)) ||
        a.branch.localeCompare(b.branch),
    );
  return (previous.find((other) => other.branch === floor.branch) ?? previous[0])?.id ?? null;
}

export function readArchitecture(item: Item): ArchDraft {
  const { rows, layout, revision } = snapshot(item);
  const saved = layout?.floors ?? [];
  const sources = matchSources(rows, saved);
  const coordinates = new Set(sources.map((s) => s.address));
  const savedAddresses = new Set(saved.map((f) => address(f.depth, f.branch)));
  const map = new Map<string, ArchFloor>();
  for (const old of saved) {
    let { depth, branch } = old;
    const key = address(depth, branch);
    if (!coordinates.has(key)) {
      const moved = sources.filter((source) => source.match?.floor === old);
      const first = moved[0];
      if (
        first &&
        moved.every((s) => s.address === first.address) &&
        !savedAddresses.has(first.address) &&
        !map.has(first.address)
      ) {
        depth = first.depth;
        branch = first.branch;
      } else if (old.slots.length && old.slots.every((slot) => "index" in slot)) continue;
    }
    map.set(address(depth, branch), { id: old.id, parentId: old.parentId, depth, branch, objects: [] });
  }
  const catalog = objectCatalog();
  for (const source of sources) {
    const { row, match } = source;
    let floor = map.get(source.address);
    if (!floor) {
      floor = { id: freshId(), parentId: null, depth: source.depth, branch: source.branch, objects: [] };
      map.set(source.address, floor);
    }
    floor.objects.push({
      id: match?.slot.id ?? freshId(),
      kind: nativeKind(row, catalog),
      dv: row.dv ?? "N/A",
      blackice: row.blackice ?? "--",
      description: row.description ?? "",
      properties: structuredClone(match?.slot.properties ?? {}),
      native: structuredClone(row),
    });
  }
  const floors = [...map.values()].sort(compare);
  for (const floor of floors) {
    const old = saved.find((candidate) => candidate.id === floor.id);
    const presentIds = new Set(floor.objects.map((object) => object.id));
    const remaining = old?.slots.filter((slot) => !("index" in slot) || presentIds.has(slot.id));
    remaining?.forEach((slot, i) => {
      if (!("index" in slot)) floor.objects.splice(i, 0, structuredClone(slot));
    });
    // In the first layout, a File could have a separate contents field and a native description.
    // Promote contents on the draft once, so clearing the saved description remains an explicit edit.
    if (layout?.version === 1) {
      for (const object of floor.objects) {
        const contents = object.properties.contents;
        if (!object.description && typeof contents === "string" && contents &&
          (object.kind === "file" || catalog.find((entry) => entry.id === object.kind)?.template === "file")) {
          object.description = contents;
        }
      }
    }
    if (!floor.parentId || !floors.some((other) => other.id === floor.parentId && other.depth < floor.depth))
      floor.parentId = inferParent(floor, floors);
  }
  if (!floors.length) floors.push({ id: freshId(), parentId: null, depth: 1, branch: "a", objects: [] });
  const draft: ArchDraft = { ownerActorIds:[...new Set(layout?.ownerActorIds ?? [])],
    network:{publicName:"",welcome:"",playlistId:"",keepPlaying:true,...layout?.network},
    demons:structuredClone(layout?.demons ?? []), entranceSide: entranceSides.find(side=>side===layout?.entranceSide) ?? "left", name:item.name, img:item.img, originalItem:{name:item.name,img:item.img}, ...(layout?.background ? {background:resolveBackground(layout.background)} : {}), ...(typeof layout?.rootArt === "string" ? {rootArt:layout.rootArt} : {}), ...(layout?.gridColor ? {gridColor:layout.gridColor} : {}), floors, rootId: layout?.rootId ?? null, revision };
  normalizeRoot(draft);
  return draft;
}

export function rootCandidates(draft: ArchDraft): ArchFloor[] {
  const deepest = Math.max(...draft.floors.map((floor) => floor.depth));
  return draft.floors.filter((floor) => floor.depth === deepest).sort(compare);
}
export function normalizeRoot(draft: ArchDraft) {
  const candidates = rootCandidates(draft);
  if (!candidates.some((floor) => floor.id === draft.rootId)) draft.rootId = candidates[0]?.id ?? null;
}

function validatePositions(floors: ArchFloor[]) {
  const ids = new Set<string>(),
    occupied = new Set<string>();
  for (const floor of floors) {
    if (!floor.id || ids.has(floor.id)) fail("Each floor needs a unique identity.");
    ids.add(floor.id);
    if (
      !Number.isInteger(floor.depth) ||
      floor.depth < 1 ||
      floor.depth > 18 ||
      !/^[a-h]$/.test(floor.branch)
    )
      fail("The native item supports floors 1–18 and branches A–H.");
    if (occupied.has(address(floor.depth, floor.branch)))
      fail("Two floors would occupy the same branch position.");
    occupied.add(address(floor.depth, floor.branch));
    if (floor.parentId && !floors.some((other) => other.id === floor.parentId && other.depth < floor.depth))
      fail("A floor must connect to an earlier floor.");
  }
}

function descendants(floors: ArchFloor[], startId: string) {
  const ids = new Set([startId]);
  for (const floor of [...floors].sort(compare))
    if (floor.parentId && ids.has(floor.parentId)) ids.add(floor.id);
  return ids;
}

export function addFloor(draft: ArchDraft, parentId: string | null, mode: "continue" | "branch"): ArchFloor {
  const parent = draft.floors.find((floor) => floor.id === parentId);
  if (parentId && !parent) fail("The selected floor no longer exists.");
  if (!parent && draft.floors.length) fail("Select the floor to extend.");
  let branch = parent?.branch ?? "a";
  if (mode === "branch") {
    const free = Array.from(branches).find(
      (letter) => !draft.floors.some((floor) => floor.branch === letter),
    );
    if (!free) fail("All eight native branch letters are in use.");
    branch = free;
  }
  const floor: ArchFloor = { id: freshId(), parentId, depth: (parent?.depth ?? 0) + 1, branch, objects: [] };
  const next = draft.floors.map((f) => ({ ...f }));
  const continuation = next.find((f) => f.parentId === parentId && f.branch === branch);
  if (continuation) {
    const shifted = descendants(next, continuation.id);
    for (const f of next) if (shifted.has(f.id)) f.depth++;
    continuation.parentId = floor.id;
  }
  next.push(floor);
  validatePositions(next);
  draft.floors = next.sort(compare);
  normalizeRoot(draft);
  return floor;
}

export function removeFloor(draft: ArchDraft, id: string) {
  const floor = draft.floors.find((f) => f.id === id);
  if (!floor) fail("The selected floor no longer exists.");
  if (draft.floors.length === 1) fail("Keep an entrance floor for the Root.");
  const children = draft.floors.filter((f) => f.parentId === id);
  if (children.length > 1) fail("Remove the fork's child paths before removing this junction.");
  const shifted = descendants(draft.floors, id);
  const next = draft.floors
    .filter((f) => f.id !== id)
    .map((f) => ({
      ...f,
      depth: shifted.has(f.id) ? f.depth - 1 : f.depth,
      parentId: f.parentId === id ? floor.parentId : f.parentId,
    }));
  validatePositions(next);
  draft.floors = next.sort(compare);
  normalizeRoot(draft);
  for(const demon of draft.demons) if(demon.floorId===id) demon.floorId=draft.rootId ?? next[0]?.id ?? "";
}

export const isDemonEntry=(entry:CatalogEntry)=>entry.group==="Demon" || entry.template==="demon";

export function demonCapacity(draft:ArchDraft,catalog=objectCatalog()){
  const kinds=new Set(catalog.filter(isDemonEntry).map(entry=>entry.id));
  const placed=draft.floors.flatMap(floor=>floor.objects.filter(obj=>kinds.has(obj.kind)).map(()=>floor));
  const limit=Math.ceil(draft.floors.length/6);
  return {limit,placed,count:placed.length+draft.demons.length};
}

export function validateDemons(draft:ArchDraft,catalog=objectCatalog()){
  const {count,limit}=demonCapacity(draft,catalog);
  if(count>limit) fail("Remove "+(count-limit)+" excess Demon(s). Only one Demon per six floors is allowed.");
  return draft.demons.map(({actorUuid,floorId})=>{
    if(!draft.floors.some(floor=>floor.id===floorId))fail("Choose a starting floor for each Demon.");
    const actor=game.actors?.find(a=>a.uuid===actorUuid && String(a.type)==="demon");
    if(!actor)fail("A Demon actor is missing. Replace or remove it in the NetArch editor.");
    return {actor,floorId};
  });
}

function validateObjects(draft: ArchDraft, catalog: CatalogEntry[]) {
  validateDemons(draft,catalog);
  if (!draft.floors.length) fail("A NET Architecture needs an entrance floor.");
  validatePositions(draft.floors);
  const ids = new Set<string>();
  for (const floor of draft.floors) {
    if (floor.objects.length > 3)
      fail(
        "Floor " +
          floor.depth +
          floor.branch +
          " has more than three objects. Move or remove the excess before saving.",
      );
    for (const object of floor.objects) {
      if (!object.id || ids.has(object.id)) fail("Each object needs a unique identity.");
      ids.add(object.id);
      const entry = catalog.find((candidate) => candidate.id === object.kind);
      const tokenUuid=object.properties.tokenUuid;
      if (typeof tokenUuid==="string" && tokenUuid && typeof fromUuidSync==="function" &&
          isAP(fromUuidSync(tokenUuid as TokenDocument["uuid"]) as TokenDocument|null))
        fail("Access Points cannot be linked to Control Nodes. Clear the link on floor " + floor.depth + floor.branch + ".");
      for (const field of entry?.fields ?? []) {
        // Catalog values and historical snapshots are read-only on a floor.
        if (field.type !== "number" || !field.instanceOnly) continue;
        const value = field.key === "dv" ? object.dv : object.properties[field.key];
        if (value === undefined || value === "" || value === "N/A") continue;
        const n = Number(value);
        if (
          !Number.isFinite(n) ||
          (field.min !== undefined && n < field.min) ||
          (field.max !== undefined && n > field.max) ||
          (field.key === "dv" && !Number.isInteger(n))
        )
          fail("Check " + field.label + " on floor " + floor.depth + floor.branch + ".");
      }
    }
  }
}

export function canEditArchitecture(item: Item): boolean {
  const pack = item.compendium ?? (item.pack ? game.packs?.get(item.pack) : undefined);
  return Boolean(
    item.isOwner &&
    !pack?.locked &&
    (!game.user || !item.canUserModify || item.canUserModify(game.user, "update")),
  );
}

const saving = new WeakSet<Item>();
export async function setArchitectureIcon(item:Item,draft:ArchDraft,path:string) {
  if (!canEditArchitecture(item)) fail("You no longer have permission to edit this item.");
  if (item.img!==draft.originalItem.img) fail("The item image changed. Choose the artwork again.");
  const legacy=!!draft.network.logo;
  if (legacy && snapshot(item).revision!==draft.revision)
    fail("The architecture changed. Reload the item before replacing its logo.");
  await item.update({img:path,...(legacy ? {[layoutPath+".network.logo"]:""} : {})});
  if (item.img!==path) fail("Foundry did not save the item image.");
  draft.img=draft.originalItem.img=item.img;
  if (legacy) {
    const saved=snapshot(item);
    if (saved.layout?.network?.logo) fail("Foundry did not update the network logo.");
    draft.network.logo="";
    draft.revision=saved.revision;
  }
}

export async function saveArchitecture(item: Item, draft: ArchDraft): Promise<ArchDraft> {
  if (!canEditArchitecture(item)) fail("You need edit permission on an unlocked NET Architecture item.");
  if (saving.has(item)) fail("A save is already in progress for this item.");
  if (draft.network.color!==undefined && !isNetworkColor(draft.network.color)) fail("Choose a valid network color.");
  const identity: Partial<Pick<Item, "name" | "img">> = {};
  if (draft.name !== draft.originalItem.name) {
    const name = draft.name.trim();
    if (!name) fail("Enter a name for this NetArch.");
    if (item.name !== draft.originalItem.name && item.name !== name) fail("The item name changed in another editor. Reload the item before saving.");
    identity.name = name;
  }
  if (draft.img !== draft.originalItem.img) {
    if (item.img !== draft.originalItem.img && item.img !== draft.img) fail("The item image changed in another editor. Reload the item before saving.");
    identity.img = draft.img;
  }
  const { revision, rows: previous } = snapshot(item);
  if (revision !== draft.revision)
    fail("This architecture changed in another editor. Reopen it before saving.");
  const catalog = objectCatalog();
  validateObjects(draft, catalog);
  normalizeRoot(draft);
  const rows: NativeRow[] = [];
  let nextIndex = previous.reduce((n, row) => Math.max(n, Number(row.index) + 1 || 0), 0);
  const used = new Set<number>();
  const floors: SavedFloor[] = draft.floors.map(({ id, parentId, depth, branch, objects }) => {
    const floorRows: NativeRow[] = [];
    const nativeSlots: NativeSlot[] = [];
    const slots = objects.map((object): SavedSlot => {
      const entry = catalog.find((candidate) => candidate.id === object.kind);
      const { native, ...extra } = object;
      const mapping =
        entry?.native ??
        (!entry && native ? { content: native.content, blackice: native.blackice } : undefined);
      if (!mapping) return structuredClone(extra);
      const originalIndex = native?.index;
      const index =
        originalIndex !== undefined &&
        Number.isInteger(originalIndex) &&
        originalIndex >= 0 &&
        !used.has(originalIndex)
          ? originalIndex
          : nextIndex++;
      used.add(index);
      const wasSameType = native?.content === mapping.content && nativeKind(native, catalog) === object.kind;
      const row: NativeRow = {
        ...native,
        index,
        floor: String(depth),
        branch: native?.branch === null && branch === "a" ? null : branch,
        content: mapping.content,
        blackice: wasSameType ? object.blackice : mapping.blackice,
        dv: object.dv || "N/A",
        description: object.description || "",
      };
      floorRows.push(row);
      const slot = {
        id: object.id,
        index,
        signature: signature(row),
        properties: structuredClone(object.properties),
      };
      nativeSlots.push(slot);
      return slot;
    });
    // CPR sorts by index. Reuse this floor's indices in the editor's slot order, including
    // when a newly placed object replaced an older row between two existing objects.
    const indices = floorRows.map((row) => row.index).sort((a, b) => a - b);
    floorRows.forEach((row, i) => {
      row.index = indices[i]!;
      nativeSlots[i]!.index = row.index;
    });
    rows.push(...floorRows);
    return { id, parentId, depth, branch, slots };
  });
  const background = draft.background && resolveBackground(draft.background);
  const layout: Layout = { version: 2, entranceSide:draft.entranceSide ?? null, rootId: draft.rootId, floors,
    network:{...draft.network,publicName:draft.network.publicName.trim()},
    demons:structuredClone(draft.demons),
    ownerActorIds:[...new Set(draft.ownerActorIds)],
    ...(draft.rootArt !== undefined ? {rootArt:draft.rootArt} : {}),
    gridColor:draft.gridColor ?? null,
    ...(background ? {background:{...background,entranceSide:background.entranceSide ?? null,
      gridColor:background.gridColor ?? null,floorColor:background.floorColor ?? null,edgeMargin:background.edgeMargin ?? null}} : {}) };
  saving.add(item);
  try {
    const updated = await item.update({ ...identity, "system.floors": rows, [layoutPath]: layout } as Record<string, unknown>);
    if (!updated && (snapshot(item).revision !== JSON.stringify([rows, layout]) ||
        ("name" in identity && item.name !== identity.name) || ("img" in identity && item.img !== identity.img)))
      fail("Foundry did not save this architecture.");
    return readArchitecture(item);
  } finally {
    saving.delete(item);
  }
}
