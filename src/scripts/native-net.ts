import { createNativeInterface, netRollOptions, rollOptionTerms, type NativeCheckRoll, type NetRollOptions, type RollTerm } from "./net-roll.js";
import {saveChecked} from "./persistence.js";

const get = (document:object,path:string) => foundry.utils.getProperty(document,path);
type NativeRoll = NativeCheckRoll;
type Deck = Item & {
  getInstalledItems?(type:string):Item[];
  uninstallItems?(items:Item[]):Promise<unknown>;
  rezProgram?(program:Item,token?:TokenDocument):Promise<void>;
  derezProgram?(program:Item):Promise<void>;
  createRoll?(type:string,actor:Actor,options:Record<string,unknown>):NativeRoll | null;
  reduceRezProgram?(program:Item,amount:number):Promise<void>;
};

export function equippedDeck(actor:Actor | null | undefined):Deck | undefined {
  return (actor as (Actor & {getEquippedCyberdeck?():Deck}) | undefined)?.getEquippedCyberdeck?.();
}


interface InterfaceRoll extends NativeRoll {
  handleRollDialog(event: Pick<MouseEvent,"type"|"ctrlKey"|"metaKey">, actor: Actor, deck: Item): Promise<boolean>;
  entityData: {actor:string; token:string; tokens:string[]; item:string};
  luck:number;
}

/** Follow the RED Fight tab's modifiers, Luck and chat-card workflow. */
export async function rollInterfaceAbility(actor:Actor, token:TokenDocument, ability:"backdoor"|"scanner", event?:MouseEvent, dv?:number) {
  if (!actor.isOwner || token.actor?.uuid!==actor.uuid) throw Error("Choose the runner's owned body token.");
  const deck=equippedDeck(actor) as (Deck & {confirmRoll?(roll:InterfaceRoll):Promise<InterfaceRoll>}) | undefined;
  if (!deck) throw Error("Equip a cyberdeck on the Netrunner's sheet.");
  const roleId=get(actor,"system.roleInfo.activeNetRole") as string | undefined;
  const role=roleId ? actor.items.get(roleId) : undefined;
  if (!role || String(role.type)!=="role") throw Error("Choose the Netrunner's active NET role on the Fight tab.");
  let roll=deck.createRoll?.("interfaceAbility",actor,{interfaceAbility:ability,cyberdeck:deck,netRoleItem:role}) as InterfaceRoll | null | undefined;
  if (!roll?.handleRollDialog || !deck.confirmRoll) throw Error("Cyberpunk RED did not provide an Interface roll.");
  if (!await roll.handleRollDialog(event ?? {type:"click",ctrlKey:false,metaKey:false},actor,deck)) return null;
  const path=foundry.utils.getRoute("systems/cyberpunk-red-core/modules/chat/cpr-chat.js");
  const chat=(await import(path)).default as {RenderRollCard(roll:InterfaceRoll):Promise<ChatMessage|undefined>};
  roll=await deck.confirmRoll(roll);
  await roll.roll();
  if (Number.isInteger(roll.luck) && roll.luck>0) {
    const luck=Number(get(actor,"system.stats.luck.value"));
    await actor.update({"system.stats.luck.value":Math.max(0,luck-roll.luck)} as Record<string,unknown>);
  }
  roll.entityData={actor:actor.id!,token:token.id!,tokens:[],item:deck.id!};
  const message=await chat.RenderRollCard(roll);
  if (ability==="backdoor" && message) await message.update({flags:{"pneuma-nettools":{space:"netspace",header:{
    title:"Backdoor",action:"Backdoor",attackerName:actor.name,defenderName:"Password",...(dv!==undefined ? {defenseLabel:"DV "+dv} : {}),
  }}}}).catch(console.error);
  return roll.resultTotal;
}

export function installedPrograms(actor:Actor | null | undefined) {
  return equippedDeck(actor)?.getInstalledItems?.("program") ?? [];
}

export function rezzedBoosters(actor:Actor) {
  return installedPrograms(actor).filter(item=>nativeProgramClass(item)==="Booster" && activeProgram(item));
}

export async function derezBoosters(actor:Actor, boosters=rezzedBoosters(actor)) {
  for (const item of boosters) await changeProgram(actor,item,false);
  return boosters.length ? "Derezzed "+boosters.map(item=>item.name).join(", ")+"." : "No active Boosters.";
}

export function isSuperballs(item:Item) {
  return nativeProgramClass(item)==="Booster" && item.name.trim().toLowerCase()==="superballs";
}
export function activeReflector(actor:Actor,programs=installedPrograms(actor).filter(item=>activeProgram(item))) {
  return programs.find(isReflector);
}

function isReflector(item:Item) {
  return nativeProgramClass(item)==="Defender" && item.name.trim().toLowerCase()==="reflector";
}

async function reflectorBacklash(actor:Actor) {
  const hp=Number(get(actor,runnerHpPath));
  if (!Number.isFinite(hp)) throw Error("Reflector derezzed. Its owner must take 2d6 direct HP damage.");
  const roll=await new Roll("2d6").evaluate();
  const damage=Math.min(hp,Math.max(0,roll.total ?? 0));
  await saveChecked(actor,{[runnerHpPath]:hp-damage});
  await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),content:"<strong>Reflector backlash</strong><p>"+damage+" direct HP damage.</p>"}).catch(console.error);
}

export async function destroyInstalledProgram(actor:Actor,program:Item,jackingOut=false) {
  const deck=equippedDeck(actor);
  const {saveDestroyed,queueArmor}=await import("./deck-recovery.js");
  await saveDestroyed(actor,program);
  if (activeProgram(program)) {await queueArmor(actor,program);await changeProgram(actor,program,false,undefined,{jackingOut});}
  if (deck?.uninstallItems) await deck.uninstallItems([program]);
  await program.delete();
}

export function activeProgram(program:Item,legacy?:{id:string}[]) {
  const active=get(program,"system.isRezzed");
  return typeof active==="boolean" ? active : !!legacy?.some(row=>row.id===program.id);
}

export function nativeProgramClass(program:Item):"Booster"|"Defender"|"Attacker"|"Black ICE"|undefined {
  switch (get(program,"system.class")) {
    case "booster": return "Booster";
    case "defender": return "Defender";
    case "antipersonnelattacker": case "antiprogramattacker": return "Attacker";
    case "blackice": return "Black ICE";
  }
}

export function blackIceActorSource(program:Item) {
  const id=get(program,"flags.pneuma-nettools.blackIceActorSource");
  return typeof id==="string" && id.startsWith("ice-") ? id : undefined;
}

const defenderSources={armor:"yommG7jwlXzoyf8Z",flak:"PDYabXG1H9XbpAWS",shield:"XIIBLQw8yb3DSnHv"};

function isDefender(item:Item,kind:keyof typeof defenderSources) {
  return nativeProgramClass(item)==="Defender" && (item.name.trim().toLowerCase()===kind ||
    get(item,"_stats.compendiumSource")==="Compendium.cyberpunk-red-core.core_programs.Item."+defenderSources[kind]);
}

export function activeDefender(actor:Actor,kind:"flak"|"shield",programs=installedPrograms(actor).filter(item=>activeProgram(item))) {
  return programs.find(item=>isDefender(item,kind));
}

export const runnerHpPath="system.derivedStats.hp.value";

export async function brainDamageReduction(actor:Actor,programs=installedPrograms(actor).filter(item=>activeProgram(item))) {
  let total=Number(get(actor,"bonuses.brainDamageReduction")) || 0;
  const owned=installedPrograms(actor).filter(item=>activeProgram(item));
  if (!programs.length && !owned.length) return Math.max(0,total);
  const definitions=(await import("./reference-settings.js")).netDefinitions("programs");
  let armorApplied=false;
  for (const program of programs) {
    const armor=isDefender(program,"armor");
    const definition=definitions.find(entry=>armor ? entry.id==="armor" : entry.name.toLowerCase()===program.name.toLowerCase());
    const configured=definition?.mechanics?.outcomes
      .filter(outcome=>outcome.operation==="brainReduction" && outcome.target==="self").map(outcome=>outcome.value ?? "0");
    const values=armor ? [armorApplied ? "0" : configured?.[0] ?? "4"] : configured;
    if (!values?.length) continue;
    if (armor) armorApplied=true;
    for (const value of values) total+=Number.isFinite(Number(value)) ? Number(value) : (await new Roll(value).evaluate()).total!;
  }
  for (const program of owned) {
    const definition=definitions.find(entry=>isDefender(program,"armor") ? entry.id==="armor" : entry.name.toLowerCase()===program.name.toLowerCase());
    if (!isDefender(program,"armor") && !definition?.mechanics?.outcomes.some(outcome=>outcome.operation==="brainReduction")) continue;
    for (const effect of program.effects ?? []) if (effect.transfer && !effect.disabled && !effect.isSuppressed)
      for (const change of effect.changes) if (change.key==="bonuses.brainDamageReduction") total-=Number(change.value)||0;
  }
  return Math.max(0,total);
}

async function spawnBlackIce(deck:Deck,program:Item,avatar:TokenDocument,disguise?:string) {
  const scene=avatar.parent!;
  const {catalogActor,isIceEntry,objectCatalog,playerIceArtwork}=await import("./architecture-catalog.js");
  const {roomAt,tokenRoom}=await import("./net-session.js");
  const normalize=(name:string)=>name.trim().toLowerCase().replace(/\.+$/,"");
  const name=normalize(program.name);
  const entries=objectCatalog();
  const source=blackIceActorSource(program);
  const mary=source==="ice-typhoid-mary" || name==="typhoid mary";
  const actorSource=mary ? disguise : source;
  const entry=entries.find(row=>row.id===(actorSource ?? "ice-"+name)) ??
    (!actorSource ? entries.find(row=>isIceEntry(row) && normalize(row.label)===name) : undefined);
  if (mary && (!entry || !isIceEntry(entry) || ["blackice","ice-typhoid-mary"].includes(entry.id) || !disguise))
    throw Error("Choose another configured Black ICE as Typhoid Mary's disguise.");
  const template=(entry && catalogActor(entry)) ??
    (!actorSource ? game.actors?.find(actor=>String(actor.type)==="blackIce" && normalize(actor.name)===name) : undefined);
  if (actorSource && !template)
    throw Error("Assign a Black ICE actor for "+program.name+" in NET Catalog → NET Objects.");
  const liveStats=actorSource && template
    ? (await import("./black-ice-programs.js")).readIceActorStats(template,actorSource) : undefined;
  if (mary && !liveStats) throw Error("The disguise requires a configured Black ICE actor.");
  if (mary && liveStats) liveStats.stats.rez={max:1,value:1};
  const system=game.system?.id ?? "cyberpunk-red-core";
  const flag="flags."+system;
  const {x,y,elevation}=avatar._source;
  const size=scene.grid.size;
  const floor=tokenRoom(scene,avatar);
  const adjacent=[[x+size,y],[x-size,y],[x,y+size],[x,y-size]] as const;
  const position=adjacent.find(([left,top])=>
    (!floor || roomAt(scene,left+size/2,top+size/2,elevation)?.id===floor.id) &&
    !scene.tokens.some(other=>other.x===left && other.y===top && other.elevation===elevation)) ?? [x,y];
  const placement={x:position[0],y:position[1],elevation};
  let token:TokenDocument|undefined;
  try {
    if (template) {
      const stats=liveStats?.stats ?? Object.fromEntries(["per","spd","atk","def","rez"].map(key=>[key,get(program,"system."+key)])
        .filter(([,value])=>value!==undefined));
      [token]=await scene.createEmbeddedDocuments("Token",[{
        ...placement,name:mary ? entry!.label : program.name,actorId:template.id,actorLink:false,width:1,height:1,hidden:false,
        disposition:avatar.disposition,sight:{enabled:false},
        texture:{src:playerIceArtwork(actorSource?.slice(4) ?? program.name,template.id) || template.prototypeToken.texture.src || template.img},
        flags:{[system]:{netrunnerTokenId:avatar.id,sourceCyberdeckId:deck.id,programUUID:program.uuid,sceneId:scene.id},
          ...(mary ? {"pneuma-nettools":{typhoidMary:true}} : {})},
        delta:{system:{stats,class:mary ? "antipersonnel" : liveStats?.subtype ?? get(program,"system.blackIceType"),
          notes:liveStats ? get(template,"system.notes") : get(program,"system.description.value")}},
      }]);
    } else {
      // RED can provision a world actor for a custom program without a catalog actor.
      await deck.rezProgram?.(program,avatar);
      const id=get(program,flag+".biTokenId");
      const created=typeof id==="string" ? scene.tokens.get(id) : undefined;
      if (created && get(created,flag+".programUUID")===program.uuid &&
          get(created,flag+".netrunnerTokenId")===avatar.id) {
        token=created;
        const art=playerIceArtwork(program.name,token.actorId);
        await token.update({...placement,...(art ? {texture:{src:art}} : {})},{animation:{duration:0}});
      }
    }
    if (!token?.id || !token.actor) throw Error("Could not spawn "+program.name+" on this NET floor.");
    const programStats=liveStats ? {
      ...Object.fromEntries(Object.entries(liveStats.stats).map(([key,value])=>["system."+key,value])),
      "system.blackIceType":mary ? "antipersonnel" : liveStats.subtype,"system.damage":mary ? {standard:"",blackIce:""} : liveStats.damage,
    } : {};
    await program.update({...programStats,"system.isRezzed":true,[flag+".biTokenId"]:token.id,[flag+".sceneId"]:scene.id} as Record<string,unknown>);
    if (!activeProgram(program) || get(program,flag+".biTokenId")!==token.id)
      throw Error("Could not link "+program.name+" to its spawned token.");
  } catch (error) {
    if (token?.id) await scene.deleteEmbeddedDocuments("Token",[token.id]);
    if (activeProgram(program)) await program.update({
      "system.isRezzed":false,[flag+".-=biTokenId"]:null,[flag+".-=sceneId"]:null,
    } as Record<string,unknown>);
    throw error;
  }
}

type DeferBacklash=(apply:()=>Promise<void>)=>void;

export async function changeProgram(actor:Actor,program:Item,activate:boolean,avatar?:TokenDocument,
  options:{jackingOut?:boolean;wasRezzed?:boolean;disguise?:string;deferBacklash?:DeferBacklash}={}) {
  const deck=equippedDeck(actor);
  const backlash=!activate && !options.jackingOut && isReflector(program) && (options.wasRezzed ?? activeProgram(program));
  if (activate && nativeProgramClass(program)==="Black ICE") {
    if (!deck || !avatar?.parent) throw Error("Choose a connected NET avatar to spawn Black ICE.");
    return spawnBlackIce(deck,program,avatar,options.disguise);
  }
  if (activate && deck?.rezProgram) await deck.rezProgram(program,avatar);
  else if (!activate && deck?.derezProgram) {
    await deck.derezProgram(program);
    // RED's unsetRezzed mutates the prepared system data only.
    if (get(program,"_source.system.isRezzed")===true)
      await program.update({"system.isRezzed":false} as Record<string,unknown>);
  }
  else await program.update({"system.isRezzed":activate} as Record<string,unknown>);
  if (get(program,"system.isRezzed")!==activate) throw Error("Cyberpunk RED did not update the program’s activation state.");
  if (backlash) {
    if (options.deferBacklash) options.deferBacklash(()=>reflectorBacklash(actor));
    else await reflectorBacklash(actor);
  }
}

const abilities:Record<string,string>={backdoor:"backdoor",cloak:"cloak",control:"control","eye-dee":"eyedee",pathfinder:"pathfinder",slide:"slide",zap:"zap",defense:"defense"};

function prepareNativeNetRoll(actor:Actor,action:string,program?:Item,stat?:"def"|"per"|"interface") {
  const nativeActor=actor as Actor & {createStatRoll?(stat:string):NativeRoll};
  if(String(actor.type)==="demon")return nativeActor.createStatRoll?.("interface");
  const deck=equippedDeck(actor);
  const role=actor.items.get(String(get(actor,"system.roleInfo.activeNetRole")));
  return stat && nativeActor.createStatRoll ? nativeActor.createStatRoll(stat) :
    role && (program || abilities[action]) && deck?.createRoll?.(program ? "cyberdeckProgram" : "interfaceAbility",actor,{
      cyberdeck:deck,netRoleItem:role,programId:program?.id,
      executionType:program ? stat ?? "atk" : undefined,interfaceAbility:abilities[action],
    });
}

function selectedMods(roll:NativeRoll) {
  const mods=new Map<string,RollTerm>();
  for (const {id,source,value} of roll.mods ?? []) {
    const key=id || source;
    mods.set(key,{label:source,value:(mods.get(key)?.value ?? 0)+Number(value)});
  }
  return mods;
}

export async function promptInterfaceRoll(actor:Actor,title:string,context?:{
  action?:string; program?:Item; defense?:RollTerm; bonus?:RollTerm;
}):Promise<NetRollOptions|null> {
  const role=actor.items.get(String(get(actor,"system.roleInfo.activeNetRole")));
  const defense=context?.defense;
  const rank=defense?.label==="Interface" ? defense.value : Number(String(actor.type)==="demon" ?
    get(actor,"system.stats.interface") : get(role ?? {},"system.rank")) || 0;
  const stat=defense?.label==="Interface" ? undefined : defense;
  const prepared=context?.action && prepareNativeNetRoll(actor,context.action,context.program);
  const roll=(prepared && prepared.handleRollDialog ? prepared : undefined) ??
    await createNativeInterface(title,stat ? 0 : rank,stat?.label,stat?.value);
  if (!roll?.handleRollDialog) throw Error("Cyberpunk RED did not provide an Interface roll dialog.");
  if (context?.bonus?.value) roll.addMod?.([{source:context.bonus.label,value:context.bonus.value}]);
  const before=selectedMods(roll);
  const event={type:"pneuma-net-interface",ctrlKey:false,metaKey:false};
  if (!await roll.handleRollDialog(event,actor,equippedDeck(actor))) return null;
  const after=selectedMods(roll);
  // The GM's roll already includes the system's default modifiers.
  const adjustments:RollTerm[]=[];
  for (const key of new Set([...before.keys(),...after.keys()])) {
    const previous=before.get(key);
    const current=after.get(key);
    const value=(current?.value ?? 0)-(previous?.value ?? 0);
    if (value) adjustments.push({label:(current ?? previous)!.label,value});
  }
  const modifier=(roll.additionalMods ?? []).reduce((sum,value)=>sum+(Number.parseInt(String(value),10) || 0),0);
  return netRollOptions({modifier,luck:Number(roll.luck ?? 0),...(adjustments.length ? {adjustments} : {})});
}

export async function nativeNetRoll(actor:Actor,action:string,program?:Item,stat?:"def"|"per"|"interface",bonus=0,options?:NetRollOptions,flakPenalty=0) {
  const roll=prepareNativeNetRoll(actor,action,program,stat);
  if (!roll || flakPenalty && !roll.addMod) return;
  if (flakPenalty) roll.addMod?.([{value:-flakPenalty,source:"Flak"}]);
  if (bonus) roll.addMod?.([{value:bonus,source:"NETTools catalog adjustments"}]);
  const optionTerms=options ? rollOptionTerms(options) : [];
  if (optionTerms.length) roll.addMod?.(optionTerms.map(({value,label})=>({value,source:label})));
  await roll.roll();
  if (!Number.isFinite(roll.resultTotal)) throw Error("Cyberpunk RED did not return a valid NET roll.");
  return {roll,optionsApplied:!!roll.addMod};
}

export async function nativeRezDamage(actor:Actor,program:Item,damage:number,jackingOut=false,deferBacklash?:DeferBacklash) {
  const deck=equippedDeck(actor);
  if (deck?.reduceRezProgram && nativeProgramClass(program)!=="Black ICE") {
    const expected=Math.max(0,Number(get(program,"system.rez.value"))-damage);
    const wasRezzed=activeProgram(program);
    await deck.reduceRezProgram(program,damage);
    if (Number(get(program,"system.rez.value"))!==expected) throw Error("Check the program's REZ before closing the damage card.");
    if (Number(get(program,"system.rez.value"))===0) await changeProgram(actor,program,false,undefined,{wasRezzed,jackingOut,deferBacklash});
    return;
  }
  throw Error("The target program has no supported native REZ handler.");
}
