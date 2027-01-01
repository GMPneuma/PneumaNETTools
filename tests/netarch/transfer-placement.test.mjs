import test from "node:test";
import assert from "node:assert/strict";
import {environment,makeScene,makeToken,applyChanges} from "./helpers.mjs";
import {migrateAccessPoints} from "../../dist/scripts/netarch/migration.js";
import {placeAccessPoint} from "../../dist/scripts/netarch/placement.js";

const net = "pneuma-nettools", old = "pneuma-scenetools";
test("GM transfers existing APs and settings once, preserving newer values and discovery", async () => {
  const {gm, values} = environment();
  gm.isActiveGM = true;
  game.settings.storage = new Map([["world",{contents:[
    {key:old+".scannerRadius",value:"17"},{key:old+".visionRadius",value:"2"},
    {key:net+".visionRadius",value:3}
  ]}]]);
  values.set("visionRadius",3);
  const scene = makeScene();
  scene.flags = {[old]:{unassignedColor:"#123456"}};
  scene.update = async changes => applyChanges(scene,changes);
  const discovery = {revealed:true,public:false,users:["player"],runners:["Actor.runner"]};
  const token = makeToken(scene,"camera",{flags:{[old]:{accessPoint:true,type:"camera",netarch:"Item.arch",discovery,other:123}}});
  token.texture.src = "modules/"+old+"/assets/camera.svg";
  const actor = token.actor;
  actor.flags = {[old]:{templateType:"camera"}};
  actor.img = "custom/camera.webp";
  actor.prototypeToken = {flags:{[old]:{accessPoint:true,type:"camera"}},texture:{src:token.texture.src}};
  actor.update = async changes => applyChanges(actor,changes);
  await migrateAccessPoints();
  assert.equal(actor.flags[net].templateType,"camera");
  assert.equal(actor.img,"custom/camera.webp");
  assert.equal(token.texture.src,"modules/"+net+"/assets/camera.svg");
  assert.deepEqual(token.flags[net],{accessPoint:true,type:"camera",netarch:"Item.arch",discovery});
  assert.equal(scene.flags[net].unassignedColor,"#123456");
  assert.equal(values.get("visionRadius"),3);
  assert.equal(values.get("scannerRadius"),17);
  await migrateAccessPoints();
  assert.equal(scene.updates.length,1);
});

test("NetArch placement targets the physical map, links a hidden token, and supports Escape", async () => {
  const {values}=environment();
  values.set("apTypes",{entries:[{id:"camera",label:"Camera",img:"camera.webm",enabled:true}]});
  const physical = makeScene();
  physical.uuid = "Scene.map";
  const architecture = {uuid:"Item.arch",name:"Tower"};
  const netScene = {flags:{[net]:{links:{architectureUuid:architecture.uuid,meatspaceSceneUuid:physical.uuid}}}};
  canvas.scene = netScene;
  physical.view = async () => { canvas.scene = physical; };
  const tokens = [];
  physical.createEmbeddedDocuments = async (_,rows) => {tokens.push(...rows);return rows;};
  game.actors.set("camera",{getFlag:()=>"camera",getTokenDocument:async data=>({toObject:()=>data})});
  foundry.applications.api.DialogV2 = {prompt:async () => "camera"};
  globalThis.document = new EventTarget();
  document.getElementById = () => document;
  document.createElement = () => ({add(){},append(){}});
  globalThis.Option = class {};
  Hooks.off = () => {};
  canvas.canvasCoordinatesFromClient = point => point;
  const click = () => document.dispatchEvent(Object.assign(new Event("pointerdown"),{button:0,clientX:120,clientY:60}));
  await placeAccessPoint(netScene,architecture);
  document.dispatchEvent(Object.assign(new Event("keydown"),{key:"Escape"}));
  click();
  assert.equal(tokens.length,0);
  await placeAccessPoint(netScene,architecture);
  click();click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(canvas.scene,physical);
  assert.equal(tokens.length,1);
  const [token] = tokens;
  assert.equal(token.flags[net].netarch,architecture.uuid);
  assert.equal(token.flags[net].type,"camera");
  assert.equal(token.texture.src,"camera.webm");
  assert.equal(token.hidden,true);
  assert.equal(token.actorLink,false);
  assert.equal(token.flags[net].discovery.revealed,false);
});

test("worlds with the earlier transfer already complete move existing template Actors in place", async () => {
  const {gm, values} = environment();
  gm.isActiveGM = true;
  values.set("apTransferComplete", true);
  const template = {id:"original", name:"Custom terminal", folder:null, flags:{[net]:{templateType:"computer"}}};
  const runner = {id:"runner", folder:null};
  game.actors.set(template.id,template);
  game.actors.set(runner.id,runner);
  await migrateAccessPoints();
  const destination = game.folders.get(template.folder);
  assert.equal(destination.name,"Access Points");
  assert.equal(destination.folder.name,"NETTools");
  assert.equal(game.actors.get("original"),template);
  assert.equal(template.name,"Custom terminal");
  assert.equal(runner.folder,null);
  assert.equal(game.actors.size,2);
  template.folder = "later-gm-choice";
  await migrateAccessPoints();
  assert.equal(template.folder,"later-gm-choice");
});
