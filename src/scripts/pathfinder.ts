import {MODULE_ID,sendCommand} from "./run-channel.js";
import {grantPageAccess,linkedPage} from "./journal-pages.js";

interface Discovery {architectureUuid:string;dv:number;journalPageUuid:string}
declare global {
  interface SettingConfig {"pneuma-nettools.pathfinderDiscovery":Discovery[]}
}

// Keep permission-granting links under GM control even on player-owned Items.
function discoveries() {
  const values=game.settings?.get(MODULE_ID,"pathfinderDiscovery");
  return Array.isArray(values) ? values : [];
}

export function discoveryFor(architectureUuid:string):Discovery {
  const row=discoveries().find(entry=>entry.architectureUuid===architectureUuid);
  // A previous whole-entry link needs an explicit page choice by the GM.
  return {architectureUuid,dv:row?.dv ?? 6,journalPageUuid:row?.journalPageUuid ?? (row ? "legacy" : "")};
}

export async function saveDiscovery(value:Discovery) {
  if (!game.user?.isGM) return;
  const rows=discoveries().filter(row=>row.architectureUuid!==value.architectureUuid);
  if (value.journalPageUuid) rows.push({...value});
  await game.settings!.set(MODULE_ID,"pathfinderDiscovery",rows);
}

export function discoveryPage(uuid:string,total:number) {
  const {dv,journalPageUuid}=discoveryFor(uuid);
  if (!journalPageUuid || !(total>dv)) return;
  const page=linkedPage(journalPageUuid);
  if (!page) ui.notifications?.warn("The Pathfinder Discovery Page is unavailable. Check the NetArch settings.");
  return page;
}

export async function discoverJournal(page:JournalEntryPage,userId:string) {
  const user=game.users?.get(userId);
  if (!user) throw Error("The Pathfinder runner is missing.");
  await grantPageAccess(page,user);
  await ChatMessage.create({whisper:[...new Set([userId,...(game.users?.filter(u=>u.isGM).map(u=>u.id!) ?? [])])],
    content:"<p>Pathfinder discovery</p>@UUID["+page.uuid+"]"});
}

export interface PathfinderCard {sceneId:string;runId:string;key:string;resolved?:number}

async function choose(card:PathfinderCard,messageId:string,manual:boolean) {
  let levels:number|undefined;
  if (manual) {
    const value:unknown=await foundry.applications.api.DialogV2.wait({
      window:{title:"Reveal X levels"},
      content:'<label>Levels ahead on each branch<input name="levels" type="number" min="0" step="1" value="1" required></label>',
      rejectClose:false,buttons:[
        {action:"cancel",label:"Cancel"},
        {action:"reveal",label:"Reveal",default:true,callback:(_event,button)=>new FormData(button.form ?? undefined).get("levels")},
      ],
    });
    if (typeof value!=="string" || !value || value==="cancel") return;
    levels=Number(value);
  }
  await sendCommand({action:"revealPathfinder",sceneId:card.sceneId,runId:card.runId,messageId,levels,
    turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
}

export function registerPathfinder() {
  game.settings!.register(MODULE_ID,"pathfinderDiscovery",{scope:"world",config:false,type:Array,default:[]});
  Hooks.on("renderChatMessageHTML",(message,html)=>{
    const card=foundry.utils.getProperty(message,"flags."+MODULE_ID+".pathfinder") as PathfinderCard|undefined;
    if (!card || !message.author?.isGM || message.visible===false || message.isContentVisible===false) return;
    const root=html.querySelector(".pnt-net-exchange");
    if (!root) return;
    root.querySelector(".pnt-pathfinder-actions")?.remove();
    const row=document.createElement("div");
    row.className="pnt-pathfinder-actions";
    if (card.resolved!==undefined) row.textContent="Floors scouted: "+card.resolved;
    else if (game.user?.isGM) {
      for (const manual of [false,true]) {
        const button=document.createElement("button");
        button.type="button";
        button.textContent=manual ? "Reveal X levels" : "RAW Reveal";
        button.onclick=async()=>{
          const buttons=row.querySelectorAll("button");
          buttons.forEach(b=>b.disabled=true);
          try { await choose(card,message.id!,manual); }
          catch(error) { ui.notifications?.warn(error instanceof Error ? error.message : String(error)); }
          finally { buttons.forEach(b=>b.disabled=false); }
        };
        row.append(button);
      }
    } else return;
    root.append(row);
  });
}
