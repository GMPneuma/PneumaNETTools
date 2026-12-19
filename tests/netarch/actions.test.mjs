import test from "node:test";
import assert from "node:assert/strict";
import { MODULE_ID } from "../../dist/scripts/netarch/constants.js";
import { apData } from "../../dist/scripts/netarch/model.js";
import { updateActivePulseSpeed, applyAPControls, audienceFor, colorFor, hideAPs, pulseAPs, revealAPs, saveAP, stopPulses } from "../../dist/scripts/netarch/actions.js";
import { applyChanges, environment, makeScene, makeToken } from "./helpers.mjs";

test("private reveal resolves all player owners, including offline owners", async () => {
  environment(); const scene = makeScene();
  const runner = makeToken(scene, "runner", { ap: false, owners: ["player", "offline"] });
  const ap = makeToken(scene);
  await revealAPs([ap], { runner, audience: "runner", pulseAudience: "all" });
  assert.deepEqual(apData(ap).discovery.users, ["player", "offline"]);
  assert.equal(apData(ap).discovery.public, false);
  assert.equal(ap.hidden, true);
  assert.equal(apData(ap).pulse.audience.public, true);
});
test("a missing private recipient aborts before any document update", async () => {
  environment(); const scene = makeScene(), ap = makeToken(scene);
  await assert.rejects(revealAPs([ap], { audience: "runner" }), /Choose the Netrunner/);
  await assert.rejects(revealAPs([ap], { audience: "all", pulseAudience: "runner" }), /Choose the Netrunner/);
  assert.equal(scene.updates.length, 0);
  assert.equal(apData(ap).discovery.revealed, false);
});
test("private recipients must own the selected runner", () => {
  environment(); const scene = makeScene();
  const runner = makeToken(scene, "runner", { ap: false, owners: [] });
  assert.throws(() => audienceFor("runner", runner), /no player owners/);
  assert.throws(() => audienceFor("bogus", runner), /valid audience/);
});
test("players cannot mutate AP state through the public API", async () => {
  const { player } = environment(); const scene = makeScene(), ap = makeToken(scene);
  game.user = player;
  for (const operation of [revealAPs, hideAPs, pulseAPs, stopPulses]) await assert.rejects(operation([ap]), /Only a GM/);
  await assert.rejects(saveAP(ap, { name: "x" }), /Only a GM/);
  assert.equal(scene.updates.length, 0);
});
test("hide resets every audience and stops continuous pulses", async () => {
  environment();
  const scene = makeScene(), ap = makeToken(scene);
  await applyAPControls([ap], { reveal: "all", pulse: "loop" });
  assert.equal(apData(ap).pulse.loop, true);
  await hideAPs([ap]);
  assert.deepEqual(apData(ap).discovery.users, []);
  assert.equal(apData(ap).discovery.public, false);
  assert.equal(apData(ap).pulse, null);
});
test("pulsing skips undiscovered points and stopping does not hide discoveries", async () => {
  environment(); const scene = makeScene(), a = makeToken(scene, "a"), b = makeToken(scene, "b");
  await assert.rejects(pulseAPs([a, b]), /Reveal an access point/);
  await revealAPs([a], { pulse: false });
  await pulseAPs([a, b]);
  assert.notEqual(apData(a).pulse, null);
  assert.equal(apData(b).pulse, null);
  await stopPulses([a]);
  assert.equal(apData(a).discovery.revealed, true);
  assert.equal(apData(a).pulse, null);
});
test("batch updates stay within each AP's actual scene", async () => {
  environment(); const sceneA = makeScene("A"), a = makeToken(sceneA, "a"), sceneB = makeScene("B"), b = makeToken(sceneB, "b");
  await revealAPs([a, b, a], { pulse: false });
  assert.equal(sceneA.updates[0].length, 1);
  assert.equal(sceneB.updates[0].length, 1);
});
test("editing type changes built-in artwork and leaves other APs alone", async () => {
  environment(); const scene = makeScene(), a = makeToken(scene, "a"), b = makeToken(scene, "b");
  await saveAP(a, { name: "Lobby camera", type: "camera", netarch: "" });
  assert.equal(a.name, "Lobby camera");
  assert.ok(a.texture.src.endsWith("camera.svg"));
  assert.equal(apData(b).type, "computer");
  assert.equal(b.name, "b");
});
test("changing type preserves custom token artwork", async () => {
  environment(); const scene = makeScene(), ap = makeToken(scene);
  ap.texture.src = "custom/camera.webp";
  await saveAP(ap, { name: "Camera", type: "camera", netarch: "" });
  assert.equal(ap.texture.src, "custom/camera.webp");
});
test("NET Architecture assignment inherits its identity color and preserves Item permissions", async () => {
  const { docs } = environment(); const scene = makeScene(), ap = makeToken(scene);
  const item = { uuid: "Item.arch", documentName: "Item", type: "netarch", ownership: { default: 0 },
    flags: { [MODULE_ID]: { architecture: { network: { color: "#ff1122" } } } } };
  docs.set(item.uuid, item);
  await saveAP(ap, { name: "Terminal", type: "computer", netarch: item.uuid });
  assert.equal(apData(ap).netarch, "Item.arch");
  assert.equal(colorFor("Item.arch"), "#ff1122");
  assert.deepEqual(item.ownership, { default: 0 });
});
test("invalid names, types, and Architecture references do not update APs", async () => {
  environment(); const scene = makeScene(), ap = makeToken(scene);
  for (const data of [
    { name: " ", type: "computer" }, { name: "x", type: "nonsense" },
    { name: "x", type: "computer", netarch: "Item.missing", color: "#000000" },
  ]) await assert.rejects(saveAP(ap, data));
  assert.equal(ap.name, "ap");
  assert.equal(ap.flags[MODULE_ID].netarch, "");
});

test("speed changes retime active pulses without restarting their count or reviving expired pulses", async () => {
  environment(); const scene = makeScene();
  const finite = makeToken(scene, "finite"), loop = makeToken(scene, "loop"), expired = makeToken(scene, "expired");
  await revealAPs([finite, loop, expired], { pulse: false });
  for (const doc of [finite, loop, expired]) apData(doc).pulse = { started: 7000, duration: 1000, count: 5, loop: false, audience: { public: true }, id: doc.id };
  apData(loop).pulse.loop = true;
  apData(expired).pulse.started = 0;
  await updateActivePulseSpeed(0.5);
  assert.equal(apData(finite).pulse.duration, 500);
  assert.equal(apData(finite).pulse.started, 8500);
  assert.equal(apData(finite).pulse.count, 5);
  assert.equal(apData(loop).pulse.loop, true);
  assert.equal(apData(loop).pulse.duration, 500);
  assert.equal(apData(expired).pulse.duration, 1000);
  game.time.serverTime = 11000;
  await updateActivePulseSpeed(2);
  assert.equal(apData(finite).pulse.duration, 500);
  assert.equal(apData(loop).pulse.duration, 2000);
});
 test("cancelled and partial AP batches reject instead of reporting success", async () => {
  environment(); const scene=makeScene(),a=makeToken(scene,"a"),b=makeToken(scene,"b");
  await revealAPs([a,b],{pulse:false});
  scene.updateEmbeddedDocuments=async()=>[];
  await assert.rejects(hideAPs([a,b]),/did not save/);assert.equal(apData(a).discovery.revealed,true);
  scene.updateEmbeddedDocuments=async(_type,rows)=>[await a.update(rows[0])];
  await assert.rejects(hideAPs([a,b]),/did not save/);assert.equal(apData(a).discovery.revealed,false);assert.equal(apData(b).discovery.revealed,true);
  // An unchanged, already stored value remains a valid success.
  await hideAPs([a]);
 });
 test("cancelled AP detail saves reject before changing shared colors",async()=>{
  const {values}=environment();const scene=makeScene(),ap=makeToken(scene);ap.update=async()=>undefined;
  await assert.rejects(saveAP(ap,{name:"Renamed",type:apData(ap).type,netarch:"",color:"#ffffff"}),/did not save/);
  assert.deepEqual(values.get("netarchColors"),{entries:[]});
 });

test("AP saves verify the requested fields after Foundry expands or prunes the update", async () => {
  environment();
  const scene = makeScene(), token = makeToken(scene);
  token.flags.otherModule = {keep: true};
  function expand(update) {
    const fields = Object.entries(update);
    for (const [key, value] of fields) {
      delete update[key];
      applyChanges(update, {[key]: value});
    }
  }
  token.update = async update => {
    expand(update);
    applyChanges(token, update);
    return token;
  };
  await saveAP(token, {name: "Door", type: "door", netarch: ""});
  assert.equal(apData(token).type, "door");
  scene.updateEmbeddedDocuments = async (_type, rows) => {
    for (const row of rows) {expand(row);applyChanges(token, row);}
    return [token];
  };
  await revealAPs([token], {pulse:false});
  assert.equal(apData(token).discovery.public, true);
  token.update = async update => {
    delete update["flags." + MODULE_ID + ".type"];
    expand(update);
    applyChanges(token, update);
    return token;
  };
  await assert.rejects(saveAP(token, {name: "Camera", type: "camera", netarch:""}), /did not save flags\.pneuma-nettools\.type/);
});
