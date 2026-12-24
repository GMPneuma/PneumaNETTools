import {saveChecked} from "./persistence.js";
import {netActionContent} from "./net-exchange.js";
import { physicalScene } from "./access.js";
import { activeProgram, installedPrograms } from "./native-net.js";
import { netCheck, type NetRoll, type NetRollOptions } from "./net-roll.js";
import { runnersFor, type NetRun } from "./run-party.js";
import { MODULE_ID } from "./run-channel.js";
import { programProfile } from "./net-session.js";
import { deployedBy, netIceKind } from "./deck-ice.js";
import {effectivePrograms} from "./progmas.js";
import {netDefinitions} from "./reference-settings.js";

const get=(doc:object,path:string)=>foundry.utils.getProperty(doc,path);
export const stealthPath="flags."+MODULE_ID+".stealthUserId";
export const interfaceRank=(actor:Actor)=>Number(get(actor.items?.get(String(get(actor,"system.roleInfo.activeNetRole"))) ?? {},"system.rank")) || 0;

export function programCheckAdjustment(actor:Actor,subject:string,scene?:Scene,definitions?:ReturnType<typeof netDefinitions>) {
  const key="bonuses."+subject;
  const owned=installedPrograms(actor).filter(item=>activeProgram(item));
  const programs=effectivePrograms(actor,scene);
  if (owned.length || programs.length) definitions ??= netDefinitions("programs");
  return [...new Set([...owned,...programs])].reduce((sum,item)=>{
    const configured=programProfile(item,definitions)?.mechanics?.outcomes.filter(outcome=>outcome.operation==="checkModifier" && outcome.subject===subject)
      .reduce((total,outcome)=>total+(Number(outcome.value)||0),0);
    if (configured===undefined) return sum;
    const existing=owned.includes(item) ? Array.from(item.effects ?? []).filter(effect=>effect.transfer && !effect.disabled)
      .flatMap(effect=>effect.changes).filter(change=>change.key===key).reduce((total,change)=>total+(Number(change.value)||0),0)
      : 0;
    return sum+(programs.includes(item) ? configured : 0)-existing;
  },0);
}

export function netBonus(actor:Actor,subject:"cloak"|"pathfinder"|"speed",scene?:Scene) {
  return (Number(get(actor,"bonuses."+subject)) || 0)+programCheckAdjustment(actor,subject,scene);
}

export function netWatchers(scene:Scene, body:TokenDocument) {
  const members=runnersFor(scene);
  const physical=physicalScene(scene);
  return Array.from(scene.tokens).flatMap(token=>{
    if (!token.actor || token.actor.uuid===body.actor?.uuid) return [];
    if (String(token.actor.type).toLowerCase()==="blackice") {
      const owner=deployedBy(token);
      if (netIceKind(token)!=="watcher" || !(Number(get(token.actor,"system.stats.rez.value"))>0) ||
        owner?.run.bodyUuid===body.uuid || owner && token.disposition===body.disposition && body.disposition>0) return [];
      return [{token,actor:token.actor,rank:5}];
    }
    const member=members.find(run=>run.avatarId===token.id);
    if (member?.bodyUuid===body.uuid) return [];
    const demon=String(token.actor.type).toLowerCase()==="demon";
    if (!demon && token.disposition===body.disposition && body.disposition>0) return [];
    const actor=member && !member.resident ? physical?.tokens.find(candidate=>candidate.uuid===member.bodyUuid)?.actor : token.actor;
    if (!actor) return [];
    const raw=demon ? get(actor,"system.stats.interface") : undefined;
    const rank=demon ? Number(typeof raw==="object" && raw ? (raw as {value:number}).value : raw) : interfaceRank(actor);
    return Number.isFinite(rank) && rank>0 ? [{token,actor,rank}] : [];
  });
}

export function isStealthed(scene:Scene, run:NetRun) {
  const avatar=scene.tokens.get(run.avatarId);
  return !!avatar && get(avatar,stealthPath)===run.userId;
}

export async function breakNetStealth(scene:Scene, run:NetRun) {
  const avatar=scene.tokens.get(run.avatarId);
  if (avatar && isStealthed(scene,run)) await saveChecked(avatar,{["flags."+MODULE_ID+".-=stealthUserId"]:null});
}

export async function stealthEntry(scene:Scene,body:TokenDocument,options:NetRollOptions) {
  const roll=await netCheck([{label:"Interface",value:interfaceRank(body.actor!)}],options);
  const opponents=[];
  for (const {rank} of netWatchers(scene,body)) opponents.push(await netCheck([{label:"Interface",value:rank}]));
  return {roll,opponents,hidden:opponents.every(watcher=>roll.total>watcher.total)};
}

export async function postStealthCheck(userId:string,title:string,hidden:boolean,roll:NetRoll,opponents:NetRoll[],actor?:Actor) {
  const content=netActionContent(title,hidden ? "Undetected" : "Detected",roll,opponents);
  const whisper=Array.from(game.users ?? []).filter(user=>user.id===userId || user.isGM).map(user=>user.id!);
  await ChatMessage.create({content,whisper,speaker:{actor:actor?.id,alias:actor?.name},
    flags:{[MODULE_ID]:{space:"netspace",header:{title,action:title,attackerName:actor?.name}}}}).catch(console.error);
}
