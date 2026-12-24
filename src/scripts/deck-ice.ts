import {gear,currentDeck} from "./deck-gear.js";
import {installedPrograms,activeProgram,nativeProgramClass,blackIceActorSource} from "./native-net.js";
import {runnerBody,runnersFor} from "./run-party.js";
import {physicalScene} from "./access.js";
import type {IceAttackProfile} from "./ice-attack-profile.js";

const prefix="flags.pneuma-nettools.";
const get=(o:object,key:string)=>foundry.utils.getProperty(o,key);
export function deployedBy(token:TokenDocument){
  const scene=token.parent;
  if(!scene || get(token,prefix+"generatedIce"))return;
  const native="flags."+(game.system?.id??"cyberpunk-red-core")+".";
  const avatar=get(token,native+"netrunnerTokenId");
  if(!avatar)return;
  const run=runnersFor(scene).find(r=>r.avatarId===avatar);
  if(!run)return;
  const actor=runnerBody(scene,run,physicalScene(scene))?.actor;
  if(!actor || currentDeck(actor)?.id!==get(token,native+"sourceCyberdeckId"))return;
  const item=installedPrograms(actor).find(i=>i.uuid===get(token,native+"programUUID") && activeProgram(i) &&
    nativeProgramClass(i)==="Black ICE" && get(i,native+"biTokenId")===token.id);
  if(!item)return;
  const kind=blackIceActorSource(item)?.slice(4) ?? item.name.toLowerCase().trim().replace(/\.+$/,"");
  return {actor,item,run,kind};
}
export function netIceKind(token:TokenDocument) {
  if (get(token,prefix+"typhoidMary")) return "typhoid-mary";
  const identity=deployedBy(token)?.kind ?? get(token,prefix+"generatedIce.kind") ??
    get(token.actor ?? {},prefix+"bundledActor") ?? token.actor?.name ?? token.name;
  return String(identity).trim().toLowerCase().replace(/^ice-/,"").replace(/\.+$/,"");
}
export function iceProfileForDeck(token:TokenDocument,base:IceAttackProfile):IceAttackProfile{
  const owner=deployedBy(token);
  if(!owner)return base;
  const {actor,item,run,kind}=owner;
  if(kind==="raven" && gear(actor,"aerie"))return {...base,effects:base.effects.map(effect=>
    effect.kind==="program" && effect.target==="defender"?{...effect,action:"destroy"}:effect)};
  const mist=kind==="wisp" && gear(actor,"mist");
  if(mist)return {...base,damage:mist+"d6"};
  const growth=get(item,prefix+"feline") as {run:string;dice:number}|undefined;
  if(kind==="sabertooth" && gear(actor,"feline") && growth?.run===run.id)
    return {...base,damage:base.damage+"+"+growth.dice+"d6"};
  return base;
}
export function deckSpeed(token:TokenDocument){
  const owner=deployedBy(token);
  return owner?.kind==="killer" ? gear(owner.actor,"bushido") : 0;
}
export async function rewardDestruction(token:TokenDocument){
  const owner=deployedBy(token);
  if(!owner)return;
  const {actor,item,run,kind}=owner;
  const bonus=kind==="sabertooth" && gear(actor,"feline");
  if(bonus){
    const previous=get(item,prefix+"feline") as {run:string;dice:number}|undefined;
    const dice=(previous?.run===run.id?previous.dice:0)+bonus;
    await item.update({[prefix+"feline"]:{run:run.id,dice}});
    return "Feline Instinct: +"+dice+"d6 this run.";
  }
  if(kind==="dragon" && token.actor && gear(actor,"hangry")){
    const max=Number(get(token.actor,"system.stats.rez.max")??get(item,"system.rez.max"));
    if(max>0){
      await token.actor.update({"system.stats.rez.value":max} as Record<string,unknown>);
      await item.update({"system.rez.value":max} as Record<string,unknown>);
      return "Hangry Hangry Dragon restored full REZ.";
    }
  }
}
