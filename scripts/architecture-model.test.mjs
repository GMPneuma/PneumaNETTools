import assert from "node:assert/strict";
import test from "node:test";
import {
  addFloor,
  demonCapacity,
  readArchitecture,
  removeFloor,
  rootCandidates,
  saveArchitecture,
} from "../dist/scripts/architecture-model.js";

let nextId = 0;
globalThis.game = { user: { id: "owner" }, packs: new Map() };
globalThis.foundry = {
  utils: {
    randomID: () => "id" + ++nextId,
    getProperty: (document, path) => path.split(".").reduce((data, key) => data?.[key], document),
  },
};

const options = "CPR.netArchitecture.floor.options.";
const layoutPath = "flags.pneuma-nettools.architecture";

test("roster and floor Demons share capacity, including branches, with no silent deletion",async()=>{
  const item=nativeItem(),draft=readArchitecture(item);
  game.actors=[{type:"demon",uuid:"Actor.imp"}];
  const first=draft.floors[0];
  first.objects.push(placed("old","demon-imp"));
  for(let i=1;i<6;i++)addFloor(draft,draft.floors.at(-1).id,"continue");
  assert.equal(demonCapacity(draft).limit,1);
  const branch=addFloor(draft,first.id,"branch");
  assert.equal(demonCapacity(draft).limit,2);
  draft.demons.push({actorUuid:"Actor.imp",floorId:branch.id});
  const saved=await saveArchitecture(item,draft);
  assert.deepEqual(saved.demons,draft.demons);
  removeFloor(saved,branch.id);
  assert.equal(saved.demons[0].floorId,saved.rootId);
  await assert.rejects(saveArchitecture(item,saved),/one Demon/);
  assert.equal(readArchitecture(item).floors.length,7);
  saved.floors[0].objects=[];
  game.actors=[];
  await assert.rejects(saveArchitecture(item,saved),/missing/);
});

function nativeRow(index, kind, extra = {}) {
  return {
    index,
    floor: "1",
    branch: "a",
    content: options + kind,
    blackice: "--",
    dv: "N/A",
    description: "",
    ...extra,
  };
}

function nativeItem(floors = []) {
  return {
    type: "netarch",
    isOwner: true,
    system: { floors: structuredClone(floors) },
    flags: {},
    updates: [],
    async update(changes) {
      this.updates.push(changes);
      for (const [path, value] of Object.entries(changes)) {
        const parts = path.split(".");
        const key = parts.pop();
        const parent = parts.reduce((data, part) => (data[part] ??= {}), this);
        parent[key] = structuredClone(value);
      }
      return this;
    },
  };
}

function placed(id, kind, overrides = {}) {
  return { id, kind, description: "", dv: "N/A", blackice: "--", properties: {}, ...overrides };
}

test("expansion ICE survives repeated saves without invalid CPR choices",async()=>{
  const item=nativeItem([nativeRow(0,"file")]);
  const draft=readArchitecture(item);
  const first=draft.floors[0];
  const second=addFloor(draft,first.id,"continue");
  first.objects.unshift(placed("g","ice-gremlin"));
  first.objects.push(placed("s","ice-shade"));
  second.objects.push(placed("m","ice-typhoid-mary",{properties:{disguise:"ice-asp"}}),placed("w","ice-watcher"));
  const saved=await saveArchitecture(item,draft);
  const reopened=await saveArchitecture(item,saved);
  assert.deepEqual(item.system.floors.map(row=>row.blackice),["--"]);
  assert.deepEqual(reopened.floors.map(f=>f.objects.map(o=>o.kind)),
    [["ice-gremlin","file","ice-shade"],["ice-typhoid-mary","ice-watcher"]]);
  assert.equal(reopened.floors[1].objects[0].properties.disguise,"ice-asp");
});

test("an architecture cannot save an Access Point as a Control Node device",async t=>{
  const item=nativeItem(),draft=readArchitecture(item);
  const node=placed("node","controlnode",{dv:"10",properties:{tokenUuid:"Scene.meat.Token.ap"}});
  draft.floors[0].objects.push(node);
  const prior=globalThis.fromUuidSync;
  globalThis.fromUuidSync=uuid=>uuid.endsWith(".ap") ? {flags:{"pneuma-nettools":{accessPoint:true}}} : {flags:{}};
  t.after(()=>{globalThis.fromUuidSync=prior;});
  await assert.rejects(saveArchitecture(item,draft),/Access Points cannot be linked/);
  assert.deepEqual(item.updates,[]);
  node.properties.tokenUuid="Scene.meat.Token.camera";
  const saved=await saveArchitecture(item,draft);
  assert.equal(saved.floors[0].objects[0].properties.tokenUuid,node.properties.tokenUuid);
});

test("native rows at the same address share a floor; each representable object stays in system.floors", async () => {
  const original = [
    nativeRow(0, "password", { dv: "8", branch: null, description: "Password hint", vendor: { x: 1 } }),
    nativeRow(1, "blackice", {
      content: "CPR.global.programClass.blackice",
      blackice: options + "blackIce.asp",
    }),
    nativeRow(2, "file", { floor: "2", description: "File description" }),
  ];
  const item = nativeItem(original);
  const draft = readArchitecture(item);
  const [first, second] = draft.floors;
  assert.equal(second.parentId, first.id);
  assert.equal(draft.rootId, second.id);
  assert.deepEqual(
    first.objects.map((obj) => obj.kind),
    ["password", "ice-asp"],
  );
  first.objects[0].dv = "12";
  first.objects[0].properties.note = "hidden extension";
  first.objects.splice(
    1,
    0,
    placed("custom1", "custom-guest", { description: "GM notes", properties: { weight: 1.5 } }),
  );
  const restored = await saveArchitecture(item, draft);
  assert.deepEqual(item.system.floors, [{ ...original[0], dv: "12" }, ...original.slice(1)]);
  assert.deepEqual(
    restored.floors.map((floor) => floor.id),
    [first.id, second.id],
  );
  assert.deepEqual(
    restored.floors[0].objects.map((obj) => obj.id),
    first.objects.map((obj) => obj.id),
  );
  assert.equal(restored.floors[0].objects[1].properties.weight, 1.5);
  assert.equal(restored.floors[0].objects[0].properties.note, "hidden extension");
  assert.deepEqual(Object.keys(item.updates[0]).sort(), [layoutPath, "system.floors"].sort());
  assert.doesNotMatch(JSON.stringify(item.updates[0][layoutPath]), /Password hint|File description/);
});

test("legacy File contents populate an empty description once, and retired properties survive the save", async () => {
  const item = nativeItem([
    nativeRow(0, "file"), nativeRow(1, "file", { description: "Native description" }), nativeRow(2, "password"),
  ]);
  await saveArchitecture(item, readArchitecture(item));
  const layout = item.flags["pneuma-nettools"].architecture;
  layout.version = 1;
  const [first, second, password] = layout.floors[0].slots;
  first.properties = { name: "Log file", contents: "Cargo manifest", copy: "Copied", "attr-note": "Original" };
  second.properties = { contents: "Hidden legacy details" };
  password.properties = { guards: "Server vault" };

  const storedBefore = structuredClone(item.flags);
  const draft = readArchitecture(item);
  const [file, alreadyDescribed] = draft.floors[0].objects;
  assert.equal(file.description, "Cargo manifest");
  assert.equal(alreadyDescribed.description, "Native description");
  assert.deepEqual(item.flags, storedBefore);
  assert.equal(item.system.floors[0].description, "");
  assert.equal(item.updates.length, 1);

  const restored = await saveArchitecture(item, draft);
  assert.equal(item.system.floors[0].description, "Cargo manifest");
  assert.equal(item.system.floors[1].description, "Native description");
  assert.deepEqual(restored.floors[0].objects.map(object => object.properties), [
    first.properties, second.properties, password.properties,
  ]);
  restored.floors[0].objects[0].description = "";
  await saveArchitecture(item, restored);
  item.system.floors[1].description = ""; // Native sheet edit after the upgrade.
  assert.deepEqual(readArchitecture(item).floors[0].objects.map(object => object.description), ["", "", ""]);
});

test("editing a named placement preserves historical traits and does not stamp inherited values", async () => {
  const item = nativeItem();
  const initial = readArchitecture(item);
  initial.floors[0].objects = [
    placed("legacy", "ice-asp", {properties: {name: "Gatekeeper", per: 0, effect: "", atk: -1}}),
    placed("new", "ice-asp", {properties: {name: "Lobby guard"}}),
  ];
  let draft = await saveArchitecture(item, initial);
  const before = structuredClone(item.flags);
  draft = readArchitecture(item);
  assert.deepEqual(item.flags, before);
  draft.floors[0].objects[1].properties.name = "Archive guard";
  const saved = await saveArchitecture(item, draft);
  assert.deepEqual(saved.floors[0].objects.map(object => object.properties), [
    {name: "Gatekeeper", per: 0, effect: "", atk: -1},
    {name: "Archive guard"},
  ]);
  assert.ok(item.system.floors.every(row => row.dv === "N/A"));
});

test("a custom File template also reads its existing per-instance contents", async () => {
  const custom = { id: "custom-archive", group: "Custom", label: "Archive", template: "file", fields: [] };
  game.settings = { get: () => ({ overrides: {}, custom: [custom] }) };
  try {
    const item = nativeItem();
    const draft = readArchitecture(item);
    draft.floors[0].objects = [placed("record", custom.id, { properties: { contents: "Vault ledger" } })];
    await saveArchitecture(item, draft);
    item.flags["pneuma-nettools"].architecture.version = 1;
    const edited = readArchitecture(item);
    assert.equal(edited.floors[0].objects[0].description, "Vault ledger");
    edited.floors[0].objects[0].description = "";
    const cleared = await saveArchitecture(item, edited);
    assert.equal(cleared.floors[0].objects[0].description, "");
    assert.equal(cleared.floors[0].objects[0].properties.contents, "Vault ledger");
  } finally {
    delete game.settings;
  }
});

test("slot replacements and native up/down actions keep visible order and object identity", async () => {
  const item = nativeItem([nativeRow(0, "file"), nativeRow(1, "password"), nativeRow(2, "controlnode")]);
  let draft = readArchitecture(item);
  draft.floors[0].objects.splice(0, 1, placed("chosen", "ice-asp", { description: "Placed ASP" }));
  const remaining = draft.floors[0].objects.slice(1).map((o) => o.id);
  draft.floors[0].objects[1].properties.tag = "mark";
  draft = await saveArchitecture(item, draft);
  assert.deepEqual(
    draft.floors[0].objects.map((o) => o.id),
    ["chosen", ...remaining],
  );
  const [ice, password] = item.system.floors;
  [ice.index, password.index] = [password.index, ice.index];
  draft = readArchitecture(item);
  assert.deepEqual(
    draft.floors[0].objects.map((o) => o.id),
    [remaining[0], "chosen", remaining[1]],
  );
  assert.equal(draft.floors[0].objects[0].properties.tag, "mark");
  draft.floors[0].objects.splice(1, 1);
  draft = await saveArchitecture(item, draft);
  assert.deepEqual(
    draft.floors[0].objects.map((o) => o.id),
    remaining,
  );
  assert.deepEqual(
    item.system.floors.map((row) => row.content),
    [options + "password", options + "controlnode"],
  );
});

test("native edits, moves, additions and removals supersede old rows and retain extension-only objects", async () => {
  const item = nativeItem([nativeRow(0, "password", { dv: "6" }), nativeRow(1, "file", { floor: "2" })]);
  let draft = readArchitecture(item);
  const [entrance, leaf] = draft.floors;
  entrance.objects.push(placed("watcher", "demon-imp", { description: "Local policy" }));
  const passId = entrance.objects[0].id;
  const fileId = leaf.objects[0].id;
  await saveArchitecture(item, draft);
  const [password, file] = item.system.floors;
  password.dv = "14";
  file.floor = "3";
  file.description = "Changed natively";
  item.system.floors.push(nativeRow(2, "controlnode", { floor: "2", branch: "b" }));
  draft = readArchitecture(item);
  assert.equal(draft.floors.find((f) => f.id === entrance.id).objects.find((o) => o.id === passId).dv, "14");
  const moved = draft.floors.find((f) => f.id === leaf.id);
  assert.equal(moved.depth, 3);
  assert.equal(moved.objects[0].id, fileId);
  assert.equal(moved.objects[0].description, "Changed natively");
  assert.deepEqual(
    draft.floors.map((f) => f.depth),
    [1, 2, 3],
  );
  assert.equal(draft.rootId, leaf.id);
  item.system.floors = item.system.floors.filter((row) => row !== password);
  draft = await saveArchitecture(item, readArchitecture(item));
  assert.deepEqual(
    draft.floors[0].objects.map((o) => o.id),
    ["watcher"],
  );
  assert.deepEqual(
    item.system.floors.map((row) => row.floor),
    ["2", "3"],
  );
});

test("branch edges, empty floors and GM choice between equally deep Roots survive reopening", async () => {
  const item = nativeItem();
  let draft = readArchitecture(item);
  const [entrance] = draft.floors;
  assert.equal(draft.rootId, entrance.id);
  const left = addFloor(draft, entrance.id, "continue");
  const right = addFloor(draft, entrance.id, "branch");
  assert.deepEqual(
    rootCandidates(draft).map((f) => f.id),
    [left.id, right.id],
  );
  draft.rootId = right.id;
  draft.floors
    .find((f) => f.id === right.id)
    .objects.push(placed("a", "demon"), placed("b", "custom-b"), placed("c", "custom-c"));
  draft = await saveArchitecture(item, draft);
  assert.equal(draft.rootId, right.id);
  assert.equal(draft.floors.find((f) => f.id === right.id).objects.length, 3);
  assert.deepEqual(item.system.floors, []);
  const nested = addFloor(draft, right.id, "branch");
  assert.equal(nested.parentId, right.id);
  assert.equal(draft.rootId, nested.id);
  const halfway = addFloor(draft, entrance.id, "continue");
  assert.equal(draft.floors.find((f) => f.id === left.id).parentId, halfway.id);
  assert.equal(draft.floors.find((f) => f.id === left.id).depth, 3);
  assert.equal(draft.rootId, nested.id);
  removeFloor(draft, halfway.id);
  removeFloor(draft, nested.id);
  assert.deepEqual(
    rootCandidates(draft).map((f) => f.id),
    [left.id, right.id],
  );
  assert.ok(rootCandidates(draft).some((f) => f.id === draft.rootId));
  assert.equal(
    (await saveArchitecture(item, draft)).floors.find((f) => f.id === left.id).parentId,
    entrance.id,
  );
});

test("unknown native content and unsplit ICE descriptions survive; overflow requires explicit resolution", async () => {
  const unknown = nativeRow(8, "futureKind", { description: "Unknown item", thirdParty: 15 });
  const compound = nativeRow(9, "", {
    content: "CPR.global.programClass.blackice",
    description: "Two custom ICE on the same floor",
  });
  const item = nativeItem([unknown, compound, nativeRow(10, "file"), nativeRow(11, "password")]);
  let draft = readArchitecture(item);
  const [floor] = draft.floors;
  assert.equal(floor.objects.length, 4);
  assert.equal(floor.objects[0].kind, "native-unknown");
  await assert.rejects(saveArchitecture(item, draft), /more than three/);
  assert.equal(item.updates.length, 0);
  const next = addFloor(draft, floor.id, "continue");
  next.objects.push(floor.objects.pop());
  draft = await saveArchitecture(item, draft);
  assert.deepEqual(item.system.floors.slice(0, 2), [unknown, compound]);
  assert.deepEqual(
    draft.floors.map((f) => f.objects.length),
    [3, 1],
  );
  assert.equal(item.system.floors.length, 4);
});

test("failed validation, stale drafts and locked or non-editable items produce no writes", async () => {
  const item = nativeItem([nativeRow(0, "password", { dv: "6" })]);
  const draft = readArchitecture(item);
  draft.floors[0].objects[0].dv = "6.5";
  await assert.rejects(saveArchitecture(item, draft), /Check DV/);
  draft.floors[0].objects[0].dv = "10";
  item.system.floors[0].dv = "14";
  await assert.rejects(saveArchitecture(item, draft), /changed in another editor/);
  const current = readArchitecture(item);
  item.compendium = { locked: true };
  await assert.rejects(saveArchitecture(item, current), /edit permission/);
  item.compendium = null;
  item.canUserModify = () => false;
  await assert.rejects(saveArchitecture(item, current), /edit permission/);
  assert.equal(item.updates.length, 0);
  item.canUserModify = () => true;
  item.name = "Renamed elsewhere";
  await saveArchitecture(item, current);
  await assert.rejects(saveArchitecture(item, current), /changed in another editor/);
});

test("adding beyond native floor and branch limits leaves the original layout intact", () => {
  const draft = readArchitecture(nativeItem());
  const first = draft.floors[0].id;
  let leaf = first;
  for (let depth = 2; depth <= 18; depth++) leaf = addFloor(draft, leaf, "continue").id;
  for (let branch = 1; branch < 8; branch++) addFloor(draft, first, "branch");
  const before = structuredClone(draft);
  assert.throws(() => addFloor(draft, leaf, "continue"), /supports floors/);
  assert.throws(() => addFloor(draft, first, "branch"), /eight/);
  assert.throws(() => removeFloor(draft, first), /junction/);
  assert.deepEqual(draft, before);
});

test("deleting a native neighbor preserves the order of extension-only slots and surviving rows", async () => {
  const item = nativeItem([nativeRow(0, "file"), nativeRow(1, "password")]);
  let draft = readArchitecture(item);
  draft.floors[0].objects.splice(1, 0, placed("custom", "demon"));
  draft = await saveArchitecture(item, draft);
  const lastId = draft.floors[0].objects[2].id;
  item.system.floors.splice(0, 1);
  assert.deepEqual(
    readArchitecture(item).floors[0].objects.map((o) => o.id),
    ["custom", lastId],
  );
});

test("a failed or vetoed item update can be retried with the same draft", async () => {
  const item = nativeItem([nativeRow(0, "file")]);
  const draft = await saveArchitecture(item, readArchitecture(item));
  draft.floors[0].objects[0].description = "Revised";
  const update = item.update;
  item.update = () => Promise.reject(Error("Write failed"));
  await assert.rejects(saveArchitecture(item, draft), /Write failed/);
  item.update = () => Promise.resolve(undefined);
  await assert.rejects(saveArchitecture(item, draft), /did not save/);
  item.update = update;
  assert.equal((await saveArchitecture(item, draft)).floors[0].objects[0].description, "Revised");
});

test("an identity edit preserves other changes and rejects concurrent edits to the same field",async()=>{
  const item=Object.assign(nativeItem(),{name:"Lobby",img:"old.webp"});
  const draft=readArchitecture(item);
  item.name="New lobby";
  draft.img="net.webp";
  await saveArchitecture(item,draft);
  assert.equal(item.name,"New lobby");
  assert.equal(item.img,"net.webp");
  const next=readArchitecture(item);
  next.name="Vault";
  item.name="External name";
  await assert.rejects(saveArchitecture(item,next),/name changed in another editor/);
  assert.equal(item.name,"External name");
});
