import {currentDeck,gear,installedHardware,matchesGear,source,type DeckItem} from "./deck-gear.js";
import {activeProgram,changeProgram,installedPrograms,nativeProgramClass} from "./native-net.js";
import {onGMQueue} from "./run-channel.js";
import {runnersFor,sessionUpdate,type NetRun} from "./run-party.js";

const path="flags.pneuma-nettools.";
const get=(doc:object,key:string)=>foundry.utils.getProperty(doc,path+key);
type Copy={id:string;run:string;combat:string|null;drive?:string;phoenix:boolean;data:Item.CreateData};
const copies=(item:Item)=>(get(item,"recovery") as Copy[]|undefined) ?? [];
const backup=(deck:DeckItem)=>installedHardware(deck).find(item=>matchesGear(item,"backup"));
const isArmor=(item:Item)=>source(item)==="yommG7jwlXzoyf8Z" || /^armor$/i.test(item.name);
export function runnerContext(actor:Actor) {
  for(const scene of game.scenes ?? []) for(const run of runnersFor(scene)){
    const body=game.scenes?.find(s=>s.uuid===run.bodyUuid.split(".Token.")[0])?.tokens.find(token=>token.uuid===run.bodyUuid);
    if(body?.actor===actor || body?.actor?.uuid===actor.uuid) return {scene,run};
  }
}

export async function preventRandom(actor:Actor) {
  if (!gear(actor,"trap")) return false;
  const deck=currentDeck(actor),run=runnerContext(actor)?.run;
  if(!deck || !run || get(deck,"trapRun")===run.id) return false;
  await deck.update({[path+"trapRun"]:run.id});
  return true;
}

export async function saveDestroyed(actor:Actor,item:Item) {
  const deck=currentDeck(actor);
  const phoenix=!!gear(actor,"phoenix");
  const drive=gear(actor,"backup") && nativeProgramClass(item)!=="Black ICE" ? backup(deck!)?.id : undefined;
  if(!deck || !item.id || (!drive && !phoenix)) return;
  const run=runnerContext(actor)?.run;
  if(!run) return;
  const data=item.toObject();
  foundry.utils.setProperty(data,"system.isRezzed",false);
  foundry.utils.setProperty(data,"system.installedIn",[]);
  foundry.utils.setProperty(data,"system.isInstalled",false);
  const max=foundry.utils.getProperty(item,"system.rez.max");
  if(typeof max==="number")foundry.utils.setProperty(data,"system.rez.value",max);
  const flags=foundry.utils.getProperty(data,"flags."+(game.system?.id??"cyberpunk-red-core")) as Record<string,unknown>|undefined;
  if(flags){delete flags.biTokenId;delete flags.sceneId;}
  const copy:Copy={id:item.id,run:run.id,combat:run.combatId,drive:drive??undefined,phoenix,data};
  await deck.update({[path+"recovery"]:[...copies(deck).filter(c=>c.id!==item.id),copy]});
}

export async function recover(actor:Actor,deck:DeckItem,end:{combat:string}|{run:string;safe:boolean}){
  const saved=copies(deck);
  if(!saved.length)return;
  const keep:Copy[]=[];
  const restored:string[]=[];
  for(const record of saved){
    const copy={...record};
    const closing="run" in end && end.run===copy.run;
    const hasDrive=!!copy.drive && installedHardware(deck).some(item=>item.id===copy.drive);
    const driveReady=hasDrive && ("combat" in end ? end.combat===copy.combat : closing && (!copy.combat||!game.combats?.has(copy.combat)));
    if(!driveReady && !(closing && end.safe && copy.phoenix)){
      if(closing)copy.phoenix=false;
      if(hasDrive || copy.phoenix)keep.push(copy);
      continue;
    }
    try{
      // Preserve the original Item ID so reinstallation cannot refresh per-run uses.
      const item=actor.items.get(copy.id) ?? (await actor.createEmbeddedDocuments("Item",[copy.data],{keepId:true}))[0];
      if(!item)throw Error("Program creation failed.");
      if(!deck.getInstalledItems?.("program").some(p=>p.id===copy.id)){
        if(!deck.installItems || await deck.installItems([item])===false) {
          ui.notifications?.warn(item.name+" recovered to inventory. Check available deck slots.");
          continue;
        }
      }
      restored.push(item.name);
    }catch(error){keep.push(copy);console.error(error);ui.notifications?.warn("NETTools could not finish program recovery.");}
  }
  await deck.update({[path+"recovery"]:keep});
  if(restored.length)await report(actor,"Recovered "+restored.join(", ")+".");
}
async function report(actor:Actor,text:string) {
  const p=document.createElement("p"); p.textContent=text;
  await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),content:p.outerHTML});
}

export async function finishGear(actor:Actor,run:NetRun,safe:boolean){
  for(const deck of actor.items ?? [])if(String(deck.type)==="cyberdeck" && copies(deck).length)
    await recover(actor,deck,{run:run.id,safe});
}

async function restoreCombat(combat:Combat) {
  const actors=new Set<Actor>(game.actors ?? []);
  for(const row of combat.combatants)if(row.actor)actors.add(row.actor);
  for(const scene of game.scenes ?? [])for(const token of scene.tokens)if(!token.actorLink && token.actor)actors.add(token.actor);
  for(const actor of actors)for(const deck of actor.items ?? [])if(String(deck.type)==="cyberdeck" && copies(deck).some(c=>c.combat===combat.id))
    await recover(actor,deck,{combat:combat.id!});
}

export async function queueArmor(actor:Actor,item:Item){
  if(!isArmor(item)||!gear(actor,"sequencer"))return;
  const run=runnerContext(actor)?.run,deck=currentDeck(actor);
  if(!run||!deck)return;
  const combat=run.combatId && game.combats?.get(run.combatId);
  await deck.update({[path+"sequence"]:{run:run.id,skip:item.id,round:combat && combat.combatant?.id===run.combatantId ? combat.round : -1}});
}
export async function sequenceArmor(combat:Combat) {
  if(!combat.started || !combat.combatant)return;
  for(const scene of game.scenes ?? []) {
    const run=runnersFor(scene).find(r=>r.combatId===combat.id && r.combatantId===combat.combatant?.id);
    if(!run?.session||run.exiting)continue;
    const actor=combat.combatant.token?.actor ?? combat.combatant.actor;
    const deck=currentDeck(actor);
    const task=deck && get(deck,"sequence") as {run:string;round:number;skip:string}|undefined;
    if(!actor || !deck || task?.run!==run.id || task.round===combat.round)continue;
    await deck.update({[path+"-=sequence"]:null});
    const armors=installedPrograms(actor).filter(isArmor);
    if(!gear(actor,"sequencer")||armors.some(item=>activeProgram(item)))continue;
    const item=armors.find(item=>item.id!==task.skip && !run.session?.used[item.id!]);
    if(!item)continue;
    await changeProgram(actor,item,true);
    const state=foundry.utils.deepClone(run.session);
    state.used[item.id!]=1;
    if(!state.programs.some(row=>row.id===item.id))state.programs.push({id:item.id!});
    await scene.update(sessionUpdate(scene,run,state));
    await report(actor,"Defense Sequencer activated "+item.name+".");
  }
}

export function registerRecovery(){
  Hooks.on("deleteCombat",combat=>{if(game.user?.isActiveGM)void onGMQueue(()=>restoreCombat(combat)).catch(console.error);});
  Hooks.on("updateCombat",(combat,changes)=>{
    if(!game.user?.isActiveGM || changes.turn===undefined && changes.round===undefined)return;
    void onGMQueue(()=>combat.started ? sequenceArmor(combat) : restoreCombat(combat)).catch(console.error);
  });
  Hooks.on("updateItem",(item,changes)=>{
    if(!game.user?.isActiveGM)return;
    if(String(item.type)==="cyberdeck" && copies(item).length && foundry.utils.getProperty(changes,"system.installedItems.list")!==undefined){
      void onGMQueue(async()=>{
        const drives=installedHardware(item).map(i=>i.id);
        const saved=copies(item);
        const kept=saved.map(c=>c.drive&&!drives.includes(c.drive)?{...c,drive:undefined}:c).filter(c=>c.phoenix||c.drive);
        if(saved.some((c,i)=>c.drive!==kept[i]?.drive))await item.update({[path+"recovery"]:kept});
      }).catch(console.error);
    }
    if(item.actor && isArmor(item) && foundry.utils.getProperty(changes,"system.isRezzed")===false)
      void onGMQueue(()=>queueArmor(item.actor!,item)).catch(console.error);
  });
}
