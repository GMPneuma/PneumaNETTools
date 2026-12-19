import { createNativeInterface, netRollOptions, rollOptionTerms, type NativeCheckRoll, type NetRollOptions, type RollTerm } from "./net-roll.js";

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

export async function destroyInstalledProgram(actor:Actor,program:Item) {
  const deck=equippedDeck(actor);
  const {saveDestroyed,queueArmor}=await import("./deck-recovery.js");
  await saveDestroyed(actor,program);
  if (activeProgram(program)) {await queueArmor(actor,program);await changeProgram(actor,program,false);}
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

const defenderSources={armor:"yommG7jwlXzoyf8Z",flak:"PDYabXG1H9XbpAWS",shield:"XIIBLQw8yb3DSnHv"};

function isDefender(item:Item,kind:keyof typeof defenderSources) {
  return nativeProgramClass(item)==="Defender" && (item.name.trim().toLowerCase()===kind ||
    get(item,"_stats.compendiumSource")==="Compendium.cyberpunk-red-core.core_programs.Item."+defenderSources[kind]);
}

export function activeDefender(actor:Actor,kind:"flak"|"shield") {
  return installedPrograms(actor).find(item=>activeProgram(item) && isDefender(item,kind));
}

export const runnerHpPath="system.derivedStats.hp.value";

export async function brainDamageReduction(actor:Actor) {
  let total=Number(get(actor,"bonuses.brainDamageReduction")) || 0;
  const programs=installedPrograms(actor).filter(item=>activeProgram(item));
  if (!programs.length) return Math.max(0,total);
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
    for (const effect of program.effects ?? []) if (effect.transfer && !effect.disabled && !effect.isSuppressed)
      for (const change of effect.changes) if (change.key==="bonuses.brainDamageReduction") total-=Number(change.value)||0;
  }
  return Math.max(0,total);
}

export async function changeProgram(actor:Actor,program:Item,activate:boolean,avatar?:TokenDocument) {
  const deck=equippedDeck(actor);
  if (activate && deck?.rezProgram) await deck.rezProgram(program,avatar);
  else if (!activate && deck?.derezProgram) {
    await deck.derezProgram(program);
    // RED's unsetRezzed mutates the prepared system data only.
    if (get(program,"_source.system.isRezzed")===true)
      await program.update({"system.isRezzed":false} as Record<string,unknown>);
  }
  else await program.update({"system.isRezzed":activate} as Record<string,unknown>);
  if (get(program,"system.isRezzed")!==activate) throw Error("Cyberpunk RED did not update the program’s activation state.");
  if (activate && nativeProgramClass(program)==="Black ICE") {
    const flag="flags."+(game.system?.id ?? "cyberpunk-red-core");
    const id=get(program,flag+".biTokenId");
    const scene=avatar?.parent;
    const token=typeof id==="string" ? scene?.tokens.get(id) : undefined;
    if (!scene || !token) {
      await changeProgram(actor,program,false);
      throw Error("Cyberpunk RED did not place the Black ICE token on this NET scene.");
    }
    await program.update({[flag+".biTokenId"]:id,[flag+".sceneId"]:scene.id});
    const {playerIceArtwork}=await import("./architecture-catalog.js");
    const art=playerIceArtwork(program.name,token.actorId);
    if (art && art!==token.texture.src) {
      await token.update({texture:{src:art}},{animation:{duration:0}})
        .catch(error=>ui.notifications?.warn("Could not apply player artwork for "+program.name+". "+String(error.message ?? error)));
    }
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

export async function nativeRezDamage(actor:Actor,program:Item,damage:number) {
  const deck=equippedDeck(actor);
  if (deck?.reduceRezProgram && nativeProgramClass(program)!=="Black ICE") {
    const expected=Math.max(0,Number(get(program,"system.rez.value"))-damage);
    await deck.reduceRezProgram(program,damage);
    if (Number(get(program,"system.rez.value"))!==expected) throw Error("Check the program's REZ before closing the damage card.");
    if (Number(get(program,"system.rez.value"))===0) await changeProgram(actor,program,false);
    return;
  }
  throw Error("The target program has no supported native REZ handler.");
}
