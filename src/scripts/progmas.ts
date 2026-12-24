import {physicalScene} from "./access.js";
import {currentDeck,installedHardware} from "./deck-gear.js";
import {activeProgram,changeProgram,destroyInstalledProgram,installedPrograms,nativeProgramClass} from "./native-net.js";
import {netIceKind} from "./deck-ice.js";
import {mapFor,tokenRoom} from "./net-session.js";
import {nodeTurn,runnerBody,runnersFor,type NetRun} from "./run-party.js";
import {saveChecked} from "./persistence.js";

export type Portal = {obstruction:string;floor:string;owner:string;program:string;allowed:string[]};
export type Swarm = {controller:string;victim:string;turn:string;changes:Record<string,boolean>;lockRound?:number;cleaned?:boolean};
export type Possession = {controller:string;victim:string;possessor:string;program:string;recipient?:string};

export function netRunnerActor(scene:Scene,run:NetRun) {
  return runnerBody(scene,run,physicalScene(scene))?.actor;
}

export function portalOpen(scene:Scene,portal:Portal,runnerOrProgram:string) {
  const runners=runnersFor(scene);
  const owner=runners.find(run=>run.id===portal.owner && !run.exiting);
  const program=owner && installedPrograms(netRunnerActor(scene,owner)).find(item=>item.id===portal.program);
  if (!owner || !program || !activeProgram(program)) return false;
  const possession=programPossessed(scene,owner,program);
  if (possession) return runners.some(run=>run.id===possession.recipient && run.avatarId===runnerOrProgram);
  return portal.allowed.includes(runnerOrProgram);
}

export function portalOnRoute(scene:Scene,run:NetRun) {
  const token=scene.tokens.get(run.avatarId);
  const current=token && tokenRoom(scene,token);
  const rooms=mapFor(scene)?.rooms;
  const parents=new Set<string>();
  let id=current?.parentId;
  while (id && !parents.has(id)) {
    parents.add(id);
    id=rooms?.find(room=>room.id===id)?.parentId;
  }
  return (run.session?.portals ?? []).filter(portal=>parents.has(portal.floor) &&
    !run.session?.unlocked.includes(portal.obstruction) && (portal.allowed.includes(run.avatarId) || portalOpen(scene,portal,run.avatarId)));
}

export function borrowedPrograms(scene:Scene,run:NetRun,turn:string) {
  const members=runnersFor(scene);
  return (run.session?.swarms ?? []).filter(swarm=>swarm.controller===run.id && swarm.turn===nodeTurn(turn))
    .flatMap(swarm=>{
      const owner=members.find(member=>member.id===swarm.victim && !member.exiting);
      const actor=owner && netRunnerActor(scene,owner);
      return owner && actor ? installedPrograms(actor).filter(item=>nativeProgramClass(item)!=="Black ICE" &&
        !programPossessed(scene,owner,item))
        .map(item=>({item,owner,actor,swarm})) : [];
    });
}

export function programPossessed(scene:Scene,owner:NetRun,item:Item) {
  return activePossessions(scene,owner).find(link=>link.victim===owner.id && link.program===item.id);
}

export function activePossessions(scene:Scene,run:NetRun) {
  const members=runnersFor(scene);
  return (run.session?.possessions ?? []).filter(link=>{
    const controller=members.find(member=>member.id===link.controller && !member.exiting);
    const possessor=controller && installedPrograms(netRunnerActor(scene,controller)).find(item=>item.id===link.possessor);
    return !!possessor && activeProgram(possessor);
  });
}

export function effectivePrograms(actor:Actor,scene?:Scene) {
  const installed=installedPrograms(actor).filter(item=>activeProgram(item));
  if (!scene) return installed;
  const members=runnersFor(scene);
  const member=members.find(run=>netRunnerActor(scene,run)?.uuid===actor.uuid);
  if (!member?.session?.possessions?.length && !member?.session?.swarms?.length) return installed;
  const links=activePossessions(scene,member);
  const swarms=(member.session?.swarms ?? []).filter(link=>!link.cleaned);
  const retained=installed.filter(item=>!links.some(link=>link.victim===member.id && link.program===item.id) &&
    !swarms.some(link=>link.victim===member.id && item.id && link.changes[item.id]));
  for (const link of links) {
    const source=members.find(run=>run.id===link.victim);
    const item=source && installedPrograms(netRunnerActor(scene,source)).find(item=>item.id===link.program && activeProgram(item));
    if (item && link.recipient===member.id && ["Booster","Defender"].includes(nativeProgramClass(item) ?? "")) retained.push(item);
  }
  for (const link of swarms.filter(link=>link.controller===member.id)) {
    const source=members.find(run=>run.id===link.victim);
    if (!source) continue;
    for (const item of installedPrograms(netRunnerActor(scene,source))) {
      if (item.id && link.changes[item.id] && activeProgram(item) && !retained.includes(item)) retained.push(item);
    }
  }
  return retained;
}

export function programOwner(actor:Actor,item:Item) {
  return item.parent instanceof Actor ? item.parent : actor;
}

export function swarmLocked(run:NetRun,item:Item,combat?:Combat) {
  return !!combat?.started && (run.session?.swarms ?? []).some(swarm=>swarm.victim===run.id &&
    swarm.lockRound===combat.round && combat.combatant?.id===run.combatantId && Object.hasOwn(swarm.changes,item.id ?? ""));
}

export async function expireSwarm(scene:Scene,run:NetRun,combat:Combat) {
  const rows=run.session?.swarms?.filter(link=>link.victim===run.id && !link.cleaned &&
    link.lockRound!==undefined && (combat.round ?? 0)>=link.lockRound) ?? [];
  if (!rows.length) return;
  const actor=netRunnerActor(scene,run);
  if (!actor) return;
  for (const link of rows) {
    for (const item of installedPrograms(actor)) {
      if (item.id && link.changes[item.id] && activeProgram(item)) await changeProgram(actor,item,false);
    }
  }
  const swarms=run.session!.swarms!.map(link=>rows.includes(link) ? {...link,cleaned:true} : link);
  await saveChecked(scene,{"flags.pneuma-nettools.run.shared.swarms":swarms});
  return swarms;
}

export async function settlePossessions(scene:Scene,departing:NetRun) {
  const members=runnersFor(scene);
  const victim=netRunnerActor(scene,departing);
  for (const link of activePossessions(scene,departing)) {
    if (!victim || link.victim!==departing.id) continue;
    const controller=members.find(member=>member.id===link.controller);
    const owner=controller && netRunnerActor(scene,controller);
    const original=installedPrograms(victim).find(item=>item.id===link.program && activeProgram(item));
    const copy=installedPrograms(owner).find(item=>item.id===link.possessor);
    if (!owner || !original || !copy) continue;
    const source=original.toObject();
    const previous=copy.toObject();
    const system={...source.system,isRezzed:false};
    const sourceFlag="flags.pneuma-nettools.blackIceActorSource";
    const blackIceSource=foundry.utils.getProperty(source,sourceFlag);
    await copy.update({name:source.name,img:source.img,system,...(blackIceSource ? {[sourceFlag]:blackIceSource} : {})});
    try {
      await changeProgram(victim,original,false,undefined,{jackingOut:true});
      await removeInstalledItem(victim,original);
    } catch (error) {
      await copy.update({name:previous.name,img:previous.img,system:previous.system});
      throw error;
    }
  }
}

export async function removeInstalledItem(actor:Actor,item:Item) {
  const deck=currentDeck(actor) as (ReturnType<typeof currentDeck> & {uninstallItems?(items:Item[]):Promise<unknown>});
  await deck?.uninstallItems?.([item]);
  await item.delete();
}

export const isMary=(token:TokenDocument) => String(token.actor?.type).toLowerCase()==="blackice" && netIceKind(token)==="typhoid-mary";

export async function maryDetonation(target:TokenDocument,attacker:Actor,source?:Item,zap=false) {
  if (!isMary(target)) return "";
  if (source) {
    await destroyInstalledProgram(attacker,source);
    return "Typhoid Mary destroyed the attacking program.";
  }
  if (!zap) return "";
  const programs=installedPrograms(attacker);
  const hardware=installedHardware(currentDeck(attacker));
  const candidates=programs.length ? programs : hardware;
  const selected=candidates[Math.floor(Math.random()*candidates.length)];
  if (!selected) return "Typhoid Mary found no program or hardware to destroy.";
  if (programs.length) {
    const {preventRandom}=await import("./deck-recovery.js");
    if (await preventRandom(attacker)) return "Snaketrap prevented Typhoid Mary's program destruction.";
    await destroyInstalledProgram(attacker,selected);
  } else await removeInstalledItem(attacker,selected);
  return "Typhoid Mary destroyed "+selected.name+".";
}
