import {combatScenes} from "./run-index.js";
import {currentDeck,gear,source,deckDisabled} from "./deck-gear.js";
import {MODULE_ID,onGMQueue,sceneResources,sendCommand,type Command} from "./run-channel.js";
import {runnersFor,type NetRun} from "./run-party.js";
import {installedPrograms,activeProgram} from "./native-net.js";
import {planActivity} from "./net-session.js";

const path="flags."+MODULE_ID+".entryBonus";
const get=(o:object,key:string)=>foundry.utils.getProperty(o,key);
const turn=(combat?:Combat)=>combat?.started ? [combat.id,combat.round,combat.turn,combat.combatant?.id].join("/") : "";
interface Offer {sceneId:string;runId:string;userId:string;deckId:string;turn:string;label:string;max:number;messageId?:string}
export function opening(actor:Actor){
  const ready=installedPrograms(actor).filter(item=>!activeProgram(item));
  if(gear(actor,"scout"))return {label:"Free Pathfinder",max:1,items:[]};
  const warrior=gear(actor,"warrior");
  const count=warrior || gear(actor,"kestrel");
  if(!count)return;
  const items=ready.filter(i=>warrior ? source(i)==="yommG7jwlXzoyf8Z"||/^armor$/i.test(i.name) :
    source(i)==="XySJZT4SbLBmOihf"||/^speedy gonzalve[sz]$/i.test(i.name));
  if(items.length)return {label:warrior?"Rez Armor":"Rez Speedy Gonzalvez",max:Math.min(count,items.length),items};
}

export async function offerEntry(scene:Scene,run:NetRun,actor:Actor){
  const choice=opening(actor),avatar=scene.tokens.get(run.avatarId);
  if(!choice || !avatar)return;
  const offer:Offer={sceneId:scene.id!,runId:run.id,userId:run.userId,deckId:currentDeck(actor)!.id!,
    turn:turn(run.combatId ? game.combats?.get(run.combatId) : undefined),label:choice.label,max:choice.max};
  const message=await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),whisper:[run.userId],
    content:"<strong>Jack In</strong><p>Optional deck bonus before your first action.</p>",
    flags:{[MODULE_ID]:{space:"netspace",entryBonus:offer}}});
  if(message)await avatar.update({[path]:{...offer,messageId:message.id}});
}

export async function expireEntry(scene:Scene,run:NetRun){
  const avatar=scene.tokens.get(run.avatarId);
  const offer=avatar && get(avatar,path) as Offer|undefined;
  if(!avatar || !offer)return;
  await avatar.update({["flags."+MODULE_ID+".-=entryBonus"]:null});
  if(offer.messageId)await game.messages?.get(offer.messageId)?.update({["flags."+MODULE_ID+".-=entryBonus"]:null,
    content:"<strong>Jack In</strong><p>Deck bonus closed.</p>"}).catch(console.error);
}

export async function takeEntry(scene:Scene,run:NetRun,actor:Actor,cmd:Command){
  const offer=get(scene.tokens.get(run.avatarId)??{},path) as Offer|undefined;
  const choice=opening(actor);
  const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  if(!offer || offer.runId!==run.id || offer.deckId!==currentDeck(actor)?.id || !cmd.messageId || offer.messageId!==cmd.messageId ||
    offer.turn && offer.turn!==turn(combat) || run.exiting || deckDisabled(actor))throw Error("This Jack In bonus expired.");
  const count=cmd.levels ?? 0;
  if(count && (!choice || choice.label!==offer.label || !Number.isSafeInteger(count)||count<1||count>Math.min(offer.max,choice.max)))
    throw Error("That deck bonus is unavailable.");
  await expireEntry(scene,run);
  for(let i=0;i<count;i++){
    const item=choice?.items[i];
    const current=runnersFor(scene).find(r=>r.id===run.id);
    if(!current)break;
    const plan=await planActivity(scene,current,actor,item ? {id:"activate-program",program:item.id!}:{id:"pathfinder"},
      offer.turn,()=>{if(offer.turn && offer.turn!==turn(combat))throw Error("The turn changed.");});
    await plan.apply();
    const row=run.combatantId && combat?.combatants.get(run.combatantId);
    if(item && row && combat?.started){
      const ledger="flags."+MODULE_ID+".actions";
      const same=get(row,ledger+".round")===combat.round;
      const programs=same ? get(row,ledger+".programs") as string[]|undefined : [];
      await row.update({[ledger+".round"]:combat.round,[ledger+".programs"]:[...(programs??[]),item.id],
        ...(!same?{[ledger+".spent"]:0}:{})});
    }
  }
}

export function registerEntryCards(){
  Hooks.on("updateCombat",(combat,changes)=>{
    if(!game.user?.isActiveGM || changes.turn===undefined && changes.round===undefined)return;
    for(const scene of combatScenes(combat.id))for(const run of runnersFor(scene)){
      if(run.combatId!==combat.id)continue;
      const offer=get(scene.tokens.get(run.avatarId)??{},path) as Offer|undefined;
      if(!offer || offer.runId!==run.id)continue;
      if(offer.turn ? offer.turn!==turn(combat) : combat.round!>1 || combat.previous?.combatantId===run.combatantId)
        void onGMQueue(()=>expireEntry(scene,run),sceneResources(scene)).catch(console.error);
    }
  });
  Hooks.on("renderChatMessageHTML",(message,html)=>{
    const offer=get(message,path) as Offer|undefined;
    if(!offer || !message.author?.isGM || game.user?.id!==offer.userId || message.isContentVisible===false)return;
    const host=html.querySelector(".message-content") ?? html;
    host.querySelector(".pnt-entry-options")?.remove();
    const bar=document.createElement("div");
    bar.className="pnt-entry-options";
    for(let count=offer.max;count>=0;count--){
      const button=document.createElement("button");
      button.type="button";
      button.textContent=count ? offer.label+(offer.max>1 ? " ×"+count : "") : "Skip";
      button.onclick=async()=>{
        bar.inert=true;
        try{await sendCommand({action:"entryBonus",sceneId:offer.sceneId,runId:offer.runId,levels:count,messageId:message.id!,
          turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});}
        catch(error){ui.notifications?.warn(String(error));bar.inert=false;}
      };
      bar.append(button);
    }
    host.append(bar);
  });
}

function swapType(item:Item){
  const name=item.name.trim().toLowerCase();
  if(name==="sword"||name==="banhammer")return name;
  return source(item)==="iHUrp2OkBZb3Ugf8"?"sword":source(item)==="ccLHU1Ym4K4mnOds"?"banhammer":undefined;
}
export function smithyOptions(body:TokenDocument){
  if(!body.actor||!gear(body.actor,"smithy")||!installedPrograms(body.actor).some(swapType))return [];
  return [{label:"Smithy (Meat Action)",icon:"fa-repeat",action:()=>sendCommand({action:"smithy",sceneId:body.parent!.id!,
    bodyUuid:body.uuid,runId:null,turnKey:"",accessPointUuid:null,total:null})}];
}
export async function swapPrograms(actor:Actor){
  if(!gear(actor,"smithy")||deckDisabled(actor))throw Error("Smithy is unavailable.");
  const updates=installedPrograms(actor).flatMap(item=>{
    const type=swapType(item);
    if(!type)return [];
    const sword=type==="banhammer";
    return [{_id:item.id!,name:sword?"Sword":"Banhammer","system.damage.standard":sword?"2d6":"3d6",
      "system.damage.blackIce":sword?"3d6":"2d6"}];
  });
  if(!updates.length)throw Error("No Sword or Banhammer is installed.");
  await actor.updateEmbeddedDocuments("Item",updates);
  await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),content:"<strong>Smithy</strong> Swapped "+updates.length+" programs using a Meat Action."}).catch(console.error);
}
