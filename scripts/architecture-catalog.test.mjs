import assert from "node:assert/strict";
import {access, cp, mkdtemp, readdir, readFile, rm} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
import {extractPack} from "@foundryvtt/foundryvtt-cli";
import {beforeEach, test} from "node:test";
import {ensureBundledNetActors} from "../dist/scripts/bundled-net-actors.js";
import {importLegacyProgramArtwork, netDefinitions, registerReferenceSettings} from "../dist/scripts/reference-settings.js";
import {
  catalogRevision, customEntry, customField, customIceProfile, DEFAULT_OBJECTS, objectCatalog, registerObjectCatalog,
  playerIceArtwork, rootArtwork, ROOT_ART, saveObjectCatalog, setCustomTemplate,
} from "../dist/scripts/architecture-catalog.js";
import {iceStats, newIceEffect, stockIceProfiles} from "../dist/scripts/ice-attack-profile.js";
import {changeProgram} from "../dist/scripts/native-net.js";

let stored, registration;
beforeEach(() => {
  let serial = 0;
  globalThis.foundry = {utils: {randomID: () => String(++serial)}};
  globalThis.game = {
    user: {isGM: true},
    settings: {
      register(scope, key, options) {
        assert.equal(scope + "." + key, "pneuma-nettools.objectCatalog");
        registration = options;
        stored = structuredClone(options.default);
      },
      get: () => stored,
      async set(scope, key, value) {
        assert.equal(scope + "." + key, "pneuma-nettools.objectCatalog");
        stored = structuredClone(value);
        return value;
      },
    },
  };
  registerObjectCatalog();
});

test("catalog uses native floor, ICE and artwork identifiers, with a separate Root marker", () => {
  assert.equal(registration.scope, "world");
  assert.deepEqual(stored, {overrides: {}, custom: []});
  const entries = objectCatalog();
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  const floor = "CPR.netArchitecture.floor.options.";
  for (const id of ["password", "file", "controlnode"]) {
    const entry = entries.find(entry => entry.id === id);
    assert.equal(entry.native.content, floor + id);
    assert.equal(entry.native.blackice, "--");
    assert.equal(entry.fields.find(field => field.key === "dv").type, "number");
  }
  for (const name of ["Asp", "Dragon", "Giant", "Hellhound", "Killer", "Kraken", "Liche", "Raven", "Sabertooth", "Scorpion", "Skunk", "Wisp"]) {
    const entry = entries.find(entry => entry.id === "ice-" + name.toLowerCase());
    assert.deepEqual(entry.native, {content: "CPR.global.programClass.blackice", blackice: floor + "blackIce." + name.toLowerCase()});
    assert.equal(entry.art, "icons/svg/item-bag.svg");
  }
  assert.equal(entries.find(entry => entry.id === "blackice").native.blackice, "--");
  assert.equal(entries.find(entry => entry.id === "demon-imp").native, undefined);
  assert.equal(entries.some(entry => entry.id === "root"), false);
  assert.equal(rootArtwork(), ROOT_ART);
});

test("stock and custom ICE keep a world actor reference and use its current portrait", async () => {
  game.actors = [{uuid:"Actor.asp",type:"blackIce",img:"asp.webp"}];
  const entries = objectCatalog();
  const asp = entries.find(entry=>entry.id==="ice-asp");
  const custom = customEntry();
  setCustomTemplate(custom,"blackice");
  asp.actorUuid = custom.actorUuid = "Actor.asp";
  asp.playerArt="player-asp.webp";
  custom.playerArt="custom-ice.webp";
  await saveObjectCatalog([...entries,custom],ROOT_ART,catalogRevision());
  game.actors[0].img = "new.webp";
  for (const id of [asp.id,custom.id]) {
    const entry = objectCatalog().find(entry=>entry.id===id);
    assert.equal(entry.art,"new.webp");
    assert.equal(entry.actorUuid,"Actor.asp");
    assert.deepEqual(entry.fields.map(field=>field.key),["name"]);
  }
  assert.equal(playerIceArtwork("Asp", "asp"),"player-asp.webp");
  assert.equal(playerIceArtwork("Custom program", "asp"),"custom-ice.webp");
  assert.equal(playerIceArtwork("Wisp", "wisp"),undefined);
  const draft=objectCatalog();
  delete draft.find(entry=>entry.id===asp.id).playerArt;
  await saveObjectCatalog(draft,ROOT_ART,catalogRevision());
  assert.equal(stored.overrides[asp.id].playerArt,undefined);
  const demon = entries.find(entry => entry.id === "demon-efreet");
  assert.deepEqual(demon.fields.filter(field => field.stat).map(field => field.key),
    ["interface", "actions", "combatNumber", "maxRez"]);
});

test("Rezzing Wisp creates a separate token on the runner's floor before marking the program rezzed", async () => {
  foundry.utils.getProperty=(doc,path)=>path.split(".").reduce((value,key)=>value?.[key],doc);
  stored.overrides["ice-wisp"]={actorUuid:"Actor.custom",playerArt:"player-wisp.webp"};
  const template={id:"custom",uuid:"Actor.custom",name:"Custom Wisp",type:"blackIce",
    system:{class:"antipersonnel",stats:{per:4,spd:4,atk:4,def:2,rez:{max:15,value:7}},notes:"GM notes"},
    img:"architecture-wisp.webp",prototypeToken:{texture:{src:"architecture-wisp.webm"}}};
  game.actors=[template];
  const system="cyberpunk-red-core";
  const tokens=[];
  const scene={id:"net",grid:{size:100},tokens,flags:{"pneuma-nettools":{runMap:{rooms:[
    {id:"runner-floor",bounds:[0,0,200,100]},
    {id:"next-floor",bounds:[200,0,400,100]},
  ]}}},
  async createEmbeddedDocuments(type,[data]){
    assert.equal(type,"Token");
    assert.equal(program.system.isRezzed,false);
    const token={id:"deployed",actor:{type:"blackIce"},...data};
    tokens.push(token);
    return [token];
  }};
  const avatar={parent:scene,id:"avatar",disposition:1,_source:{x:100,y:0,elevation:4,width:1,height:1},
    getCenterPoint:({x,y,elevation})=>({x:x+50,y:y+50,elevation})};
  const program={name:"Wisp",uuid:"Actor.runner.Item.wisp",system:{class:"blackice",isRezzed:false,rez:{value:15,max:15}},
    flags:{[system]:{}},async update(changes){
      this.lastUpdate=changes;
      this.system.isRezzed=changes["system.isRezzed"];
      this.flags[system]={biTokenId:changes[`flags.${system}.biTokenId`],sceneId:changes[`flags.${system}.sceneId`]};
    }};
  const actor={getEquippedCyberdeck:()=>({id:"runner-deck",async rezProgram(){assert.fail("Catalog actor rezzes through NET Tools");}})};
  await changeProgram(actor,program,true,avatar);
  const [token]=tokens;
  assert.equal(token.actorId,"custom");
  assert.equal(token.actorLink,false);
  assert.equal(token.hidden,false);
  assert.deepEqual([token.x,token.y,token.elevation],[0,0,4]);
  assert.equal(token.texture.src,"player-wisp.webp");
  assert.deepEqual(token.delta.system.stats.rez,program.system.rez);
  assert.deepEqual(token.flags[system],{netrunnerTokenId:"avatar",sourceCyberdeckId:"runner-deck",programUUID:program.uuid,sceneId:scene.id});
  assert.equal(program.system.isRezzed,true);
  assert.deepEqual(program.flags[system],{biTokenId:"deployed",sceneId:"net"});
  assert.equal(template.prototypeToken.texture.src,"architecture-wisp.webm");

  delete stored.overrides["ice-wisp"].playerArt;
  tokens.length=0;
  program.system.isRezzed=false;
  await changeProgram(actor,program,true,avatar);
  assert.equal(tokens[0].texture.src,"architecture-wisp.webm");

  program.system.isRezzed=false;
  program.flags["pneuma-nettools"]={blackIceActorSource:"ice-wisp"};
  program.name="Customized program name";
  program.system.rez={value:0,max:0};
  await changeProgram(actor,program,true,avatar);
  const firstSpawn=tokens.at(-1);
  assert.deepEqual(firstSpawn.delta.system, {
    class:"antipersonnel",notes:"GM notes",stats:{per:4,spd:4,atk:4,def:2,rez:{max:15,value:15}},
  });
  assert.equal(program.lastUpdate["system.def"],2);
  assert.deepEqual(program.lastUpdate["system.rez"],{max:15,value:15});

  program.system.isRezzed=false;
  template.system.stats.def=7;
  firstSpawn.delta.system.stats.rez.value=3;
  await changeProgram(actor,program,true,avatar);
  const nextSpawn=tokens.at(-1);
  assert.equal(nextSpawn.delta.system.stats.def,7);
  assert.equal(nextSpawn.delta.system.stats.rez.value,15);
  assert.equal(firstSpawn.delta.system.stats.def,2);
  assert.equal(firstSpawn.delta.system.stats.rez.value,3);
  assert.equal(template.system.stats.rez.value,7);

  program.system.isRezzed=false;
  program.flags["pneuma-nettools"]={blackIceActorSource:"ice-typhoid-mary"};
  await assert.rejects(changeProgram(actor,program,true,avatar),/Choose another configured Black ICE/);
  await changeProgram(actor,program,true,avatar,{disguise:"ice-wisp"});
  const mary=tokens.at(-1);
  assert.equal(mary.name,"Wisp");
  assert.equal(mary.texture.src,"architecture-wisp.webm");
  assert.equal(mary.flags["pneuma-nettools"].typhoidMary,true);
  assert.deepEqual(mary.delta.system.stats,{per:4,spd:4,atk:4,def:7,rez:{max:1,value:1}});
  program.flags["pneuma-nettools"]={blackIceActorSource:"ice-wisp"};
  program.system.isRezzed=false;
  game.actors=[];
  await assert.rejects(changeProgram(actor,program,true,avatar),/Assign a Black ICE actor/);
  game.actors=[template];
  scene.createEmbeddedDocuments=async()=>[];
  await assert.rejects(changeProgram(actor,program,true,avatar),/Could not rez Customized program name/);
  assert.equal(program.system.isRezzed,false);
});

test("the bundled compendium has one actor-backed two-slot program for each stock Black ICE", async () => {
  const manifest=JSON.parse(await readFile(new URL("../dist/module.json",import.meta.url)));
  const pack=manifest.packs.find(pack=>pack.name==="black-ice-programs");
  assert.equal(pack.type,"Item");
  assert.equal(pack.ownership.PLAYER,"OBSERVER");
  assert.ok(manifest.packFolders.find(folder=>folder.name==="NetTools")?.packs.includes(pack.name));
  assert.equal(pack.banner,"modules/pneuma-nettools/assets/PneumaCompendiumBanner.png");
  await access(new URL("../dist/assets/PneumaCompendiumBanner.png",import.meta.url));
  const packPath=resolve(import.meta.dirname,"../dist",pack.path);
  const files=await readdir(packPath);
  assert.ok(files.includes("CURRENT"));
  assert.ok(files.some(file=>/^\d+\.log$/.test(file)));
  assert.equal(files.some(file=>["LOCK","LOG","LOG.old"].includes(file)),false);
  const prefix=resolve(tmpdir(),"pnt-ice-pack-test-");
  const extracted=await mkdtemp(prefix);
  const packCopy=resolve(extracted,"pack");
  const items=[];
  try {
    await cp(packPath,packCopy,{recursive:true});
    await extractPack(packCopy,resolve(extracted,"items"),{
      transformEntry(item,context) {
        assert.equal(context.documentType,"Item");
        items.push(item);
        return false;
      },
    });
  } finally {
    if (extracted.startsWith(prefix)) await rm(extracted,{recursive:true,force:true});
  }
  const stock=DEFAULT_OBJECTS.filter(entry=>entry.id.startsWith("ice-"));
  assert.deepEqual(items.map(item=>item.name).sort(),stock.map(entry=>entry.label).sort());
  for (const item of items) {
    const kind=item.name.toLowerCase().replaceAll(" ","-");
    assert.equal(item.type,"program");
    assert.equal(item.flags["pneuma-nettools"].blackIceActorSource,"ice-"+kind);
    assert.equal(item.img,["gremlin","shade","typhoid-mary","watcher"].includes(kind) ? stock.find(entry=>entry.id==="ice-"+kind).art :
      `systems/cyberpunk-red-core/icons/compendium/blackice/${kind}.webp`);
    assert.deepEqual(item.system,{
      class:"blackice",size:2,isRezzed:false,per:0,spd:0,atk:0,def:0,rez:{value:0,max:0},
      damage:{standard:"",blackIce:""},
    });
  }
});

test("custom ICE saves multiple typed effects and keeps all ten stats selectable", async () => {
  const custom = customEntry();
  setCustomTemplate(custom,"blackice");
  custom.iceProfile={target:"program",damage:" 4D6+2 ",destroyAtZero:true,effects:[
    {...newIceEffect("stats"),stats:Object.keys(iceStats),minimum:0},
    {...newIceEffect("checks"),checks:["slide","backdoor","defense"]},
    {...newIceEffect("program"),action:"derez",target:"hit",count:3},
    {...newIceEffect("restrict"),duration:"rounds",time:"2d6",jackOut:false},
    newIceEffect("ignite"),newIceEffect("actions"),newIceEffect("eject"),
    {kind:"manual",text:" Resolve the alarm. "},
  ]};
  await saveObjectCatalog([...objectCatalog(),custom],ROOT_ART,catalogRevision());
  const loaded=objectCatalog().find(entry=>entry.id===custom.id);
  const saved=customIceProfile(custom.id);
  assert.deepEqual(loaded.iceProfile,saved);
  assert.equal(saved.damage,"4d6+2");
  assert.equal(saved.effects[0].stats.length,10);
  assert.equal(saved.effects[2].count,1);
  assert.equal(saved.effects[7].text,"Resolve the alarm.");
  assert.equal(stockIceProfiles.size,16);
  loaded.iceProfile.damage="@dice";
  await assert.rejects(saveObjectCatalog([loaded],ROOT_ART,catalogRevision()),/Damage must be/);
  loaded.iceProfile.damage="";
  loaded.iceProfile.effects[0].stats=[];
  await assert.rejects(saveObjectCatalog([loaded],ROOT_ART,catalogRevision()),/Select at least one valid stat/);
  loaded.iceProfile.effects[0].stats=["int"];
  loaded.iceProfile.target="personnel";
  await assert.rejects(saveObjectCatalog([loaded],ROOT_ART,catalogRevision()),/eligible target/);
  assert.deepEqual(customIceProfile(custom.id),saved);
});

test("the bundled Actors appear under NETTools and supply the default named ICE links", async t => {
  const folder = new URL("../dist/assets/net-actors/", import.meta.url);
  const templates = JSON.parse(await readFile(new URL("actors.json", folder), "utf8"));
  const counts = {BlackICE:16, Blanks:16, Cameras:3, Demon:3, NetObjects:4};
  for (const [name, count] of Object.entries(counts)) {
    assert.equal(templates.filter(template => template.folder === name).length, count);
  }
  assert.equal(templates.length, 42);
  const artworkOnly=templates.filter(({actor})=>["blackIce","demon"].includes(actor.type));
  assert.equal(artworkOnly.length,36);
  for (const {id,actor} of artworkOnly) {
    assert.equal(actor.system,undefined,id);
    assert.equal(actor.prototypeToken.delta,undefined,id);
    assert.deepEqual(actor.items,[],id);
    assert.deepEqual(actor.effects,[],id);
  }
  const prefix = "modules/pneuma-nettools/assets/net-actors/";
  const paths = new Set(templates.flatMap(({actor}) => [actor.img, actor.prototypeToken.texture.src]));
  assert.equal(paths.size, 71);
  for (const path of paths) {
    if (path===DEFAULT_OBJECTS.find(entry=>entry.id==="blackice").art) continue;
    assert.ok(path.startsWith(prefix));
    await access(new URL(path.slice(prefix.length), folder));
  }
  const readProperty = (obj, path) => path.split(".").reduce((value, key) => value?.[key], obj);
  Object.assign(foundry.utils, {getRoute: path => path, getProperty: readProperty});
  Object.assign(game, {actors:[], folders:[]});
  globalThis.CONST = {DOCUMENT_OWNERSHIP_LEVELS:{NONE:0}};
  globalThis.Folder = {create: async data => {
    const folder = {...data, id:String(game.folders.length + 1), folder:game.folders.find(row => row.id === data.folder)};
    game.folders.push(folder);
    return folder;
  }};
  let batches = 0;
  globalThis.Actor = {createDocuments: async rows => {
    batches++;
    for (const row of rows) game.actors.push({...row, uuid:"Actor." + (game.actors.length + 1)});
  }};
  t.mock.method(globalThis, "fetch", async path => {
    assert.equal(path, prefix + "actors.json");
    return {ok:true, json:async () => structuredClone(templates)};
  });
  await ensureBundledNetActors();
  assert.equal(batches, 0);
  game.user.isActiveGM = true;
  await Promise.all([ensureBundledNetActors(), ensureBundledNetActors()]);
  assert.equal(batches, 5);
  assert.equal(game.actors.length, 42);
  const root = game.folders.find(folder => folder.name === "NETTools");
  for (const [name, count] of Object.entries(counts)) {
    const folder = game.folders.find(folder => folder.name === name && folder.folder === root);
    assert.equal(game.actors.filter(actor => actor.folder === folder.id).length, count);
  }
  const cameras = game.actors.filter(actor => actor.flags["pneuma-nettools"].bundledActor.startsWith("camera-"));
  assert.deepEqual(cameras.map(actor => actor.prototypeToken.sight.angle), [45, 90, 135]);
  for (const camera of cameras) {
    assert.equal(camera.type, "mook");
    assert.equal(camera.prototypeToken.sight.enabled, true);
    assert.equal(camera.prototypeToken.sight.range, 20);
    assert.equal(camera.prototypeToken.actorLink, false);
    assert.equal(camera.prototypeToken.lockRotation, false);
    assert.equal(camera.prototypeToken.flags?.["pneuma-nettools"]?.accessPoint, undefined);
  }
  cameras[0].prototypeToken.sight.range = 30;
  const asp = game.actors.find(actor => actor.flags["pneuma-nettools"].bundledActor === "ice-asp");
  asp.img = "worlds/custom-asp.webp";
  asp.system={stats:{atk:99}};
  await ensureBundledNetActors();
  assert.equal(asp.system.stats.atk,99);
  assert.equal(cameras[0].prototypeToken.sight.range, 30);
  assert.equal(batches, 5);
  const entries = objectCatalog();
  assert.equal(entries.filter(entry => entry.id.startsWith("ice-") && entry.actorUuid).length, 16);
  const entry = entries.find(entry => entry.id === "ice-asp");
  assert.equal(entry.actorUuid, asp.uuid);
  assert.equal(entry.art, asp.img);
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.equal(stored.overrides["ice-asp"], undefined);
  game.actors.push({uuid:"Actor.custom", type:"blackIce", img:"worlds/custom.webp"});
  entry.actorUuid = "Actor.custom";
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.equal(objectCatalog().find(entry => entry.id === "ice-asp").actorUuid, "Actor.custom");
  delete entry.actorUuid;
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.equal(objectCatalog().find(entry => entry.id === "ice-asp").actorUuid, asp.uuid);
});

test("program portraits are bundled as artwork and preserve world customizations", async () => {
  const values=new Map();
  game.settings={register:(_scope,key,config)=>values.set(key,structuredClone(config.default)),get:(_scope,key)=>values.get(key),
    async set(_scope,key,value){values.set(key,value);}};
  registerReferenceSettings();
  const programs=netDefinitions("programs");
  assert.equal(programs.length,23);
  assert.equal(programs.find(entry=>entry.id==="superballs").programClass,"Booster");
  assert.equal(programs.find(entry=>entry.id==="shadow").programClass,"Attacker");
  for (const entry of programs.filter(entry=>!["superballs","shadow","portal","reflector","multishot","murphy","possessor","swarm"].includes(entry.id))) {
    assert.match(entry.art,/\/art\/Programs\/[^/]+\.webp$/);
    const file=entry.art.split("/").at(-1);
    await access(new URL(`../dist/assets/net-actors/art/Programs/${file}`,import.meta.url));
  }
  const legacy=(key,img)=>({img,flags:{"pneuma-nettools":{bundledActor:"program-"+key}}});
  game.user.isActiveGM=true;
  game.actors=[legacy("armor","worlds/test/legacy-armor.webp"),legacy("shield","worlds/test/legacy-shield.webp"),
    legacy("sword","worlds/test/legacy-sword.webp")];
  const saved=values.get("programs");
  saved.find(entry=>entry.id==="shield").art="worlds/test/catalog-shield.webp";
  saved.find(entry=>entry.id==="sword").art=null;
  await importLegacyProgramArtwork();
  const artwork=id=>netDefinitions("programs").find(entry=>entry.id===id)?.art;
  assert.equal(artwork("armor"),"worlds/test/legacy-armor.webp");
  assert.equal(artwork("shield"),"worlds/test/catalog-shield.webp");
  assert.match(artwork("sword"),/\/Programs\/sword\.webp$/);
  values.get("programs").find(entry=>entry.id==="armor").art=null;
  await importLegacyProgramArtwork();
  assert.match(artwork("armor"),/\/Programs\/armor\.webp$/);
  assert.equal(game.actors.length,3);
});

test("built-in type labels and art preserve native mappings, and ignored placement values create no overrides", async () => {
  const draft = objectCatalog();
  const password = draft.find(entry => entry.id === "password");
  password.label = " Vault password ";
  password.art = "worlds/vault/lock.webp";
  password.fields.find(field => field.key === "dv").initial = "14";
  assert.equal(objectCatalog().find(entry => entry.id === "password").label, "Password");
  await saveObjectCatalog(draft, "worlds/vault/root.webp", catalogRevision());
  assert.deepEqual(stored.overrides, {
    password: {label: "Vault password", art: "worlds/vault/lock.webp", defaults:{dv:14}},
  });
  const saved = objectCatalog().find(entry => entry.id === "password");
  assert.equal(saved.fields.find(field => field.key === "dv").initial, 14);
  assert.equal(saved.native.content, "CPR.netArchitecture.floor.options.password");
  assert.equal(rootArtwork(), "worlds/vault/root.webp");
  await saveObjectCatalog(structuredClone(DEFAULT_OBJECTS), ROOT_ART, catalogRevision());
  assert.deepEqual(stored, {overrides: {}, custom: []});
});

test("custom definitions and property keys survive label, artwork and default changes", async () => {
  const custom = customEntry();
  const field = customField();
  Object.assign(field, {label: "Charges", type: "number", initial: "2", instanceOnly: false});
  Object.assign(custom, {label: "Sensor grid", art: "worlds/vault/grid.webp"});
  custom.fields.push(field);
  const draft = [...objectCatalog(), custom];
  await saveObjectCatalog(draft, ROOT_ART, catalogRevision());
  const reopened = objectCatalog();
  const sensor = reopened.find(entry => entry.id === custom.id);
  assert.equal(sensor.native, undefined);
  const charges = sensor.fields.find(value => value.key === field.key);
  assert.equal(charges.initial, 2);
  sensor.label = "Tripwire grid";
  sensor.art = "worlds/vault/tripwire.webp";
  charges.label = "Remaining charges";
  charges.initial = 0;
  await saveObjectCatalog(reopened, ROOT_ART, catalogRevision());
  assert.equal(stored.custom[0].id, custom.id);
  assert.deepEqual(stored.custom[0].fields.find(value => value.key === field.key), {
    key: field.key, label: "Remaining charges", type: "number", initial: 0, instanceOnly: false,
  });
});

test("custom types reuse standard properties and preserve extra properties and defaults across a type change", async () => {
  const entry = customEntry();
  assert.equal(entry.template, "architecture");
  const extra = customField();
  entry.fields.push(extra);
  const templates = ["password", "file", "controlnode", "blackice", "demon"];
  for (const template of templates) {
    setCustomTemplate(entry, template);
    const exemplar = template === "blackice" ? "ice-asp" : template === "demon" ? "demon-imp" : template;
    const standard = DEFAULT_OBJECTS.find(value => value.id === exemplar);
    assert.deepEqual(entry.fields, [...standard.fields, extra]);
    assert.notEqual(entry.fields[0], standard.fields[0]);
    assert.equal(entry.group, "Custom");
    assert.equal(entry.native, undefined);
  }

  setCustomTemplate(entry, "blackice");

  setCustomTemplate(entry, "demon");
  entry.fields.find(field => field.key === "actions").initial = "3";
  await saveObjectCatalog([...objectCatalog(), entry], ROOT_ART, catalogRevision());
  const reopened = objectCatalog().find(value => value.id === entry.id);
  assert.equal(reopened.template, "demon");
  assert.equal(reopened.fields.find(field => field.key === "actions").initial, 3);
  assert.equal(reopened.fields.some(field => field.key === "atk"), false);
  setCustomTemplate(reopened, "blackice");
  assert.deepEqual(reopened.fields.filter(field => field.stat).map(field => field.label), []);

  assert.deepEqual(reopened.fields.at(-1), extra);
});

test("legacy entries keep their properties until a type is chosen, and retain their identity and defaults after conversion", async () => {
  const description = {key: "description", label: "Description", type: "multiline", initial: "Legacy notes"};
  const extra = {key: "attr-legacy", label: "Channels", type: "number", initial: 2};
  const legacy = {id: "custom-existing", label: "Switchboard", art: "worlds/net/switch.webp", group: "Custom", fields: [description, extra]};
  stored.custom = [structuredClone(legacy)];
  const draft = objectCatalog();
  const entry = draft.find(value => value.id === legacy.id);
  assert.equal(entry.template, undefined);
  assert.equal(entry.templateDefaults.description, "Legacy notes");
  const name = {key: "name", label: "Name", type: "text", initial: "", instanceOnly: true};
  const instanceExtra = {...extra, instanceOnly: true, initial: ""};
  assert.deepEqual(entry.fields, [name, {...description, instanceOnly: true, initial: ""}, instanceExtra]);
  await saveObjectCatalog(draft, ROOT_ART, catalogRevision());
  assert.equal(stored.custom[0].fields.find(field => field.key === extra.key).initial, 2);
  assert.equal(stored.custom[0].fields.find(field => field.key === "description").initial, "Legacy notes");

  setCustomTemplate(entry, "controlnode");
  entry.fields.find(field => field.key === "dv").initial = 10;
  await saveObjectCatalog(draft, ROOT_ART, catalogRevision());
  const converted = objectCatalog().find(value => value.id === legacy.id);
  assert.equal(converted.template, "controlnode");
  assert.equal(converted.art, legacy.art);
  assert.equal(converted.fields.some(field => field.key === "description"), false);
  assert.equal(stored.custom[0].templateDefaults.description, "Legacy notes");
  assert.deepEqual(converted.fields.find(field => field.key === extra.key), instanceExtra);
  assert.equal(converted.fields.find(field => field.key === "dv").initial, 10);
});

test("only reusable fields provide defaults and retired catalog values survive saving", async () => {
  const oldDefaults = {
    password: {name: "Gate 9", guards: "Records", description: "Private", dv: 12},
    file: {name: "Briefing", copy: "Copied", contents: "Old report", description: "Archives"},
    controlnode: {controller: "Raven", device: "Main turret", operation: "Sentry", dv: 10},
    "demon-imp": {nodes: "Lobby", description: "Watch", interface: 3},
    blackice: {class: "antiprogram", atk: 5, effect: "Legacy generic ICE"},
    demon: {interface: 5, actions: 3},
  };
  for (const [id, defaults] of Object.entries(oldDefaults)) stored.overrides[id] = {defaults};
  const entries = objectCatalog();
  const get = id => entries.find(entry => entry.id === id);
  const keys = (entry, instance) => entry.fields.filter(field => !!field.instanceOnly === instance).map(field => field.key);
  for (const id of ["password", "file", "controlnode", "blackice", "demon"]) assert.deepEqual(keys(get(id), false), []);
  assert.deepEqual(keys(get("password"), true), ["name", "dv"]);
  assert.deepEqual(keys(get("file"), true), ["name", "dv", "journalPageUuid"]);
  assert.deepEqual(keys(get("controlnode"), true), ["name", "dv", "tokenUuid", "playerMovement"]);
  assert.deepEqual(keys(get("demon-imp"), true), ["name"]);
  assert.deepEqual(keys(get("ice-asp"), true), ["name"]);
  for (const entry of entries) {
    assert.ok(keys(entry, true).includes("name"));
    assert.equal(keys(entry, true).includes("description"),false);
  }
  assert.ok(entries.every(entry => entry.fields.every(field => !field.instanceOnly || field.key === "dv" || field.initial === "")));
  assert.equal(get("demon-imp").fields.find(field => field.key === "interface").initial, 3);
  get("password").label = "Checkpoint";
  get("password").fields.find(field => field.key === "dv").initial = 14;
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  for (const [id, defaults] of Object.entries(oldDefaults)) {
    assert.deepEqual(stored.overrides[id].defaults, id === "password" ? {...defaults,dv:14} : defaults);
  }
});

test("custom subtypes keep older defaults through type changes without seeding new placements", async () => {
  const defaults = {name: "Old relay", device: "Vault door", controller: "Admin", operation: "Unlock", contents: "Map", dv: 8};
  stored.custom = [{id: "custom-node", label: "Relay", group: "Custom", art: "relay.webp",
    template: "controlnode", templateDefaults: {...defaults}, fields: []}];
  const entries = objectCatalog(), entry = entries.find(entry => entry.id === "custom-node");
  const initial = key => entry.fields.find(field => field.key === key)?.initial;
  assert.equal(initial("dv"), 8);
  assert.equal(initial("controller"), undefined);
  assert.equal(initial("operation"), undefined);
  assert.equal(initial("device"), undefined);
  assert.equal(initial("name"), "");
  setCustomTemplate(entry, "file");
  assert.deepEqual(entry.fields.map(field => field.key), ["name", "dv", "journalPageUuid"]);
  assert.equal(initial("journalPageUuid"), "");
  setCustomTemplate(entry, "controlnode");
  const {newFloorObject}=await import("../dist/scripts/architecture-model.js");
  assert.equal(newFloorObject(entry).properties.playerMovement,"rotate");
  assert.equal(initial("device"), undefined);
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.deepEqual(stored.custom[0].templateDefaults, defaults);
});

test("invalid defaults, duplicated IDs, non-GM writes and stale drafts do not replace saved changes", async () => {
  const revision = catalogRevision();
  const draft = objectCatalog();
  const field = draft.find(entry => entry.id === "demon-imp").fields.find(field => field.key === "interface");
  for (const invalid of ["abc", -1, Infinity]) {
    field.initial = invalid;
    await assert.rejects(saveObjectCatalog(draft, ROOT_ART, revision), /numeric default/);
    assert.equal(catalogRevision(), revision);
  }
  field.initial = "";
  await assert.rejects(saveObjectCatalog([...draft, draft[0]], ROOT_ART, revision), /Duplicate/);
  game.user.isGM = false;
  await assert.rejects(saveObjectCatalog(draft, ROOT_ART, revision), /Only a GM/);
  game.user.isGM = true;
  field.initial = 4;
  await saveObjectCatalog(draft, ROOT_ART, revision);
  assert.deepEqual(stored.overrides["demon-imp"].defaults, {interface: 4});
  await assert.rejects(saveObjectCatalog(draft, "old.webp", revision), /Another GM/);
  assert.equal(rootArtwork(), ROOT_ART);
});

test("custom properties start per placement and explicitly fixed properties retain their values", async () => {
  const entry = customEntry();
  const field = customField();
  assert.equal(field.instanceOnly, true);
  entry.fields.push(field);
  const entries = [...objectCatalog(), entry];
  field.initial = "Draft placeholder";
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  const reopen = () => objectCatalog().find(e => e.id === entry.id);
  const attr = e => e.fields.find(f => f.key === field.key);
  assert.equal(attr(reopen()).initial, "");
  field.instanceOnly = false;
  field.initial = "Fixed material";
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.equal(attr(reopen()).instanceOnly, false);
  assert.equal(attr(reopen()).initial, "Fixed material");
  field.instanceOnly = true;
  field.initial = "Unsaved value";
  await saveObjectCatalog(entries, ROOT_ART, catalogRevision());
  assert.equal(attr(reopen()).initial, "");
  assert.equal(attr(stored.custom[0]).initial, "Fixed material");
  assert.equal(attr(stored.custom[0]).instanceOnly, true);
});

test("an empty legacy DV uses the initial default and invalid catalog DVs cannot be saved",async()=>{
  stored.overrides.file={defaults:{dv:""}};
  const entries=objectCatalog(), field=entries.find(entry=>entry.id==="file").fields.find(field=>field.key==="dv");
  assert.equal(field.initial,6);
  for(const invalid of [3,21,6.5]){
    field.initial=invalid;
    await assert.rejects(saveObjectCatalog(entries,ROOT_ART,catalogRevision()),/numeric default/);
  }
});
