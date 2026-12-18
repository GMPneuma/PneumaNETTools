import {saveChecked} from "./persistence.js";
export type NetRollOptions = {modifier:number; luck:number; adjustments?:RollTerm[]};
export type NetRoll = {total:number; breakdown:string; html?:string; diceJSON?:string[]; rollerId?:string};
export type NetDamageRoll = NetRoll & {label:string;formula:string;d6Faces?:number[]};
export type RollTerm = {label:string; value:number};
export type NativeCheckRoll = {
  toJSON?():unknown; resultTotal:number; roll():Promise<unknown>; addMod?(mods:{source:string;value:number}[]):void;
  rollTitle?:string; rollCard?:string; render?():Promise<string>; diceHTML?:string; criticalCard?:boolean;
  wasCritical?():boolean; _tableRoll?:{render():Promise<string>;toJSON?():unknown};
  mods?:{id?:string;source:string;value:number}[]; additionalMods?:number[]; luck?:number;
  handleRollDialog?(event:Pick<MouseEvent,"type"|"ctrlKey"|"metaKey">,actor:Actor,item?:Item):Promise<boolean>;
};
export type EvaluatedNativeCheck = {roll:NativeCheckRoll; optionsApplied:boolean};
const luckPath="system.stats.luck.value";

function availableLuck(actor?:Actor|null) {
  const value=actor && Number(foundry.utils.getProperty(actor,luckPath));
  return typeof value==="number" && Number.isSafeInteger(value) && value>0 ? value : 0;
}

export function netRollOptions(options?:NetRollOptions):NetRollOptions {
  if (options===undefined) return {modifier:0,luck:0};
  if (!options || !Number.isSafeInteger(options.modifier) || Math.abs(options.modifier)>99
      || !Number.isSafeInteger(options.luck) || options.luck<0) throw Error("Invalid NET roll modifier or Luck.");
  if (options.adjustments!==undefined && (!Array.isArray(options.adjustments) || options.adjustments.length>32 ||
    options.adjustments.some(term=>!term || typeof term.label!=="string" || term.label.length>120 ||
      !Number.isSafeInteger(term.value) || Math.abs(term.value)>99)))
    throw Error("Invalid Interface roll modifiers.");
  return options;
}

export async function withNetLuck<T>(actor:Actor|null|undefined, luck:number, action:()=>Promise<T>) {
  if (!luck) return action();
  const available=availableLuck(actor);
  if (!actor || luck>available) throw Error("The roller does not have enough Luck.");
  await saveChecked(actor,{[luckPath]:available-luck});
  try { return await action(); }
  catch (error) {
    if (Number(foundry.utils.getProperty(actor,luckPath))===available-luck) await saveChecked(actor,{[luckPath]:available});
    throw error;
  }
}

export function rollOptionTerms(options:NetRollOptions):RollTerm[] {
  const terms:RollTerm[]=[...(options.adjustments ?? [])];
  if (options.modifier) terms.push({label:"Modifier",value:options.modifier});
  if (options.luck) terms.push({label:"Luck",value:options.luck});
  return terms;
}

type NativeRollClasses = {
  CPRRoll?:{create(title:string,formula:string):NativeCheckRoll};
  CPRInterfaceRoll?:{create(type:string,label:string,rank:number,statName?:string,statValue?:number):NativeCheckRoll};
};
let nativeRolls:Promise<NativeRollClasses|undefined>|undefined;
async function loadNativeRolls() {
  const path=foundry.utils.getRoute("systems/cyberpunk-red-core/modules/rolls/cpr-rolls.js");
  nativeRolls ??= import(path).catch(error=>{console.error("NETTools | Native dice renderer",error);return undefined;});
  return nativeRolls;
}

export async function createNativeInterface(title:string,rank:number,statName?:string,statValue?:number) {
  const roll=(await loadNativeRolls())?.CPRInterfaceRoll?.create("interfaceAbility","Interface",rank,statName,statValue);
  if (roll) roll.rollTitle=title;
  return roll;
}

async function createNativeCheck(title:string,terms:RollTerm[]) {
  if (game.system?.id!=="cyberpunk-red-core") return;
  const roll=(await loadNativeRolls())?.CPRRoll?.create(title,"1d10red");
  if (!roll?.addMod) return;
  if (terms.length) roll.addMod(terms.map(({label,value})=>({source:label,value})));
  await roll.roll();
  return roll;
}

async function nativeHTML(roll:NativeCheckRoll,title:string) {
  if (!roll.rollCard || !roll.render) return;
  try {
    roll.rollTitle=title;
    roll.criticalCard=roll.wasCritical?.() ?? false;
    roll.diceHTML=await (roll._tableRoll ?? roll).render!();
    return await foundry.applications.handlebars.renderTemplate(roll.rollCard,roll as NativeCheckRoll & Record<string,unknown>);
  } catch (error) {
    console.error("NETTools | Could not render native roll",error);
  }
}

export async function netCheck(terms:RollTerm[], options=netRollOptions(), native?:EvaluatedNativeCheck,title="NET Check"):Promise<NetRoll> {
  const parts=[...terms];
  const optionTerms=rollOptionTerms(options);
  const roll=native?.roll ?? await createNativeCheck(title,[...terms,...optionTerms]);
  const diceJSON:string[]=[];
  const capture=(die:{toJSON?():unknown})=>{
    if (die.toJSON) diceJSON.push(JSON.stringify(die.toJSON()));
  };
  const fallbackDie=async()=>{
    const die=await new Roll("1d10").evaluate();
    capture(die);
    return die.total!;
  };
  if (!roll) {
    const first=await fallbackDie();
    parts.push({label:"1d10",value:first});
    if (first===1 || first===10) {
      const extra=await fallbackDie();
      parts.push({label:first===10 ? "Critical success" : "Critical failure",value:first===10 ? extra : -extra});
    }
  } else {
    capture(roll._tableRoll ?? roll);
    const optionTotal=(native?.optionsApplied ?? true) ? optionTerms.reduce((sum,term)=>sum+term.value,0) : 0;
    parts.push({label:"Dice & native modifiers",value:roll.resultTotal-optionTotal-parts.reduce((sum,term)=>sum+term.value,0)});
  }
  parts.push(...optionTerms);
  const total=parts.reduce((sum,term)=>sum+term.value,0);
  const html=roll && roll.resultTotal===total ? await nativeHTML(roll,title) : undefined;
  return {total,...(diceJSON.length ? {diceJSON} : {}),breakdown:parts.map(({label,value})=>label+" "+(value<0 ? "−"+Math.abs(value) : value)).join(" · ")+" = "+total,...(html ? {html} : {})};
}

export async function describeNetDamage(roll:Roll,formula:string,label:string,reduction=0,multiplier=1):Promise<NetDamageRoll> {
  const total=roll.total!;
  const dice=roll.dice?.flatMap(term=>term.results.filter(result=>result.active!==false).map(result=>result.result)) ?? [];
  const breakdown=formula+(dice.length ? " ("+dice.join(", ")+")" : "")+" = "+total+
    (reduction>0 || multiplier!==1 ? ". Reduction "+reduction+(multiplier!==1 ? ", deck x"+multiplier : "")+", final damage "+Math.max(0,total-reduction)*multiplier+"." : "");
  const html=await roll.render?.().catch(error=>{console.error("NETTools | Could not render damage dice",error);return undefined;});
  const d6Faces=dice.length && roll.dice.every(term=>term.faces===6) ? dice : undefined;
  return {label,formula,total,breakdown,html,...(d6Faces ? {d6Faces} : {})};
}

export function showNetDice(rolls:readonly (Roll|string)[],user:User,message:ChatMessage) {
  const animation=(game as unknown as {dice3d?:{showForRoll(roll:Roll,user:User,sync:boolean,recipients:string[]|null,blind:boolean):Promise<unknown>}}).dice3d;
  if (!animation?.showForRoll) return;
  const recipients=(message.whisper ?? []).filter((id):id is string=>typeof id==="string");
  for (const entry of rolls) {
    try {
      const roll=typeof entry==="string" ? Roll.fromJSON(entry) as Roll : entry;
      void animation.showForRoll(roll,user,true,recipients.length ? recipients : null,!!message.blind).catch(console.error);
    } catch (error) { console.error("NETTools | Dice animation",error); }
  }
}

const initiativeTokens=new Set<string>();

export async function rollNetInitiative(combat:Combat, rows:Combatant[]) {
  const tokens=rows.flatMap(row=>row.tokenId ? [row.tokenId] : []);
  for (const token of tokens) initiativeTokens.add(token);
  try {
    await combat.rollInitiative(rows.map(row=>row.id!),{updateTurn:false,messageOptions:{flags:{
      "pneuma-nettools":{space:"netspace",header:{title:"Initiative",action:"Initiative"}}
    }}});
  } finally {
    for (const token of tokens) initiativeTokens.delete(token);
  }
}

// RED renders its initiative card directly and can ignore Foundry's messageOptions.
export function isNetInitiativeCard(roll:{rollCard?:string;entityData?:{token?:string}}) {
  return !!roll.entityData?.token && initiativeTokens.has(roll.entityData.token)
    && roll.rollCard?.endsWith("/cpr-initiative-rollcard.hbs")===true;
}
