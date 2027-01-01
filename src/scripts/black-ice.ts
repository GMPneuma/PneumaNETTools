import {changesSeatFields} from "./netarch/changed-fields.js";
import {saveChecked} from "./persistence.js";
import {combatScenes} from "./run-index.js";
import {deployedBy,deckSpeed,iceProfileForDeck,netIceKind,rewardDestruction} from "./deck-ice.js";
import {preventRandom} from "./deck-recovery.js";
import {brainMultiplier,gear} from "./deck-gear.js";
import {offerDamage, type PendingDamage} from "./net-damage.js";
import { combatMatchesMeatspace, meatspaceCombat, physicalScene } from "./access.js";
import { enlistNetDemons } from "./jack-initiative.js";
import { finishExchange, openExchange, type NetExchange } from "./net-exchange.js";
import { netCheck, netRollOptions, rollNetInitiative, withNetLuck, type NetDamageRoll, type NetRollOptions } from "./net-roll.js";
import { activeProgram, brainDamageReduction, runnerHpPath, changeProgram, derezBoosters, destroyInstalledProgram, installedPrograms, nativeProgramClass, nativeRezDamage } from "./native-net.js";
import { planNetEffects } from "./net-effects.js";
import type {Outcome} from "./reference-mechanics.js";
import { avatarRoom, roomBounds, tokenRoom } from "./net-session.js";
import { MODULE_ID, onGMQueue, sceneResources } from "./run-channel.js";
import { memberOf, runnersFor, runnerBody as resolveBody, type NetRun } from "./run-party.js";
import { breakNetStealth, isStealthed, netBonus, netWatchers, postStealthCheck } from "./net-stealth.js";
import { customIceProfile } from "./architecture-catalog.js";
import {defaultIceProfile, iceChecks, iceFireLevels, nativeIceClass, stockIceProfiles, type IceAttackProfile, type IceCheck, type IceEffect} from "./ice-attack-profile.js";
import {effectivePrograms,isMary,maryDetonation} from "./progmas.js";

const scope="flags."+MODULE_ID+".";
const engagementPath=scope+"iceEngagement";
const combatantPath=scope+"iceCombatant";
const initiativePath=scope+"iceInitiativePending";
const stealthCheckPath=scope+"iceStealthCheck";
const stealthPassedPath=scope+"iceStealthPassed";
const exitPath=scope+"unsafeExit";
const checkedFloorPath=scope+"iceCheckedFloor";
const pursuitAction="pneuma-ice-pursuit";
declare global {
  interface FlagConfig {
    Combat: {"pneuma-nettools": {iceEncounter:string|null;iceInitiativePending?:boolean|string}};
    Combatant: {"pneuma-nettools": {iceCombatant?:{sceneId:string|null;iceId:string|null};iceRunner?:string;initiativeUser?:string;autoDemon?:boolean;actions?:unknown}};
  }
}
const get=(doc:object,path:string)=>foundry.utils.getProperty(doc,path);
type Engagement={runId:string;combatId:string;rowId:string;targetIceId?:string;lastRound?:number;pending?:NetExchange;slideFloor?:string;
  originalScale?:{x:number;y:number};seenBeforeAmbush?:boolean;openingAmbush?:boolean};
const engagement=(token:TokenDocument)=>get(token,engagementPath) as Engagement|undefined;
const runnerBody=(scene:Scene,run:NetRun)=>resolveBody(scene,run,physicalScene(scene));
const isICE=(token:TokenDocument)=>String(token.actor?.type).toLowerCase()==="blackice" && (!!get(token,scope+"generatedIce")||!!deployedBy(token));
const isLive=(token:TokenDocument)=>isICE(token) && !token.hidden && Number(get(token.actor!,"system.stats.rez.value"))>0;
const stat=(actor:Actor, key:string)=>{
  const value=get(actor,"system.stats."+key);
  return Number((typeof value==="object" && value ? (value as {value:number}).value : value) ?? 0) || 0;
};
const interfaceRank=(actor:Actor)=>Number(get(actor.items.get(String(get(actor,"system.roleInfo.activeNetRole"))) ?? {},"system.rank")) || 0;

function attackProfile(ice:TokenDocument, exchange?:NetExchange) {
  if (exchange?.iceProfile) return exchange.iceProfile;
  const kind=get(ice,scope+"generatedIce.kind");
  const custom=typeof kind==="string" && kind.startsWith("custom-") ? customIceProfile(kind) : undefined;
  if (custom) return custom;
  const stock=stockIceProfiles.get(netIceKind(ice));
  const target=nativeIceClass(ice.actor);
  return stock ? iceProfileForDeck(ice,{...stock,target:stock.target==="program" ? "program" : target}) : defaultIceProfile(target);
}

function programToken(ice:TokenDocument,program:Item) {
  if (nativeProgramClass(program)!=="Black ICE") return;
  const flags="flags."+(game.system?.id ?? "cyberpunk-red-core");
  const sceneId=get(program,flags+".sceneId");
  if (sceneId && sceneId!==ice.parent?.id) return;
  const id=get(program,flags+".biTokenId");
  if (typeof id==="string") return ice.parent?.tokens.get(id);
}

function programDefense(ice:TokenDocument,program:Item) {
  const token=programToken(ice,program);
  return token?.actor ? stat(token.actor,"def") : Number(get(program,"system.def")) || 0;
}

function targetablePrograms(ice:TokenDocument,actor:Actor) {
  return installedPrograms(actor).filter(program=>activeProgram(program) && (
    nativeProgramClass(program)!=="Black ICE" || !!programToken(ice,program)?.actor));
}

function randomProgram(ice:TokenDocument,actor:Actor) {
  const programs=targetablePrograms(ice,actor).filter(program=>nativeProgramClass(program)!=="Black ICE");
  return programs[Math.floor(Math.random()*programs.length)];
}

function targetIce(ice:TokenDocument,data:Engagement) {
  const token=data.targetIceId && ice.parent?.tokens.get(data.targetIceId);
  if (!token || !isLive(token)) return;
  const owner=deployedBy(token);
  return {token,program:owner?.item};
}

function opposingIce(ice:TokenDocument,other:TokenDocument) {
  const defending=(token:TokenDocument)=>deployedBy(token)?.run.netOwner ?? !!get(token,scope+"generatedIce");
  return defending(ice)!==defending(other);
}

const die=async(formula:string)=>Number.isFinite(Number(formula)) ? Number(formula) : (await new Roll(formula).evaluate()).total!;

async function iceDamageSpec(profile:IceAttackProfile,actor:Actor,program?:Item,iceTarget=false,scene?:Scene) {
  const rez=!!program || iceTarget;
  if (!profile.damage || !rez && profile.target==="program") return;
  return {formula:profile.damage,label:rez ? "REZ Damage" : profile.directHP ? "HP Damage" : "Brain Damage",
    multiplier:rez || profile.directHP ? 1 : brainMultiplier(actor),reduction:rez || profile.directHP ? 0 : await brainDamageReduction(actor,effectivePrograms(actor,scene))};
}

async function damageIceToken(actor:Actor,amount:number) {
  const previous=stat(actor,"rez");
  const rez=Math.max(0,previous-amount);
  await saveChecked(actor,{"system.stats.rez.value":rez});
  return {previous,rez};
}

async function damageProgram(ice:TokenDocument,actor:Actor,program:Item,amount:number,jackingOut=false) {
  const token=programToken(ice,program);
  if (token?.actor) {
    const previous=stat(token.actor,"rez");
    const rez=Math.max(0,previous-amount);
    const old=get(program,"system.rez.value");
    await saveChecked(program,{"system.rez.value":rez});
    try { await saveChecked(token.actor,{"system.stats.rez.value":rez}); }
    catch (error) {
      if (get(program,"system.rez.value")===rez) await saveChecked(program,{"system.rez.value":old});
      throw error;
    }
    if (!rez && activeProgram(program)) await changeProgram(actor,program,false,undefined,{jackingOut});
    return {previous,rez};
  }
  const previous=Number(get(program,"system.rez.value"));
  await nativeRezDamage(actor,program,amount,jackingOut);
  return {previous,rez:Number(get(program,"system.rez.value"))};
}

export async function applyProgramEffect(actor:Actor,effect:Extract<IceEffect,{kind:"program"}>,program?:Item,jackingOut=false) {
  const candidates=installedPrograms(actor).filter(item=>{
    const kind=nativeProgramClass(item);
    if (effect.action==="derez" && !activeProgram(item)) return false;
    if (effect.target==="hit") return item.id===program?.id;
    if (effect.target==="defender") return kind==="Defender" && activeProgram(item);
    if (!effect.includeIce && kind==="Black ICE") return false;
    return effect.target==="installed" || activeProgram(item);
  });
  const details:string[]=[];
  while (candidates.length && details.length<effect.count) {
    const [selected]=candidates.splice(Math.floor(Math.random()*candidates.length),1);
    if (!selected) break;
    if (effect.action==="destroy" && effect.target!=="hit" && await preventRandom(actor)) {details.push("Snaketrap prevented destruction.");continue;}
    if (effect.action==="destroy") await destroyInstalledProgram(actor,selected,jackingOut);
    else await changeProgram(actor,selected,false,undefined,{jackingOut});
    details.push(selected.name+(effect.action==="destroy" ? " destroyed." : " derezzed."));
  }
  return details;
}

export async function igniteRunner(actor:Actor,effect:Extract<IceEffect,{kind:"ignite"}>) {
  if (effect.respectInsulation && gear(actor,"insulation")) return "Insulation prevented fire.";
  const severity=effect.severity ?? "mild";
  const name="On Fire ("+iceFireLevels[severity]+")";
  const fire=CONFIG.statusEffects?.find(status=>status.name===name || severity==="mild" && status.id==="onfire");
  if (!fire?.id) return "Apply "+name+" to the runner.";
  if (!actor.effects.some(effect=>!effect.disabled && effect.statuses.has(fire.id!)))
    await actor.createEmbeddedDocuments("ActiveEffect",[{name,img:fire.img,statuses:[fire.id]}]);
  return name+".";
}

const checkEffectPath=scope+"iceCheckEffect";
function checksFromIce(ice:TokenDocument) {
  return get(ice,checkEffectPath) as {runId:string;modifiers:Partial<Record<IceCheck,number>>}|undefined;
}

async function timedEffects(profile:IceAttackProfile) {
  const effects:{outcome:Outcome;value:number;time:number}[]=[];
  for (const operation of profile.nextTurnRestrictions ?? []) {
    effects.push({outcome:{operation,target:"netrunner",duration:"nextTurn",onlyOnTurn:true},value:0,time:0});
  }
  for (const effect of profile.effects) {
    if (effect.kind==="actions") {
      effects.push({outcome:{operation:"actionModifier",target:"netrunner",duration:"nextTurn",minimum:effect.minimum},
        value:await die(effect.amount),time:0});
    } else if (effect.kind==="stats" || effect.kind==="restrict") {
      const {duration}=effect;
      const time=duration==="nextTurn" ? 0 : Math.max(1,await die(effect.time));
      if (effect.kind==="stats") {
        const value=await die(effect.amount);
        for (const subject of effect.stats)
          effects.push({outcome:{operation:"statModifier",target:"netrunner",duration,subject,minimum:effect.minimum ?? undefined},value,time});
      } else {
        if (effect.movement) effects.push({outcome:{operation:"restrictMovement",target:"netrunner",duration},value:0,time});
        if (effect.jackOut) effects.push({outcome:{operation:"restrictExit",target:"netrunner",duration},value:0,time});
      }
    }
  }
  return effects;
}

async function applyHit(ice:TokenDocument,actor:Actor,run:Pick<NetRun,"id"|"combatId">,profile:IceAttackProfile,
  program?:Item,damage?:PendingDamage,iceTarget?:TokenDocument,jackingOut=false) {
  const details:string[]=[];
  let brain=false;
  const damageRolls:NetDamageRoll[]=[];
  const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  const effects=iceTarget ? profile.effects.filter(effect=>effect.kind==="manual" || effect.kind==="program" && effect.target==="hit") : profile.effects;
  const planned=planNetEffects(actor,ice.name,await timedEffects({...profile,effects,
    ...(program || iceTarget ? {nextTurnRestrictions:undefined} : {})}),combat);
  if (!program && !iceTarget && profile.derezBoosters) details.push(await derezBoosters(actor));
  if (!program && !iceTarget) for (const effect of effects) {
    if (effect.kind==="program") details.push(...await applyProgramEffect(actor,effect,undefined,jackingOut));
  }
  const recorded=damage?.rolls?.[0];
  if (recorded && damage) {
    const amount=Math.max(0,recorded.total);
    const {reduction}=damage.specs[0]!;
    damageRolls.push(recorded);
    if (program) {
      const struck=programToken(ice,program);
      const {previous,rez}=await damageProgram(ice,actor,program,amount,jackingOut);
      if (Number.isFinite(previous-rez)) details.push(program.name+" lost "+(previous-rez)+" REZ.");
      if (previous>0 && !rez && struck && isMary(struck)) {
        const attacker=deployedBy(ice);
        if (attacker) details.push(await maryDetonation(struck,attacker.actor,attacker.item));
        else if (ice.actor) await damageIceToken(ice.actor,stat(ice.actor,"rez"));
      }
      if (rez===0) {
        if (profile.destroyAtZero) {
          await destroyInstalledProgram(actor,program,jackingOut);
          details.push(program.name+" destroyed.");
          const bonus=await rewardDestruction(ice);
          if(bonus)details.push(bonus);
        } else details.push(program.name+" derezzed.");
      }
    } else if (iceTarget?.actor) {
      const {previous,rez}=await damageIceToken(iceTarget.actor,amount);
      details.push(iceTarget.name+" lost "+(previous-rez)+" REZ.");
      const attacker=deployedBy(ice);
      if (previous>0 && !rez && attacker && isMary(iceTarget))
        details.push(await maryDetonation(iceTarget,attacker.actor,attacker.item));
      if (!rez) details.push(iceTarget.name+" derezzed.");
    } else {
      const hp=get(actor,runnerHpPath);
      const applied=Math.max(0,amount-reduction)*(damage.specs[0]!.multiplier ?? 1);
      if (typeof hp==="number" && Number.isFinite(hp)) {
        await saveChecked(actor,{[runnerHpPath]:Math.max(0,hp-applied)} as Record<string,unknown>);
        brain=!profile.directHP && applied>0 && hp>0;
        details.push(actor.name+" lost "+Math.min(hp,applied)+" HP.");
      } else details.push("HP unavailable. GM must apply "+applied+(profile.directHP ? " damage directly to HP." : " brain damage."));
    }
  }
  let eject=false;
  const modifiers:Partial<Record<IceCheck,number>>={};
  const hasCheckTarget=!!checksFromIce(ice) || !!get(ice,scope+"skunkTarget");
  for (const effect of effects) {
    if (effect.kind==="program" && program) details.push(...await applyProgramEffect(actor,effect,program,jackingOut));
    if (effect.kind==="ignite") details.push(await igniteRunner(actor,effect));
    if (effect.kind==="checks" && !hasCheckTarget) {
      const value=await die(effect.amount);
      for (const check of effect.checks) modifiers[check]=(modifiers[check] ?? 0)+value;
    }
    if (effect.kind==="eject") {
      if (gear(actor,"barrier")) details.push("KRASH Barrier prevented disconnection.");
      else eject=true;
    }
    if (effect.kind==="manual") details.push(effect.text);
  }
  if (Object.keys(modifiers).length) {
    await ice.update({[checkEffectPath]:{runId:run.id,modifiers}});
    for (const [check,value] of Object.entries(modifiers) as [IceCheck,number][])
      details.push(iceChecks[check]+" "+(value>0 ? "+" : "")+value+" until "+ice.name+" derezzes.");
  }
  if (planned.data.length) await actor.createEmbeddedDocuments("ActiveEffect",planned.data);
  details.push(...planned.details);
  if (eject) details.push("Unsafe Jack Out.");
  const manualEffect=!damageRolls.length && !profile.effects.length;
  return {detail:manualEffect ? "Resolve the listed effect on the Black ICE sheet." : details.join(" "),eject,damage:damageRolls,brain};
}

export function iceCheckModifier(scene:Scene,run:NetRun,check:string) {
  if (!Object.hasOwn(iceChecks,check)) return 0;
  let modifier=0;
  for (const token of scene.tokens) {
    const data=checksFromIce(token);
    if (data?.runId===run.id && isLive(token)) modifier+=data.modifiers[check as IceCheck] ?? 0;
    else if (check==="slide" && get(token,scope+"skunkTarget")===run.id && isLive(token)) modifier-=2;
  }
  return modifier;
}

function iceCheckTerms(scene:Scene,run:NetRun,check:IceCheck) {
  const value=iceCheckModifier(scene,run,check);
  return value ? [{label:"Black ICE modifier",value}] : [];
}

async function combatFor(scene:Scene,run:NetRun) {
  const physical=physicalScene(scene);
  if (!physical?.id) throw Error("The linked Meatspace scene is unavailable.");
  if (run.combatId) {
    const combat=game.combats?.get(run.combatId);
    if (!combat?.active || !combatMatchesMeatspace(combat,physical)) throw Error("The linked encounter is unavailable.");
    return combat;
  }
  const existing=meatspaceCombat(scene,true);
  const combat=existing ?? await Combat.create({scene:physical.id,active:true,flags:{[MODULE_ID]:{iceEncounter:scene.id}}});
  if (!combat) throw Error("The NET encounter could not be created.");
  let added:Combatant[]=[];
  try {
    const runners=runnersFor(scene);
    const bodies=runners.flatMap(member=>{
      const body=runnerBody(scene,member);
      const row=body && combat.combatants.find(candidate=>candidate.token?.uuid===body.uuid);
      return body?.actor ? [{member,body,row}] : [];
    });
    const missing=bodies.filter(({row})=>!row);
    if (combat.started && missing.length) throw Error("Add the connected runners' meatspace bodies to the encounter first.");
    if (missing.length) added=await combat.createEmbeddedDocuments("Combatant",missing.map(({body,member})=>({tokenId:body.id,sceneId:member.resident ? scene.id : physical.id,
      actorId:body.actorId,flags:{[MODULE_ID]:{iceRunner:member.id,initiativeUser:member.userId}}})));
    if (added.length!==missing.length) throw Error("The NET runners could not enter initiative.");
    const rows=new Map(bodies.flatMap(({member,row})=>{
      const combatant=row ?? added[missing.findIndex(entry=>entry.member.id===member.id)];
      return combatant ? [[member.id,combatant]] as const : [];
    }));
    await saveChecked(scene,{[scope+"run.members"]:runners.map(member=>{
      const row=rows.get(member.id);
      return memberOf(row ? {...member,combatId:combat.id!,combatantId:row.id!} : member);
    })});
    return combat;
  } catch (error) {
    if (!existing) await combat.delete();
    else if (added.length) await combat.deleteEmbeddedDocuments("Combatant",added.map(row=>row.id!));
    throw error;
  }
}

async function sendIceCheck(scene:Scene,run:NetRun,ice:TokenDocument,data:Engagement,speed:boolean) {
  const actor=runnerBody(scene,run)?.actor;
  if (!actor || !ice.actor) return;
  const profile=attackProfile(ice);
  const target=targetIce(ice,data);
  if (data.targetIceId && !target) return;
  const program=target ? target.program : !speed && profile.target==="program" ? randomProgram(ice,actor) : undefined;
  if (!speed && profile.target==="program" && !program && !target) return;
  const roll=await netCheck([{label:speed ? "Speed" : "ATK",value:stat(ice.actor,speed ? "spd" : "atk")+(speed?deckSpeed(ice):0)}],undefined,undefined,speed ? "ICE Speed" : ice.name+" · Attack");
  const pending=await openExchange(scene,run.id,{attack:roll.total,attackBreakdown:roll.breakdown,attackHTML:roll.html,attackDice:roll.diceJSON,
    title:ice.name+(speed ? " Ambush" : " Attack"),attacker:ice.name,target:target?.token.name ?? program?.name ?? actor.name,turn:"",iceProfile:profile,
    ...(target ? {defense:speed ? {label:"ICE Speed",value:stat(target.token.actor!,"spd")+deckSpeed(target.token)} :
      {label:"ICE DEF",value:stat(target.token.actor!,"def")}} :
      program ? {defense:{label:"Program DEF",value:programDefense(ice,program)}} : {}),
    ...(target ? {automaticDefense:true} : {}),
    activity:{id:speed ? "ice-ambush" : "ice-attack",target:ice.id!,targetProgram:program?.id ?? undefined}},actor);
  const seen=get(ice,scope+"iceSeen") as string[]|undefined;
  try {
    await saveChecked(ice,{[engagementPath]:{...data,pending,...(speed && !target ? {seenBeforeAmbush:seen?.includes(run.id) ?? false} : {})},
      ...(speed && !target ? {[scope+"iceSeen"]:[...new Set([...(seen ?? []),run.id])]} : {})});
  }
  catch (error) { await finishExchange(pending,"cancelled"); throw error; }
  if (target) await resolveIceCheck(scene,run,pending.messageId,game.user!,false);
}

export const pursuingIce=(ice:TokenDocument,run:NetRun)=>engagement(ice)?.runId===run.id;
export const pendingIce=(scene:Scene,run:NetRun)=>!!get(scene.tokens.get(run.avatarId) ?? {},exitPath) || !!get(scene.tokens.get(run.avatarId) ?? {},stealthCheckPath) ||
  scene.tokens.some(token=>pursuingIce(token,run) && !!engagement(token)?.pending);

function hasEligibleTarget(ice:TokenDocument,actor?:Actor|null) {
  return attackProfile(ice).target!=="program" || !!actor &&
    targetablePrograms(ice,actor).some(program=>nativeProgramClass(program)!=="Black ICE");
}

function canAmbush(ice:TokenDocument,run:NetRun) {
  const source=deployedBy(ice);
  if (!source) return !run.netOwner;
  if (source.run.id===run.id) return false;
  return attackProfile(ice).target==="program" ? !!source.run.netOwner!==!!run.netOwner : !!run.netOwner && !source.run.netOwner;
}

function waitingIce(scene:Scene,run:NetRun,floorId:string,actor?:Actor|null,passedIds:readonly string[]=[]) {
  return scene.tokens.find(ice=>isLive(ice) && canAmbush(ice,run) && !engagement(ice) && tokenRoom(scene,ice)?.id===floorId &&
    !passedIds.includes(ice.id!) && hasEligibleTarget(ice,actor));
}

export function iceFloorMovementPending(scene:Scene,run:NetRun,floorId?:string) {
  if (pendingIce(scene,run)) return true;
  if (scene.tokens.some(token=>{const data=engagement(token);return data?.runId===run.id && data.openingAmbush===true;})) return true;
  const avatar=scene.tokens.get(run.avatarId);
  if (!avatar || !floorId || get(avatar,checkedFloorPath)===floorId) return false;
  // A second drag can start before the active GM has created the exchange card.
  const passed=get(avatar,stealthPassedPath) as {floorId:string;ids:string[]}|undefined;
  return !!waitingIce(scene,run,floorId,runnerBody(scene,run)?.actor,isStealthed(scene,run) && passed?.floorId===floorId ? passed.ids : []);
}
export async function slidePastIce(ice:TokenDocument,floorId:string) {
  await ice.update({[engagementPath+".slideFloor"]:floorId});
}

export async function unsafeIceExit(scene:Scene,run:NetRun,source?:TokenDocument) {
  const avatar=scene.tokens.get(run.avatarId);
  if (!avatar) return false;
  if (get(avatar,exitPath+".pending")) return true;
  const ids=scene.tokens.filter(ice=>ice!==source && isLive(ice) && (!run.netOwner || !!deployedBy(ice)) &&
    (get(ice,scope+"iceSeen") as string[]|undefined)?.includes(run.id)===true).map(ice=>ice.id!);
  await saveChecked(avatar,{[exitPath]:{remaining:ids}});
  return nextExitHit(scene,run);
}

type ExitHits={remaining:string[];pending?:NetExchange};
export async function nextExitHit(scene:Scene,run:NetRun,completed?:string) {
  const actor=runnerBody(scene,run)?.actor;
  const avatar=scene.tokens.get(run.avatarId);
  const hits=avatar && get(avatar,exitPath) as ExitHits|undefined;
  if (!actor || !avatar || !hits) return false;
  if (hits.pending && hits.pending.messageId!==completed) throw Error("Resolve the current unsafe exit hit first.");
  const remaining=[...hits.remaining];
  while (remaining.length) {
    const ice=scene.tokens.get(remaining.shift()!);
    if (!ice || !isLive(ice) || isMary(ice)) continue;
    const profile=attackProfile(ice);
    const program=profile.target==="program" ? randomProgram(ice,actor) : undefined;
    if (profile.target!=="program" || program) {
      const spec=await iceDamageSpec(profile,actor,program,false,scene);
      const exchange=await openExchange(scene,run.id,{title:"Unsafe Jack Out",attacker:ice.name,target:program?.name ?? actor.name,
          attack:0,turn:run.combatId ?? "",iceProfile:profile,activity:{id:"ice-exit",target:ice.id!,targetProgram:program?.id ?? undefined}},actor);
      await saveChecked(avatar,{[exitPath]:{remaining,pending:exchange}});
      await offerDamage(exchange,{total:0,breakdown:"Automatic hit"},spec ? [spec] : [],null,exchange.target,program?.id ?? undefined);
      return true;
    }
  }
  await saveChecked(avatar,{[scope+"-=unsafeExit"]:null});
  return false;
}

export async function applyExitDamage(scene:Scene,runId:string,actor:Actor,damage:PendingDamage) {
  const exchange=damage.exchange;
  const ice=scene.tokens.get(exchange.activity.target!);
  if (!ice) throw Error("The attacking Black ICE is unavailable.");
  const program=damage.targetProgram ? targetablePrograms(ice,actor).find(item=>item.id===damage.targetProgram) : undefined;
  const result=damage.targetProgram && !program ? {detail:"The original program is no longer active.",damage:damage.rolls} :
    await applyHit(ice,actor,{id:runId,combatId:exchange.turn || null},attackProfile(ice,exchange),program,damage,undefined,true);
  const target=runnersFor(scene).find(member=>member.id===runId)?.avatarId;
  await finishExchange(exchange,{defense:0,hit:true,detail:result.detail,damage:result.damage},
    target ? {scene:scene.id!,kind:"attack",source:ice.id!,target,success:true,brain:"brain" in result && result.brain===true} : undefined);
}

export async function releaseIce(ice:TokenDocument, cancelledAmbush=false) {
  const data=engagement(ice);
  if (!data) return;
  const combat=game.combats?.get(data.combatId);
  if (combat?.combatants.has(data.rowId)) await combat.deleteEmbeddedDocuments("Combatant",[data.rowId]);
  const seen=get(ice,scope+"iceSeen") as string[]|undefined;
  await saveChecked(ice,{[scope+"-=iceEngagement"]:null,
    ...(cancelledAmbush && !data.seenBeforeAmbush && seen?.includes(data.runId) ? {[scope+"iceSeen"]:seen.filter(id=>id!==data.runId)} : {}),
    ...(data.originalScale ? {texture:{scaleX:data.originalScale.x,scaleY:data.originalScale.y}} : {})});
  if (data.pending) await finishExchange(data.pending,"cancelled");
}

async function discardUnusedIceEncounter(scene:Scene,combatId:string) {
  const combat=game.combats?.get(combatId);
  if (!combat || combat.started || get(combat,scope+"iceEncounter")!==scene.id ||
      Array.from(combatScenes(combatId)).some(other=>other!==scene) ||
      combat.combatants.some(row=>!!get(row,combatantPath))) return;
  const runners=runnersFor(scene);
  await saveChecked(scene,{[scope+"run.members"]:runners.map(member=>memberOf(member.combatId===combatId
    ? {...member,combatId:null,combatantId:null} : member))});
  const runnerRows=combat.combatants.filter(row=>!!get(row,scope+"iceRunner"));
  if (runnerRows.length===combat.combatants.size) await combat.delete();
  else {
    await combat.deleteEmbeddedDocuments("Combatant",runnerRows.map(row=>row.id!));
    await combat.update({[scope+"-=iceEncounter"]:null,[scope+"-=iceInitiativePending"]:null});
  }
}

async function chase(scene:Scene,ice:TokenDocument,run:NetRun) {
  const state=engagement(ice);
  const avatar=state?.targetIceId ? targetIce(ice,state)?.token : scene.tokens.get(run.avatarId);
  const floor=avatar && tokenRoom(scene,avatar);
  if (!avatar || !floor || !state || tokenRoom(scene,ice)?.id===floor.id) return;
  const bounds=roomBounds(scene,floor);
  const size=scene.grid.size;
  if (!bounds || size<=0) return;
  const [left,top,right,bottom]=bounds;
  const width=(ice._source.width ?? 1)*size, height=(ice._source.height ?? 1)*size;
  const occupied=scene.tokens.filter(token=>token!==ice).map(token=>{
    const {x,y,width=1,height=1}=token._source ?? token;
    return {x,y,right:x+width*size,bottom:y+height*size};
  });
  const runner=avatar._source;
  const startX=floor.x+Math.ceil((left-floor.x)/size)*size;
  const startY=floor.y+Math.ceil((top-floor.y)/size)*size;
  let point:{x:number;y:number}|undefined;
  let closest=Infinity;
  for (let y=startY;y+height<=bottom;y+=size) {
    for (let x=startX;x+width<=right;x+=size) {
      const distance=Math.abs(x-runner.x)+Math.abs(y-runner.y);
      if (distance>=closest || occupied.some(other=>x<other.right && x+width>other.x && y<other.bottom && y+height>other.y) ||
          tokenRoom(scene,ice,{x,y})?.id!==floor.id) continue;
      point={x,y};
      closest=distance;
    }
  }
  if (!point) return;
  await ice.move({...point,action:pursuitAction,snapped:true},{showRuler:false});
  if (ice._source.x!==point.x || ice._source.y!==point.y) return;
  if (!state.originalScale) {
    const {scaleX=1,scaleY=1}=ice._source.texture;
    await ice.update({texture:{scaleX:scaleX*0.8,scaleY:scaleY*0.8},
      [engagementPath+".originalScale"]:{x:scaleX,y:scaleY}});
  }
}

async function enlistIce(scene:Scene,run:NetRun,ice:TokenDocument):Promise<Engagement> {
  const combat=await combatFor(scene,runnersFor(scene).find(member=>member.id===run.id) ?? run);
  const previous=combat.combatant?.id;
  const initiative=Math.max(0,...combat.combatants.map(row=>row.initiative ?? 0))+1;
  const marker={sceneId:scene.id,iceId:ice.id};
  const waiting=combat.combatants.find(candidate=>iceTurnToken(candidate)===ice);
  const row=waiting ?? (await combat.createEmbeddedDocuments("Combatant",[{actorId:ice.actorId,tokenId:ice.id,sceneId:scene.id,
    initiative,flags:{[MODULE_ID]:{iceCombatant:marker}}}]))[0];
  if (!row?.id) throw Error("Black ICE could not enter initiative.");
  const priorInitiative=row.initiative;
  const priorMarker=get(row,combatantPath);
  if (waiting) await waiting.update({initiative,[combatantPath]:marker});
  try {
    const turn=combat.turns.findIndex(entry=>entry.id===previous);
    if (previous && turn>=0 && combat.combatant?.id!==previous) await combat.update({turn});
    return {runId:run.id,combatId:combat.id!,rowId:row.id};
  } catch (error) {
    if (waiting) await waiting.update({initiative:priorInitiative,...(priorMarker ? {[combatantPath]:priorMarker} : {[scope+"-=iceCombatant"]:null})});
    else await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
    throw error;
  }
}

async function requestNetInitiative(scene:Scene,combat?:Combat) {
  if (combat && !combat.started && !get(combat,initiativePath)) await saveChecked(combat,{[initiativePath]:scene.id});
}

export async function beginRegularNetInitiative(scene:Scene,run:NetRun,avatar:TokenDocument) {
  const combat=await combatFor(scene,run);
  await enterIceFloor(avatar,false,!combat.started);
  await requestNetInitiative(scene,combat);
  await startIceEncounter(combat);
}

async function startIceEncounter(combat:Combat) {
  if (combat.started || !get(combat,initiativePath)) return;
  const scenes=Array.from(combatScenes(combat.id));
  if (!scenes.length) return;
  // Roll connected runners only. Preserve existing scores and unrelated combatants.
  const ids=new Set(scenes.flatMap(scene=>runnersFor(scene).filter(run=>run.combatId===combat.id).map(run=>run.combatantId)));
  const rows=combat.combatants.filter(row=>ids.has(row.id!) && row.initiative==null && !row.isDefeated);
  if (rows.length) await rollNetInitiative(combat,rows);
  if (combat.started || !get(combat,initiativePath)) return;
  const waiting=combat.combatants.some(row=>row.initiative==null && !row.isDefeated) ||
    scenes.some(scene=>runnersFor(scene).some(run=>run.combatId===combat.id && pendingIce(scene,run)));
  if (!waiting) {
    const ice=combat.combatants.filter(row=>!!get(row,combatantPath)).sort((a,b)=>(a.initiative ?? 0)-(b.initiative ?? 0));
    const top=Math.max(...combat.combatants.filter(row=>!get(row,combatantPath)).map(row=>row.initiative ?? 0));
    if (ice.length) await combat.updateEmbeddedDocuments("Combatant",ice.map((row,index)=>({_id:row.id!,initiative:top+index+1})));
  }
  for (const scene of scenes) {
    if (runnersFor(scene).some(run=>run.combatId===combat.id && !run.netOwner && !run.exiting && !isStealthed(scene,run)))
      await enlistNetDemons(combat,scene);
  }
  if (waiting) return;
  await combat.startCombat();
  await combat.update({[scope+"-=iceInitiativePending"]:null});
  await playIceTurn(combat);
}

export async function resumeIceInitiative(scene:Scene,run:Pick<NetRun,"id">) {
  const current=runnersFor(scene).find(member=>member.id===run.id);
  const combat=current?.combatId ? game.combats?.get(current.combatId) : undefined;
  if (combat) await startIceEncounter(combat);
}

async function openIceStealth(scene:Scene,run:NetRun,avatar:TokenDocument,ice:TokenDocument) {
  const actor=runnerBody(scene,run)?.actor;
  if (!actor || !ice.actor) return;
  const perception=await netCheck([{label:"Perception",value:stat(ice.actor,"per")}],undefined,undefined,"ICE Perception");
  const whisper=Array.from(game.users ?? []).filter(user=>user.id===run.userId || user.isGM).map(user=>user.id!);
  const pending=await openExchange(scene,run.id,{attack:perception.total,attackBreakdown:perception.breakdown,attackHTML:perception.html,attackDice:perception.diceJSON,
    title:ice.name+" · Evade Detection",attacker:ice.name,target:actor.name,turn:"",
    activity:{id:"ice-stealth",target:ice.id!},iceProfile:attackProfile(ice)},actor,whisper);
  try { await saveChecked(avatar,{[stealthCheckPath]:pending}); }
  catch (error) { await finishExchange(pending,"cancelled"); throw error; }
}

export async function enterIceFloor(avatar:TokenDocument, recheck=false, stageAmbush=false) {
  const scene=avatar.parent;
  if (!scene) return;
  const run=runnersFor(scene).find(member=>member.avatarId===avatar.id);
  const floor=run && avatarRoom(scene,run);
  const checked=get(avatar,checkedFloorPath);
  if (!run || run.exiting || !floor || (!recheck && checked===floor.id)) return;
  const body=runnerBody(scene,run);
  if (isStealthed(scene,run)) {
    if (get(avatar,stealthCheckPath)) return;
    const passed=get(avatar,stealthPassedPath) as {floorId:string;ids:string[]}|undefined;
    if (passed && passed.floorId!==floor.id) await avatar.update({[scope+"-=iceStealthPassed"]:null});
    const waiting=waitingIce(scene,run,floor.id,body?.actor,passed?.floorId===floor.id ? passed.ids : []);
    if (waiting) return openIceStealth(scene,run,avatar,waiting);
    if (body?.actor) for (const watcher of netWatchers(scene,body).filter(({token})=>tokenRoom(scene,token)?.id===floor.id)) {
      const check=await netCheck([{label:"Interface",value:interfaceRank(body.actor)},{label:"Cloak bonus",value:netBonus(body.actor,"cloak",scene)},
        ...iceCheckTerms(scene,run,"cloak")]);
      const counter=await netCheck([{label:"Interface",value:watcher.rank},{label:"Pathfinder bonus",value:netBonus(watcher.actor,"pathfinder",scene)}]);
      const hidden=check.total>counter.total;
      if (!hidden) await breakNetStealth(scene,run);
      await postStealthCheck(run.userId,"Evade Watcher",hidden,check,[counter],body.actor);
      if (!hidden) break;
    }
    if (isStealthed(scene,run)) {
      if (checked!==floor.id) await avatar.update({[checkedFloorPath]:floor.id});
      return;
    }
  }
  for (const ice of scene.tokens) {
    if (!isICE(ice)) continue;
    if (pursuingIce(ice,run)) {
      if (engagement(ice)?.targetIceId) continue;
      const slide=engagement(ice)?.slideFloor;
      if ((run.netOwner && !deployedBy(ice)) || (slide && slide!==floor.id)) await releaseIce(ice);
      else if (isLive(ice)) await chase(scene,ice,run);
      else await releaseIce(ice);
    } else if (isLive(ice) && canAmbush(ice,run) && !engagement(ice) && tokenRoom(scene,ice)?.id===floor.id && hasEligibleTarget(ice,body?.actor)) {
      const data=await enlistIce(scene,run,ice);
      const combat=game.combats?.get(data.combatId);
      try {
        if (stageAmbush) await ice.update({[engagementPath]:{...data,openingAmbush:true}});
        else {
          await sendIceCheck(scene,run,ice,{...data,lastRound:combat?.round || 1},true);
          await requestNetInitiative(scene,combat);
        }
      }
      catch (error) {
        await game.combats?.get(data.combatId)?.deleteEmbeddedDocuments("Combatant",[data.rowId]);
        throw error;
      }
    }
  }
  if (checked!==floor.id) await avatar.update({[checkedFloorPath]:floor.id});
}

export function recheckIceFloor(avatar:TokenDocument) {
  return enterIceFloor(avatar,true);
}

async function enterWaitingIceRange(token:TokenDocument) {
  const scene=token.parent;
  if (!scene || !token.id || !isLive(token)) return;
  const owner=deployedBy(token);
  const floor=tokenRoom(scene,token);
  if (owner?.run.exiting || !floor || get(token,checkedFloorPath)===floor.id) return;
  for (const ice of scene.tokens) {
    if (ice===token || !isLive(ice)) continue;
    const data=engagement(ice);
    if (data?.targetIceId===token.id) {
      const runner=runnersFor(scene).find(member=>member.id===data.runId);
      if (runner) await chase(scene,ice,runner);
      continue;
    }
    if (data || attackProfile(ice).target!=="program" || !opposingIce(ice,token) || tokenRoom(scene,ice)?.id!==floor.id) continue;
    const runner=owner?.run ?? deployedBy(ice)?.run;
    if (!runner || runner.exiting) continue;
    const combatant=await enlistIce(scene,runner,ice);
    const combat=game.combats?.get(combatant.combatId);
    try {
      await sendIceCheck(scene,runner,ice,{...combatant,targetIceId:token.id,lastRound:combat?.round || 1},true);
      await requestNetInitiative(scene,combat);
      if (combat && !combat.started) await startIceEncounter(combat);
    } catch (error) {
      if (engagement(ice)) await releaseIce(ice);
      else await combat?.deleteEmbeddedDocuments("Combatant",[combatant.rowId]);
      throw error;
    }
  }
  await token.update({[checkedFloorPath]:floor.id});
}

export async function checkSpawnedIce(avatar:TokenDocument,item:Item) {
  const token=programToken(avatar,item);
  if (token) await enterWaitingIceRange(token);
}

async function resolveIceStealth(scene:Scene,run:NetRun,avatar:TokenDocument,pending:NetExchange,user:User,cancel:boolean,input?:NetRollOptions,damage?:PendingDamage) {
  const actor=runnerBody(scene,run)?.actor;
  if (!user.isGM && (cancel || !actor?.testUserPermission(user,"OWNER"))) throw Error("Only a GM or the runner's owner can resolve this Cloak check.");
  const ice=pending.activity.target ? scene.tokens.get(pending.activity.target) : undefined;
  const floor=avatarRoom(scene,run);
  const passed=get(avatar,stealthPassedPath) as {floorId:string;ids:string[]}|undefined;
  const options=netRollOptions(input);
  const outcome=await withNetLuck(actor,cancel || !actor || !ice || !isLive(ice) ? 0 : options.luck,async()=>{
    const changes:Record<string,unknown>={[scope+"-=iceStealthCheck"]:null};
    if (cancel || !actor || !ice || !isLive(ice) || !floor) {
      if (ice?.id && floor) changes[stealthPassedPath]={floorId:floor.id,ids:[...new Set([...(passed?.floorId===floor.id ? passed.ids : []),ice.id])]};
      await saveChecked(avatar,changes);
      await finishExchange(pending,"cancelled");
      return true as const;
    }
    const roll=damage?.defense ?? await netCheck([{label:"Interface",value:interfaceRank(actor)},{label:"Cloak bonus",value:netBonus(actor,"cloak",scene)},
      ...iceCheckTerms(scene,run,"cloak")],options,undefined,"Runner Cloak");
    roll.rollerId ??= user.id ?? undefined;
    const hidden=isMary(ice) || roll.total>pending.attack;
    let result:Awaited<ReturnType<typeof applyHit>>|undefined;
    let combat:Combat | undefined;
    if (hidden) {
      changes[stealthPassedPath]={floorId:floor.id,ids:[...new Set([...(passed?.floorId===floor.id ? passed.ids : []),ice.id!])]};
    } else {
      if (!engagement(ice)) {
        const profile=attackProfile(ice,pending);
        const program=damage?.targetProgram ? targetablePrograms(ice,actor).find(item=>item.id===damage.targetProgram) :
          !damage && profile.target==="program" ? randomProgram(ice,actor) : undefined;
        if (!damage && (profile.target!=="program" || program)) {
          const spec=await iceDamageSpec(profile,actor,program,false,scene);
          await offerDamage(pending,roll,spec ? [spec] : [],null,program?.name ?? actor.name,program?.id ?? undefined);
          return true as const;
        }
        const data=await enlistIce(scene,run,ice);
        combat=game.combats?.get(data.combatId);
        const seen=get(ice,scope+"iceSeen") as string[]|undefined;
        await ice.update({[engagementPath]:{...data,lastRound:combat?.round || 1},[scope+"iceSeen"]:[...new Set([...(seen ?? []),run.id])]});
        const current=runnersFor(scene).find(member=>member.id===run.id) ?? run;
        if (profile.target!=="program" || program) result=await applyHit(ice,actor,current,profile,program,damage);
      }
      await breakNetStealth(scene,run);
    }
    await saveChecked(avatar,changes);
    await finishExchange(pending,{defense:roll.total,defenseRoll:roll,defenseBreakdown:roll.breakdown,defenseHTML:roll.html,hit:!hidden,damage:result?.damage,
      detail:hidden ? "Black ICE stays out of initiative." : result?.detail ?? "Black ICE is alert."},
      result ? {scene:scene.id!,kind:"attack",source:ice.id!,target:run.avatarId,success:true,brain:result.brain} : undefined);
    if (!result?.eject) await requestNetInitiative(scene,combat);
    return result?.eject ? ice : true as const;
  });
  if (outcome===true) await recheckIceFloor(avatar).catch(console.error);
  return outcome;
}

export async function cancelIceStealth(avatar:TokenDocument) {
  const exit=get(avatar,exitPath) as ExitHits|undefined;
  if (exit?.pending) await finishExchange(exit.pending,"cancelled");
  const pending=get(avatar,stealthCheckPath) as NetExchange|undefined;
  if (pending) await finishExchange(pending,"cancelled");
}

export async function resolveIceCheck(scene:Scene,run:NetRun,messageId:string|undefined,user:User,cancel:boolean,input?:NetRollOptions,damage?:PendingDamage) {
  const avatar=scene.tokens.get(run.avatarId);
  const stealth=avatar && get(avatar,stealthCheckPath) as NetExchange|undefined;
  if (avatar && stealth && stealth.messageId===messageId) return resolveIceStealth(scene,run,avatar,stealth,user,cancel,input,damage);
  const ice=scene.tokens.find(doc=>pursuingIce(doc,run) && engagement(doc)?.pending?.messageId===messageId);
  const state=ice && engagement(ice), pending=state?.pending;
  if (!ice || !state || !pending) return false;
  const actor=runnerBody(scene,run)?.actor;
  const combat=game.combats?.get(state.combatId);
  if (!user.isGM && (cancel || !actor?.testUserPermission(user,"OWNER"))) throw Error("Only a GM or the runner's owner can resolve Black ICE defense.");
  const speed=pending.activity.id==="ice-ambush";
  const opening=state.openingAmbush===true;
  const target=targetIce(ice,state);
  const missingTarget=!!state.targetIceId && !target;
  if (cancel || !actor || !isLive(ice) || missingTarget) {
    if (speed || !actor || !isLive(ice) || missingTarget) {
      await releaseIce(ice,speed);
      await discardUnusedIceEncounter(scene,state.combatId);
      if (opening && combat) await playIceTurn(combat);
    } else {
      await saveChecked(ice,{[engagementPath+".-=pending"]:null});
      await finishExchange(pending,"cancelled");
      if (combat) await finishIceTurn(combat,state.rowId,state.lastRound);
    }
    return true;
  }
  const profile=attackProfile(ice,pending);
  const program=pending.activity.targetProgram ? targetablePrograms(ice,actor).find(entry=>entry.id===pending.activity.targetProgram) : undefined;
  const speedBonus=speed && !target ? netBonus(actor,"speed",scene) : 0;
  const options=netRollOptions(target ? undefined : input);
  const result=await withNetLuck(actor,options.luck,async()=>{
    const terms=target && pending.defense ? [pending.defense] :
      program ? [{label:"Program DEF",value:programDefense(ice,program)}] :
      [{label:"Interface",value:interfaceRank(actor)},...iceCheckTerms(scene,run,speed ? "speed" : "defense")];
    if (speedBonus) terms.push({label:"Speed bonus",value:speedBonus});
    const defense=damage?.defense ?? await netCheck(terms,options,undefined,speed ? target ? "ICE Speed" : "Runner Speed" : "Defense");
    defense.rollerId ??= user.id ?? undefined;
    const hit=!isMary(ice) && (!!target && isMary(target.token) || pending.attack>defense.total);
    const affectedProgram=target ? target.program :
      damage?.targetProgram ? targetablePrograms(ice,actor).find(item=>item.id===damage.targetProgram) :
      speed && profile.target==="program" && !damage ? randomProgram(ice,actor) : program;
    const eligible=profile.target!=="program" || !!affectedProgram || !!target;
    if (hit && eligible && !damage) {
      const spec=await iceDamageSpec(profile,actor,affectedProgram,!!target,scene);
      await offerDamage(pending,defense,spec ? [spec] : [],null,target?.token.name ?? affectedProgram?.name ?? actor.name,affectedProgram?.id ?? undefined);
      return true as const;
    }
    const outcome=hit && eligible ? await applyHit(ice,actor,run,profile,affectedProgram,damage,target?.token) : undefined;
    const detail=outcome?.detail ?? (!eligible ? "No active program to affect. The ICE keeps pursuing." : undefined);
    await saveChecked(ice,{[engagementPath+".-=pending"]:null,
      ...(speed ? {[engagementPath+".lastRound"]:combat?.round || 1} : {}),
      ...(opening ? {[engagementPath+".-=openingAmbush"]:null} : {})});
    await finishExchange(pending,{defense:defense.total,defenseRoll:defense,defenseBreakdown:defense.breakdown,defenseHTML:defense.html,
      outcomeBreakdown:outcome?.detail,hit:hit && eligible,detail,damage:outcome?.damage},
      {scene:scene.id!,kind:"attack",source:ice.id!,target:target?.token.id ?? run.avatarId,success:hit && eligible,brain:outcome?.brain});
    return outcome?.eject ? ice : true as const;
  });
  // A reaction on the runner's turn never consumes that turn. Ejections
  // remove the ICE row during disconnect after the final unsafe exit hit.
  if (result===true && (!speed || opening) && combat && !engagement(ice)?.pending) {
    await finishIceTurn(combat,state.rowId,state.lastRound);
  }
  if (target && combat && !combat.started && !engagement(ice)?.pending) await startIceEncounter(combat);
  return result;
}

function iceTurnToken(row:Combatant) {
  const marker=get(row,combatantPath) as {sceneId:string;iceId:string}|undefined;
  if (marker) return game.scenes?.get(marker.sceneId)?.tokens.get(marker.iceId);
  // A generated defender can already be in initiative before it engages.
  return row.token && isICE(row.token) ? row.token : undefined;
}

async function finishIceTurn(combat:Combat,rowId:string,round:number|undefined) {
  if (!game.user?.isActiveGM || !combat.started || combat.round!==round || combat.combatant?.id!==rowId) return;
  // Avoid endlessly cycling through a tracker containing only idle ICE.
  if (!combat.combatants.some(row=>!row.isDefeated && !iceTurnToken(row))) return;
  await combat.nextTurn();
}

function spentIceTurn(row:Combatant | null | undefined,round:number) {
  const token=row && iceTurnToken(row);
  return !!token && (engagement(token)?.lastRound ?? 0)>=round;
}

async function playIceTurn(combat:Combat) {
  const row=combat.combatant;
  const marker=row && get(row,combatantPath) as {sceneId:string;iceId:string}|undefined;
  if (!combat.started || !row?.id || !combat.combatants.has(row.id)) return;
  const round=combat.round ?? 0;
  const ice=iceTurnToken(row);
  if (!marker && !ice) return;
  const data=ice && engagement(ice);
  if (ice && (!data || data.rowId!==row.id || data.combatId!==combat.id))
    return finishIceTurn(combat,row.id,round);
  if (!marker) return;
  const scene=game.scenes?.get(marker.sceneId);
  const run=scene && data && runnersFor(scene).find(member=>member.id===data.runId);
  if (!scene || !ice || !data || !run || !isLive(ice) || (run.netOwner && !deployedBy(ice))) {
    if (ice && data) await releaseIce(ice);
    else await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
    return;
  }
  if (data.pending || run.exiting || get(scene.tokens.get(run.avatarId) ?? {},exitPath)) return;
  if ((data.lastRound ?? -1)>=round) return finishIceTurn(combat,row.id,round);
  const actor=runnerBody(scene,run)?.actor;
  if (data.targetIceId && !targetIce(ice,data)) return releaseIce(ice);
  if (!actor || !data.targetIceId && !hasEligibleTarget(ice,actor)) {
    await ice.update({[engagementPath+".lastRound"]:round,[engagementPath+".-=openingAmbush"]:null});
    return finishIceTurn(combat,row.id,round);
  }
  if (data.openingAmbush) {
    await sendIceCheck(scene,run,ice,{...data,lastRound:round},true);
    return;
  }
  await chase(scene,ice,run);
  await ice.update({[engagementPath+".lastRound"]:round});
  const updated=engagement(ice);
  if (updated) await sendIceCheck(scene,run,ice,updated,false);
  if (!engagement(ice)?.pending) await finishIceTurn(combat,row.id,round);
}

export function registerBlackICE() {
  const actions=CONFIG.Token.movement.actions;
  // Keep Region teleport semantics and give the token a visual glide between its committed positions.
  actions[pursuitAction]={...actions.displace!,getAnimationOptions:()=>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? {duration:0} : {movementSpeed:10}};
  const resume=(combat:Combat)=>{
    if (!game.user?.isActiveGM || combat.started || !get(combat,initiativePath)) return;
    const sceneId=get(combat,initiativePath);
    const scene=typeof sceneId==="string" && game.scenes?.get(sceneId);
    void onGMQueue(()=>startIceEncounter(combat),[combat.uuid ?? 'Combat.'+combat.id,...(scene ? sceneResources(scene) : [])]).catch(console.error);
  };
  Hooks.once("ready",()=>{
    for (const combat of game.combats ?? []) resume(combat);
  });
  Hooks.on("updateScene",(scene,changes)=>{
    if (!game.user?.isActiveGM || changes && !changesSeatFields(changes,[scope+"run.members"])) return;
    for (const id of new Set(runnersFor(scene).map(run=>run.combatId))) {
      const combat=id && game.combats?.get(id);
      if (combat) resume(combat);
    }
  });
  Hooks.on("updateCombatant",(row,changes)=>{
    if (row.parent && changes.initiative!=null) resume(row.parent);
  });
  Hooks.on("updateToken",(token,changes)=>{
    const scene=token.parent;
    if (!game.user?.isActiveGM || !scene || changes.x===undefined && changes.y===undefined && changes.elevation===undefined) return;
    const runner=get(token,scope+"runId") || runnersFor(scene).some(r=>r.resident && r.avatarId===token.id);
    if (runner || isICE(token))
      void onGMQueue(()=>runner ? enterIceFloor(token) : enterWaitingIceRange(token),sceneResources(scene)).catch(console.error);
  });
  Hooks.on("combatStart",(combat,update)=>{
    if (!get(combat,initiativePath)) return;
    const first=combat.turns.findIndex(row=>!spentIceTurn(row,update.round));
    if (first>=0) update.turn=first;
  });
  Hooks.on("updateCombat",(combat,changes)=>{
    if (!combat.started) resume(combat);
    if (!game.user?.isActiveGM || !combat.started || !("round" in changes || "turn" in changes)) return;
    const row=combat.combatant;
    if (!row?.id || !(get(row,combatantPath) || iceTurnToken(row))) return;
    const rowId=row.id;
    const round=combat.round ?? 0;
    void onGMQueue(async()=>{
      if (combat.combatant?.id===rowId && combat.round===round) await playIceTurn(combat);
    },[combat.uuid ?? 'Combat.'+combat.id,...(row.token?.parent ? sceneResources(row.token.parent) : [])]).catch(console.error);
  });
  Hooks.on("updateActor",actor=>{
    const ice=actor.token;
    if (!game.user?.isActiveGM || !ice || !isICE(ice)) return;
    const owner=deployedBy(ice);
    if (owner) void onGMQueue(async()=>{
      if(!activeProgram(owner.item))return;
      const rez=stat(actor,"rez");
      if(get(owner.item,"system.rez.value")!==rez)
        await owner.item.update({"system.rez.value":rez} as Record<string,unknown>);
      if(rez<=0)await changeProgram(owner.actor,owner.item,false);
    }).catch(console.error);
    if (isLive(ice)) return;
    const clearChecks=stat(actor,"rez")<=0 && (!!checksFromIce(ice) || !!get(ice,scope+"skunkTarget"));
    if (!clearChecks && !engagement(ice)) return;
    void onGMQueue(async()=>{
      if (clearChecks) await ice.update({[scope+"-=iceCheckEffect"]:null,[scope+"-=skunkTarget"]:null});
      await releaseIce(ice);
    },ice.parent ? sceneResources(ice.parent) : undefined).catch(console.error);
  });
  Hooks.on("deleteToken",ice=>{
    const data=engagement(ice);
    const scene=ice.parent;
    if (!game.user?.isActiveGM || !scene) return;
    // Only Black ICE can be another ICE's program target. Deleted synthetic
    // tokens may already have lost their actor, so preserve the fallback scan.
    if(!data && ice.actor && String(ice.actor.type).toLowerCase()!=="blackice")return;
    const pursuers=scene.tokens.filter(token=>engagement(token)?.targetIceId===ice.id);
    if (!data && !pursuers.length) return;
    void onGMQueue(async()=>{
      for (const token of pursuers) if (engagement(token)?.targetIceId===ice.id) await releaseIce(token);
      if (!data) return;
      const combat=game.combats?.get(data.combatId);
      if (combat?.combatants.has(data.rowId)) await combat.deleteEmbeddedDocuments("Combatant",[data.rowId]);
      if (data.pending) await finishExchange(data.pending,"cancelled");
    },sceneResources(scene)).catch(console.error);
  });
}

export function directIceTarget(scene:Scene,owner:NetRun,item:Item,targetId:string,controller=owner){
  const target=runnersFor(scene).find(r=>r.avatarId===targetId && r.id!==controller.id && !r.exiting);
  const avatar=scene.tokens.get(owner.avatarId);
  const ice=avatar && programToken(avatar,item);
  const floor=avatarRoom(scene,controller);
  if(!target || !floor || avatarRoom(scene,target)?.id!==floor.id || !ice || !isLive(ice) ||
     deployedBy(ice)?.run.id!==owner.id || tokenRoom(scene,ice)?.id!==floor.id || engagement(ice))
    return {error:"Choose another runner on the same floor as your waiting Black ICE."} as const;
  const actor=runnerBody(scene,target)?.actor;
  const deployed=!hasEligibleTarget(ice,actor) && actor ? targetablePrograms(ice,actor)
    .map(program=>programToken(ice,program)).find(token=>token && isLive(token) && tokenRoom(scene,token)?.id===floor.id) : undefined;
  if(!deployed && !hasEligibleTarget(ice,actor))return {error:"No eligible programs are active."} as const;
  return {target,ice,deployed};
}

export async function directIce(scene:Scene,owner:NetRun,item:Item,targetId:string,controller=owner){
  const choice=directIceTarget(scene,owner,item,targetId,controller);
  if(choice.error)throw Error(choice.error);
  const {target,ice,deployed}=choice;
  const data=await enlistIce(scene,target,ice);
  const combat=game.combats?.get(data.combatId);
  try{
    await sendIceCheck(scene,target,ice,{...data,...(deployed ? {targetIceId:deployed.id!} : {}),lastRound:combat?.round||1},true);
    await requestNetInitiative(scene,combat);
  }catch(error){
    await combat?.deleteEmbeddedDocuments("Combatant",[data.rowId]);
    throw error;
  }
}
