import assert from "node:assert/strict";
import test from "node:test";
import { obstacleEntry, passwordInfo, prepareObstacle, registerNetSheetActions, releaseObstacle, setObstacleOpen } from "../dist/scripts/obstacle.js";
import { rollInterfaceAbility } from "../dist/scripts/native-net.js";

const chatModule = "data:text/javascript,export default {RenderRollCard(roll){globalThis.recordNetCard(roll)}}";
globalThis.foundry = { utils: {
  getProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object),
  getRoute: () => chatModule,
} };

function tile(id, name, x, y, size) {
  return { id, texture: { src: "systems/cyberpunk-red-core/tiles/netarch/WebP//" + name + ".webp" },
    x, y, width: size, height: size, rotation: 0, hidden: false };
}

function fixture() {
  const password = tile("p", "PasswordDV6", 220, 220, 330);
  const file = tile("f", "FileDV8", 660, 220, 330);
  const entrance = tile("entry", "Arrow", 110, 330, 110);
  const connector = tile("c", "Arrow", 550, 330, 110);
  const art = tile("gm", "poster", 770, 220, 110);
  art.texture.src = "worlds/test/Art/FileDV8.webp";
  const rows = [password, file, entrance, connector, art];
  const scene = { tokenVision: true, flags: { "pneuma-nettools": {} },
    tiles: { contents: rows, get: id => rows.find(tile => tile.id === id) }, tokens:[],
    async update(changes) {
      if ("tokenVision" in changes) this.tokenVision = changes.tokenVision;
      if ("flags.pneuma-nettools.obstacle" in changes) this.flags["pneuma-nettools"].obstacle = changes["flags.pneuma-nettools.obstacle"];
      if ("flags.pneuma-nettools.-=obstacle" in changes) delete this.flags["pneuma-nettools"].obstacle;
    },
    async updateEmbeddedDocuments(type, changes) {
      assert.equal(type, "Tile");
      for (const { _id, hidden } of changes) this.tiles.get(_id).hidden = hidden;
    },
  };
  const architecture = { system: { floors: [
    { floor: "1", content: "CPR.netArchitecture.floor.options.password", dv: "6", branch: "a" },
    { floor: "2", content: "CPR.netArchitecture.floor.options.file", dv: "8", branch: "a" },
  ] } };
  return { scene, architecture, password, file, connector, entrance, art };
}

test("generated File and connector are hidden together; a spectator can see the route after Backdoor", async () => {
  const { scene, architecture, file, connector, entrance, password, art } = fixture();
  await prepareObstacle(scene, architecture);
  assert.deepEqual(passwordInfo(scene), { dv: 6, name: "Floor 1 Password", tileId: password.id });
  assert.deepEqual(obstacleEntry(scene), { x: 385, y: 385 });
  assert.equal(file.hidden, true);
  assert.equal(connector.hidden, true);
  assert.equal(scene.tokenVision, false);
  assert.equal(password.hidden || entrance.hidden || art.hidden, false);
  await prepareObstacle(scene, architecture);
  await setObstacleOpen(scene, true);
  assert.equal(file.hidden || connector.hidden, false);
  await setObstacleOpen(scene, false);
  assert.equal(file.hidden && connector.hidden, true);
  await releaseObstacle(scene);
  assert.equal(scene.tokenVision, true);
  assert.equal(file.hidden || connector.hidden, false);
  assert.equal(passwordInfo(scene), null);
});

test("originally hidden art and GM's pre-existing vision policy survive repeated setup and release", async () => {
  const { scene, architecture, file, art } = fixture();
  file.hidden = true;
  art.hidden = true;
  scene.tokenVision = false;
  await prepareObstacle(scene, architecture);
  await prepareObstacle(scene, architecture);
  await setObstacleOpen(scene, true);
  await releaseObstacle(scene);
  assert.equal(scene.tokenVision, false);
  assert.equal(file.hidden && art.hidden, true);
});

test("unsupported branches, invalid DVs, and replaced native tiles are unavailable for the run", async () => {
  const { scene, architecture, file } = fixture();
  architecture.system.floors[1].branch = "b";
  await prepareObstacle(scene, architecture);
  assert.equal(passwordInfo(scene), null);
  architecture.system.floors[1].branch = "a";
  architecture.system.floors[0].dv = "N/A";
  await prepareObstacle(scene, architecture);
  assert.equal(passwordInfo(scene), null);
  architecture.system.floors[0].dv = "6";
  await prepareObstacle(scene, architecture);
  file.texture.src = "worlds/test/custom-after-relink.webp";
  assert.equal(passwordInfo(scene), null);
  await assert.rejects(setObstacleOpen(scene, true), /generated Password/);
});

function roller(confirmed = true) {
  const calls = [];
  const role = { id: "netRole", type: "role" };
  const roll = { luck: 2, resultTotal: 9, async handleRollDialog() { calls.push("prompt"); return confirmed; },
    async roll() { calls.push("roll"); } };
  const actor = { isOwner: true, id: "runner", uuid: "Scene.meat.Token.runner.Actor.runner", system: {roleInfo: {activeNetRole: role.id}, stats: {luck: {value: 3}}},
    items: new Map([[role.id, role]]),
    async update(changes) { calls.push("luck"); assert.equal(changes["system.stats.luck.value"], 1); },
    getEquippedCyberdeck: () => deck };
  const deck = { id: "equipped", createRoll(type, who, options) {
    assert.equal(type, "interfaceAbility"); assert.equal(who, actor); assert.equal(options.netRoleItem, role);
    assert.equal(options.cyberdeck, deck); assert.equal(options.interfaceAbility, "backdoor"); calls.push("create"); return roll;
  }, async confirmRoll(r) { assert.equal(r, roll); calls.push("confirm"); return r; } };
  const token = { id: "body", actor };
  globalThis.recordNetCard = r => { assert.equal(r, roll); calls.push("chat"); };
  return { actor, token, roll, calls };
}

test("Backdoor uses one native roll and posts the runner's body/deck to RED chat", async () => {
  const { actor, token, roll, calls } = roller();
  assert.equal(await rollInterfaceAbility(actor, token, "backdoor"), 9);
  assert.deepEqual(calls, ["create", "prompt", "confirm", "roll", "luck", "chat"]);
  assert.deepEqual(roll.entityData, { actor: "runner", token: "body", tokens: [], item: "equipped" });
});

test("cancelling the native prompt, selecting a different body, or lacking ownership never rolls", async () => {
  const { actor, token, calls } = roller(false);
  assert.equal(await rollInterfaceAbility(actor, token, "backdoor"), null);
  await assert.rejects(rollInterfaceAbility(actor, { actor: { uuid: "wrong" } }, "backdoor"), /owned body/);
  actor.isOwner = false;
  await assert.rejects(rollInterfaceAbility(actor, token, "backdoor"), /owned body/);
  assert.deepEqual(calls, ["create", "prompt"]);
});

test("Fight tab routes only a matched runner's Backdoor click through the run once", () => {
  let onRender, listener, intercepted = 0;
  globalThis.Hooks = { on(name, callback) { assert.equal(name, "renderActorSheetV2"); onRender = callback; } };
  globalThis.Element = class { closest() { return this.isBackdoor; } };
  let matches = false;
  const actor = {}, token = {}, root = { addEventListener(name, callback, capture) {
    assert.equal(name, "click"); assert.equal(capture, true); assert.equal(listener, undefined); listener = callback;
  } };
  registerNetSheetActions((a, t) => { assert.equal(a, actor); assert.equal(t, token); return matches; });
  onRender({ actor, token }, root); onRender({ actor, token }, root);
  const target = new Element(), event = { target, preventDefault() {}, stopImmediatePropagation() { intercepted++; } };
  listener(event); target.isBackdoor = true; listener(event); matches = true; listener(event);
  assert.equal(intercepted, 1);
});
