import {saveChecked} from "./persistence.js";
import {exchangeContent, type NetExchange} from "./net-exchange.js";
import {describeNetDamage, showNetDice, type NetDamageRoll, type NetRoll} from "./net-roll.js";
import {MODULE_ID} from "./run-channel.js";

export interface DamageSpec {
  formula:string;
  label:string;
  reduction:number;
  multiplier?:number;
  group?:string;
}
export interface PendingDamage {
  exchange:NetExchange;
  defense:NetRoll;
  specs:DamageSpec[];
  attackerId:string|null;
  targetProgram?:string;
  shieldName?:string;
  targetName:string;
  status:"waiting"|"rolled"|"applying";
  rolls?:NetDamageRoll[];
}
const path="flags."+MODULE_ID+".pendingDamage";
export const cardDamage=(message:ChatMessage)=>foundry.utils.getProperty(message,path) as PendingDamage|undefined;

function content(damage:PendingDamage) {
  const defense=damage.defense;
  return exchangeContent(damage.exchange,{hit:true,defense:defense.total,defenseHTML:defense.html,
    defenseBreakdown:defense.breakdown,detail:damage.shieldName && damage.shieldName+" stopped the brain damage and derezzed.",damage:damage.rolls});
}

export function revealNetContest(message:ChatMessage,exchange:NetExchange,defense?:NetRoll) {
  const attacker=game.users?.get(exchange.rollerId ?? "") ?? game.user;
  const defender=game.users?.get(defense?.rollerId ?? "") ?? game.user;
  if (attacker) showNetDice(exchange.attackDice ?? [],attacker,message);
  if (defender) showNetDice(defense?.diceJSON ?? [],defender,message);
}

export async function offerDamage(exchange:NetExchange,defense:NetRoll,specs:DamageSpec[],attackerId:string|null,
  targetName=exchange.target,targetProgram?:string,shieldName?:string) {
  const message=game.messages?.get(exchange.messageId);
  if (!message) throw Error("The NET attack card is unavailable.");
  const damage:PendingDamage={exchange,defense,specs,attackerId,targetName,...(shieldName ? {shieldName} : {}),status:specs.length ? "waiting" : "rolled",...(targetProgram ? {targetProgram} : {})};
  await saveChecked(message,{[path]:damage,content:content(damage)});
  revealNetContest(message,exchange,defense);
}

export async function rollCardDamage(message:ChatMessage,damage:PendingDamage,user:User,modifier=0) {
  if (damage.status!=="waiting") throw Error("Damage has already been rolled.");
  if (!user.isGM && damage.attackerId!==user.id) throw Error("Only the attacker or GM can roll damage.");
  if (!Number.isSafeInteger(modifier) || Math.abs(modifier)>99) throw Error("Invalid damage modifier.");
  const rolls:NetDamageRoll[]=[];
  const dice:Roll[]=[];
  const groups=new Map<string,Roll>();
  for (const spec of damage.specs) {
    const formula=spec.formula+(modifier ? (modifier>0 ? "+" : "")+modifier : "");
    let roll=spec.group ? groups.get(spec.group) : undefined;
    if (!roll) {
      roll=await new Roll(formula).evaluate();
      dice.push(roll);
      if (spec.group) groups.set(spec.group,roll);
    }
    rolls.push(await describeNetDamage(roll,roll.formula || formula,spec.label,spec.reduction,spec.multiplier));
  }
  const rolled:PendingDamage={...damage,rolls,status:"rolled"};
  await saveChecked(message,{[path]:rolled,content:content(rolled)});
  showNetDice(dice,user,message);
}

export async function markDamageApplying(message:ChatMessage) {
  await saveChecked(message,{[path+".status"]:"applying"});
}
