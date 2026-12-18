import {activeScenes,combatScenes} from "./run-index.js";
import {changesSeatFields} from "./netarch/changed-fields.js";
import {currentDeck,gear,installedHardware,matchesGear,source,type DeckItem} from "./deck-gear.js";
import {activeProgram,changeProgram,installedPrograms,nativeProgramClass} from "./native-net.js";
import {onGMQueue,sceneResources} from "./run-channel.js";
import {runnersFor,sessionUpdate,type NetRun} from "./run-party.js";

const path="flags.pneuma-nettools.";
const get=(doc:object,key:string)=>foundry.utils.getProperty(doc,path+key);
type Copy={id:string;run:string;combat:string|null;drive?:string;phoenix:boolean;data:Item.CreateData};
const copies=(item:Item)=>(get(item,"recovery") as Copy[]|undefined) ?? [];
const backup=(deck:DeckItem)=>installedHardware(deck).find(item=>matchesGear(item,"backup"));
const isArmor=(item:Item)=>source(item)==="yommG7jwlXzoyf8Z" || /^armor$/i.test(item.name);
export function runnerContext(actor:Actor) {
  for(const scene of activeScenes()) for(const run of runnersFor(scene)){
    const [,sceneId,,tokenId]=run.bodyUuid.split(".");
    const physical=game.scenes?.get(sceneId!) ?? game.scenes?.find(s=>s.uuid==="Scene."+sceneId);
    const body=physical?.tokens.get(tokenId!) ?? physical?.tokens.find(token=>token.uuid===run.bodyUuid);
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
  indexDeck(deck,actor);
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
  indexDeck(deck,actor);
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

// Disconnected runners can still have backups. Rebuild on reload or GM handoff,
// then maintain only decks with recovery records, including synthetic actors.
const backups=new Map<string,Map<Item,Actor>>();
function forgetDeck(deck:Item) {
  for (const [id,rows] of backups) {
    rows.delete(deck);
    if (!rows.size) backups.delete(id);
  }
}
function indexDeck(deck:Item,actor=deck.actor) {
  if (String(deck.type)!=="cyberdeck" || !actor) return;
  forgetDeck(deck);
  for (const copy of copies(deck)) if (copy.combat && copy.drive) {
    const rows=backups.get(copy.combat) ?? new Map<Item,Actor>();
    rows.set(deck,actor);
    backups.set(copy.combat,rows);
  }
}
function indexActor(actor:Actor) {
  for (const deck of actor.items ?? []) if (String(deck.type)==="cyberdeck" && copies(deck).length) indexDeck(deck,actor);
}
function forgetActor(actor:Actor) {
  for (const rows of backups.values()) for (const [deck,owner] of rows)
    if (owner===actor || owner.uuid===actor.uuid) forgetDeck(deck);
}
let indexed=false;
function syncBackups() {
  const active=!!game.user?.isActiveGM;
  if (indexed===active) return;
  indexed=active;
  backups.clear();
  if (!active) return;
  for (const actor of game.actors ?? []) indexActor(actor);
  for (const scene of game.scenes ?? []) for (const token of scene.tokens)
    if (!token.actorLink && token.actor) indexActor(token.actor);
}
function restoreCombat(combat:Combat) {
  if (!game.user?.isActiveGM || !combat.id) return;
  const id=combat.id;
  const rows=backups.get(id);
  const scenes=Array.from(combatScenes(id));
  if (!rows?.size && !scenes.length) return;
  const keys=["Combat."+id,...scenes.flatMap(sceneResources),...Array.from(rows?.values() ?? [],actor=>actor.uuid)];
  void onGMQueue(async()=>{
    for (const [deck,actor] of Array.from(backups.get(id) ?? []))
      if (actor.items.get(deck.id!)===deck && copies(deck).some(copy=>copy.combat===id)) await recover(actor,deck,{combat:id});
      else forgetDeck(deck);
  },keys).catch(console.error);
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
  for(const scene of Array.from(combatScenes(combat.id))) {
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
  Hooks.once?.("ready",syncBackups);
  Hooks.on("userConnected",user=>{if(user.isGM) syncBackups();});
  Hooks.on("createItem",item=>{if(game.user?.isActiveGM) indexDeck(item);});
  Hooks.on("deleteItem",item=>{if(String(item.type)==="cyberdeck") forgetDeck(item);});
  Hooks.on("deleteActor",forgetActor);
  Hooks.on("deleteToken",token=>{if (backups.size && !token.actorLink && token.actor) forgetActor(token.actor);});
  Hooks.on("createActor",actor=>{if(game.user?.isActiveGM) indexActor(actor);});
  Hooks.on("createToken",token=>{if(game.user?.isActiveGM && !token.actorLink && token.actor) indexActor(token.actor);});
  Hooks.on("updateToken",(token,changes)=>{
    if (!game.user?.isActiveGM || !changesSeatFields(changes,["actorId","actorLink","delta.items"])) return;
    for (const rows of backups.values()) for (const [deck,owner] of rows) if (owner.token===token) forgetDeck(deck);
    if (!token.actorLink && token.actor) indexActor(token.actor);
  });
  Hooks.on("deleteCombat",restoreCombat);
  Hooks.on("updateCombat",(combat,changes)=>{
    if(!game.user?.isActiveGM || changes.turn===undefined && changes.round===undefined)return;
    if (!combat.started) return restoreCombat(combat);
    const scenes=Array.from(combatScenes(combat.id));
    if (!scenes.length) return;
    const row=combat.combatant?.id,round=combat.round;
    void onGMQueue(async()=>{
      if (combat.round===round && combat.combatant?.id===row) await sequenceArmor(combat);
    },["Combat."+combat.id,...scenes.flatMap(sceneResources)]).catch(console.error);
  });
  Hooks.on("updateItem",(item,changes)=>{
    if(!game.user?.isActiveGM)return;
    if(changesSeatFields(changes,[path+"recovery"])) indexDeck(item);
    if(String(item.type)==="cyberdeck" && copies(item).length && foundry.utils.getProperty(changes,"system.installedItems.list")!==undefined){
      void onGMQueue(async()=>{
        const drives=installedHardware(item).map(i=>i.id);
        const saved=copies(item);
        const kept=saved.map(c=>c.drive&&!drives.includes(c.drive)?{...c,drive:undefined}:c).filter(c=>c.phoenix||c.drive);
        if(saved.some((c,i)=>c.drive!==kept[i]?.drive))await item.update({[path+"recovery"]:kept});
      },[item.actor?.uuid ?? item.uuid]).catch(console.error);
    }
    if(item.actor && isArmor(item) && foundry.utils.getProperty(changes,"system.isRezzed")===false)
      void onGMQueue(()=>queueArmor(item.actor!,item),[item.actor!.uuid]).catch(console.error);
  });
}
