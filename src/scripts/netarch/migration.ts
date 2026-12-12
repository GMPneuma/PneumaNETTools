import {MODULE_ID} from "./constants.js";
import type {ScannerSettings,APType} from "./data.js";
import {ensureNETToolsFolder,WORLD_FOLDERS} from "./world-folders.js";

const legacy="pneuma-scenetools";
const keys: (keyof ScannerSettings)[]=["apTypes","revealStyle","visionRadius","scannerRadius","showRevealAll","autoPulse","pulseCount","pulseDuration","autoScanner","netarchColors"];
const get=(obj:object,path:string)=>foundry.utils.getProperty(obj,path);
function image(src:string|null|undefined) {
  return src?.replace(/^modules\/pneuma-scenetools\/assets\/(computer|camera|turret|door|alarm|generic)\.svg$/, "modules/pneuma-nettools/assets/$1.svg");
}
function copyFlags(doc:object,keys:string[],target="",source="") {
  const update:Record<string,unknown>={};
  for(const key of keys) {
    const value=get(doc,source+"flags."+legacy+"."+key);
    const dest=target+"flags."+MODULE_ID+"."+key;
    if(value!==undefined && get(doc,dest)===undefined) update[dest]=value;
  }
  return update;
}
const apKeys=["accessPoint","type","version","netarch","discovery","pulse","showName"];

export async function migrateAccessPoints() {
  if (!game.user?.isActiveGM) return;
  if (game.settings!.get(MODULE_ID,"apTransferComplete")) {
    await moveAccessPointTemplates();
    return;
  }
  const settings=game.settings!;
  const world=settings.storage.get("world") as {contents:{key:string;value:unknown}[]};
  for (const key of keys) {
    const old=world.contents.find(setting=>setting.key===legacy+"."+key);
    if(!old || world.contents.some(setting=>setting.key===MODULE_ID+"."+key)) continue;
    let value=old.value;
    if(typeof value==="string") {try {value=JSON.parse(value);} catch { /* Already decoded text setting. */ }}
    if(key==="apTypes" && value && typeof value==="object" && "entries" in value && Array.isArray(value.entries))
      value={entries:value.entries.map((row:APType)=>({...row,img:image(row.img)}))};
    await settings.set(MODULE_ID,key,value as ScannerSettings[typeof key]);
  }
  for(const actor of game.actors ?? []) {
    if(!get(actor,"flags."+legacy+".templateType")) continue;
    const changes={...copyFlags(actor,["templateType"]),...copyFlags(actor,apKeys,"prototypeToken.","prototypeToken.")};
    if(actor.img!==image(actor.img)) changes.img=image(actor.img);
    const texture=actor.prototypeToken.texture.src;
    if(texture!==image(texture)) changes["prototypeToken.texture.src"]=image(texture);

    if(Object.keys(changes).length) await actor.update(changes);
  }
  for(const scene of game.scenes ?? []) {
    const changes=copyFlags(scene,["unassignedColor"]);
    if(Object.keys(changes).length) await scene.update(changes);
    const tokens=scene.tokens.contents.flatMap(token=>{
      if(!get(token,"flags."+legacy+".accessPoint")) return [];
      const changes=copyFlags(token,apKeys);
      if(token.texture.src!==image(token.texture.src)) changes["texture.src"]=image(token.texture.src);
      return Object.keys(changes).length ? [{_id:token.id!,...changes}] : [];
    });
    if(tokens.length) await scene.updateEmbeddedDocuments("Token",tokens);
  }
  await moveAccessPointTemplates();
  await settings.set(MODULE_ID,"apTransferComplete",true);
}

async function moveAccessPointTemplates() {
  const settings = game.settings!;
  if (settings.get(MODULE_ID, "apTemplateFoldersMoved")) return;
  const templates = game.actors?.filter(actor => !!get(actor, "flags." + MODULE_ID + ".templateType")) ?? [];
  if (templates.length) {
    const folder = await ensureNETToolsFolder("Actor", WORLD_FOLDERS.netarchAPs);
    const moves = templates.filter(actor => actor.folder?.id !== folder.id)
      .map(actor => ({_id: actor.id!, folder: folder.id}));
    if (moves.length) await Actor.updateDocuments(moves);
  }
  await settings.set(MODULE_ID, "apTemplateFoldersMoved", true);
}