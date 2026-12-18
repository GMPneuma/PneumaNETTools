import {partyFor} from "./run-party.js";
import {changesSeatFields} from "./netarch/changed-fields.js";

// Store documents, never snapshots of budgets, grants or sessions. Re-read inside GM jobs.
const active=new Set<Scene>();
const byToken=new Map<string,Set<Scene>>();
const byCombat=new Map<string|null,Set<Scene>>();
const cleanup=new Map<Scene,()=>void>();
let ready=false;

function add<K>(index:Map<K,Set<Scene>>,key:K,scene:Scene) {
  const bucket=index.get(key) ?? new Set<Scene>();
  bucket.add(scene);
  index.set(key,bucket);
  return ()=>{
    bucket.delete(scene);
    if (!bucket.size) index.delete(key);
  };
}

function remove(scene:Scene) {
  cleanup.get(scene)?.();
  cleanup.delete(scene);
  active.delete(scene);
}

function index(scene:Scene) {
  remove(scene);
  const members=partyFor(scene)?.members;
  if (!members?.length) return;
  active.add(scene);
  const drop:Array<()=>void>=[];
  for (const member of members) {
    drop.push(add(byCombat,member.combatId,scene),add(byToken,member.bodyUuid,scene));
    if (member.accessPointUuid) drop.push(add(byToken,member.accessPointUuid,scene));
  }
  cleanup.set(scene,()=>drop.forEach(fn=>fn()));
}

export function registerRunIndex() {
  Hooks.once("ready",()=>{
    for (const scene of game.scenes ?? []) index(scene);
    ready=true;
  });
  Hooks.on("createScene",index);
  Hooks.on("deleteScene",remove);
  Hooks.on("updateScene",(scene,changes)=>{
    if (changesSeatFields(changes,["flags.pneuma-nettools.run"])) index(scene);
  });
}

function all():Scene[] { return game.scenes?.contents ?? Array.from(game.scenes ?? []); }
export const activeScenes=():Iterable<Scene>=>ready ? active : all();
export const tokenScenes=(uuid:string):Iterable<Scene>=>ready ? byToken.get(uuid) ?? [] : all();
export const combatScenes=(id:string|null):Iterable<Scene>=>ready ? byCombat.get(id) ?? [] :
  all().filter(scene=>partyFor(scene)?.members.some(member=>member.combatId===id));
