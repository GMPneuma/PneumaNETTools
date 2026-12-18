import {MODULE_ID,sendCommand} from "./run-channel.js";
import type {APOperation} from "./netarch/actions.js";

const settings=["netActions","programs","objectCatalog","apTypes","sceneBackgrounds","deckOptions","pathfinderDiscovery","netarchColors"] as const;
type Key=typeof settings[number];
type Value<K extends Key>=SettingConfig[`pneuma-nettools.${K}`];
type SettingEdit={kind:"setting";key:Key;value:Value<Key>;previous?:string;uuid?:string};
export type Edit=SettingEdit|{kind:"points";documents:string[];operation:APOperation}|{kind:"build";scene:string;item:string};

// Only the active GM reads and modifies shared data. Keep unrelated AP batches independent.
const writers=new Map<string,Promise<void>>();
export async function serialize<T>(keys:string[],work:()=>Promise<T>) {
  const task=Promise.all(keys.map(key=>writers.get(key))).then(()=>{
    if (!game.user?.isGM || game.users?.activeGM && game.users.activeGM.id!==game.user.id)
      throw Error("The active GM changed. Try again.");
    return work();
  });
  const tail=task.then(()=>{},()=>{});
  for (const key of keys) writers.set(key,tail);
  try {return await task;}
  finally {for (const key of keys) if (writers.get(key)===tail) writers.delete(key);}
}
export const remoteGM=()=>!!game.users?.activeGM && game.users.activeGM.id!==game.user?.id;
export function forward(edit:Edit){
  if (!game.user?.isGM) throw Error("Only a GM may make this change.");
  return sendCommand({action:"gmEdit",edit,sceneId:"",runId:null,bodyUuid:null,accessPointUuid:null,total:null,turnKey:""});
}

export async function applyRemote(edit:Edit){
  if (!game.user?.isActiveGM) throw Error("The active GM changed. Try again.");
  if (edit.kind==="points") {
    const {applyRemoteAP}=await import("./netarch/actions.js");
    await applyRemoteAP(edit.documents,edit.operation);
  } else if (edit.kind==="build") {
    const {generateScene}=await import("./architecture-scene.js");
    const scene=await fromUuid(edit.scene),item=await fromUuid(edit.item);
    if (!(scene instanceof Scene) || !(item instanceof Item) || String(item.type)!=="netarch") throw Error("NetArch unavailable.");
    await generateScene(scene,item);
  } else if (edit.kind==="setting") await applySetting(edit);
  else throw Error("Unknown GM edit.");
}

export function saveSetting<K extends Key>(key:K,value:Value<K>,previous?:string,uuid?:string) {
  const edit:SettingEdit={kind:"setting",key,value:structuredClone(value),previous,uuid};
  return remoteGM() ? forward(edit) : applySetting(edit);
}

function applySetting({key,value,previous,uuid}:SettingEdit) {
  if (!settings.includes(key)) throw Error("Unknown NETTools setting.");
  return serialize([key],async()=>{
    const current=game.settings!.get(MODULE_ID,key);
    let next=value;
    let snapshot=JSON.stringify(current);
    if (key==="pathfinderDiscovery") {
      next=[...((current ?? []) as Value<"pathfinderDiscovery">).filter(row=>row.architectureUuid!==uuid),...value as Value<"pathfinderDiscovery">];
    } else if (key==="netarchColors") {
      const rows=(current as Value<"netarchColors">)?.entries ?? [];
      next={entries:[...rows.filter(row=>row.uuid!==uuid),...(value as Value<"netarchColors">).entries]};
    } else if (key==="deckOptions") {
      const gear=(current ?? {}) as Value<"deckOptions">;
      snapshot=JSON.stringify(Object.keys(value).map(id=>gear[id]));
      next={...gear,...value as Value<"deckOptions">};
    }
    if (previous!==undefined && snapshot!==previous) throw Error("Another GM changed these settings. Reopen the editor before saving.");
    const expected=JSON.stringify(next);
    await game.settings!.set(MODULE_ID,key,next);
    if (JSON.stringify(game.settings!.get(MODULE_ID,key))!==expected) throw Error("Foundry did not save "+key+". Check the settings.");
  });
}
