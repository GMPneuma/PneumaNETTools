import {gear} from "./deck-gear.js";
import { activeProgram, blackIceActorSource, nativeProgramClass } from "./native-net.js";
import { deployedBy } from "./deck-ice.js";
import { canSeeAccessPoint } from "./access.js";
import { accessPointInterface, confirmEndRunner, runnerInterface, type InterfaceAction } from "./interface.js";
import { catalogEntryForToken, objectCatalog } from "./architecture-catalog.js";
import { activityActionCost, adjacentRooms, avatarRoom, controlDeviceUuidSync, installedPrograms, isBolt, mapFor, programProfile, rootObject, tokenObject, tokenRoom } from "./net-session.js";
import {directIceTarget} from "./black-ice.js";
import { canDirectIce, demonAction, demonStatus, grantNetActions, jackOutReason, linksFor, programActivationBlock, remainingActions, runActivity, runCommand, runFor, turnKey } from "./run.js";
import { nodeTurn, runnersFor, isResidentToken, runnerBody } from "./run-party.js";
import { netDefinitions } from "./reference-settings.js";
import { passwordInfo } from "./obstacle.js";
import { stealthPath } from "./net-stealth.js";
import {netArtworkFilter,netTokenVisibility} from "./net-view.js";
import { changesSeatFields } from "./netarch/changed-fields.js";
import { netRestricted } from "./net-effects.js";
import {activePossessions,borrowedPrograms,netRunnerActor,programPossessed,swarmLocked} from "./progmas.js";

declare module "fvtt-types/configuration" {
  namespace Hooks {
    interface HookConfig {
      pneumaCombatToolsRenderCTH: (hud: TokenHUD, root: HTMLElement, data: {selfCTH?:boolean}) => void;
    }
  }
}

type ActionCategory = "programs" | "net" | "movement";
type MenuAction = InterfaceAction & {disabled?:boolean; gm?:boolean; category?:ActionCategory; iceTarget?:TokenDocument};
const categories = [
  {id:"programs",label:"Rez Programs",icon:"pnt-rez-glyph"},
  {id:"net",label:"NET Actions",icon:"fa-microchip"},
  {id:"movement",label:"Movement",icon:"fa-diagram-project"},
] as const satisfies readonly {id:ActionCategory; label:string; icon:string}[];
const get = (doc:object, flag:string) => foundry.utils.getProperty(doc,"flags.pneuma-nettools."+flag);

function tokenHUD() {
  return canvas?.tokens?.hud as (TokenHUD & {bind(token:Token):Promise<void>}) | undefined;
}

function openTokenHUD(token:Token) {
  const hud=tokenHUD();
  if (hud) void Promise.resolve(hud.object===token ? hud.render() : hud.bind(token)).catch(notify);
}

function notify(error:unknown) {
  ui.notifications?.error(error instanceof Error ? error.message : String(error));
}

async function chooseProgramTarget(name:string, programs:Item[]) {
  const label=document.createElement("label");
  const select=document.createElement("select");
  select.name="program";
  for (const item of programs) select.add(new Option(item.name,item.id!));
  label.append("Target program",select);
  const result:unknown=await foundry.applications.api.DialogV2.wait({
    window:{title:name},content:label,modal:true,rejectClose:false,
    buttons:[{action:"cancel",label:"Cancel"},{action:"attack",label:"Attack",default:true,callback:()=>select.value}],
  });
  return programs.find(item=>item.id===result)?.id;
}

async function choosePortalAccess(scene:Scene,own:string) {
  const fields=document.createElement("fieldset");
  const avatars=new Set(runnersFor(scene).map(run=>run.avatarId));
  for (const token of scene.tokens) {
    if (!token.id || token.id===own || token.hidden || !avatars.has(token.id) && !deployedBy(token)) continue;
    if (token.object && !token.object.isVisible) continue;
    const label=document.createElement("label");
    const input=document.createElement("input");
    input.type="checkbox";input.value=token.id;
    label.append(input,token.name);
    fields.append(label);
  }
  if (!fields.childElementCount) return [];
  return foundry.applications.api.DialogV2.wait({
    window:{title:"Portal access"},content:fields,rejectClose:false,
    buttons:[{action:"cancel",label:"Cancel"},{action:"grant",label:"Open Portal",default:true,
      callback:()=>Array.from(fields.querySelectorAll<HTMLInputElement>("input:checked"),input=>input.value)}],
  });
}

async function chooseDisguise() {
  const options=document.createElement("select");
  for (const entry of objectCatalog(false).filter(entry=>entry.id.startsWith("ice-") && entry.id!=="ice-typhoid-mary"))
    options.add(new Option(entry.label,entry.id));
  const chosen=await foundry.applications.api.DialogV2.wait({
    window:{title:"Choose Typhoid Mary's disguise"},content:options,rejectClose:false,
    buttons:[{action:"cancel",label:"Cancel"},{action:"rez",label:"Rez",default:true,callback:()=>options.value}],
  });
  return typeof chosen==="string" && chosen.startsWith("ice-") ? chosen : undefined;
}

function isNetTarget(doc:TokenDocument) {
  return !!(tokenObject(doc) || rootObject(doc) || get(doc,"generatedIce")) ||
    ["blackice","demon"].includes(String(doc.actor?.type).toLowerCase());
}

function mountInterface(root:HTMLElement, control:HTMLElement) {
  // APs have no normal token actions. Keep Interface in the first right-hand
  // column even when Combat Tools finishes rendering after the native HUD.
  if (root.classList.contains("pneuma-ap-hud")) {
    const native=root.querySelector(":scope > .col.right");
    if (native && control.parentElement!==native) native.prepend(control);
    return;
  }
  const combatColumn=root.querySelector("[data-self-cth], :scope > div > .pneuma-combat-column.right");
  const fallback=root.querySelector(".pnt-interface-column");
  if (combatColumn) {
    const settings=combatColumn.querySelector(":scope > [data-self-settings-toggle]");
    if (settings) settings.before(control);
    else combatColumn.prepend(control);
    fallback?.remove();
    return;
  }
  const nativeColumn=root.querySelector(":scope > .col.right");
  if (!nativeColumn) return;
  if (fallback) {
    fallback.append(control);
  } else {
    const column=document.createElement("div");
    column.className="col right pnt-interface-column";
    column.append(control);
    nativeColumn.append(column);
  }
}

function actionIcon(name:string) {
  const icon=document.createElement("i");
  icon.className=name==="pnt-rez-glyph" ? name : "fas "+name;
  icon.setAttribute("aria-hidden","true");
  return icon;
}

function actionPanel(title:string, actions:MenuAction[], onAction?:()=>void) {
  const panel=document.createElement("section");
  panel.className="pneuma-combat-menu pneuma-self-menu pnt-interface-menu";
  panel.setAttribute("aria-label",title);
  const heading=document.createElement("strong");
  heading.className="combat-heading";
  heading.textContent=title;
  const list=document.createElement("ul");
  panel.append(heading,list);
  const targets=new Map<TokenDocument|undefined,MenuAction[]>();
  for (const action of actions) {
    const group=targets.get(action.iceTarget);
    if (group) group.push(action);
    else targets.set(action.iceTarget,[action]);
  }
  for (const [target,group] of targets) {
    const rows=target ? document.createElement("ul") : list;
    if (target) {
      const section=document.createElement("section");
      section.setAttribute("aria-label",target.name);
      const label=document.createElement("strong");
      label.className="combat-heading";
      label.textContent=target.name;
      section.append(label,rows);
      panel.append(section);
    }
    for (const entry of group) appendAction(rows,entry,onAction);
  }
  return panel;
}

function appendAction(list:HTMLUListElement,entry:MenuAction,onAction?:()=>void) {
  const button=document.createElement("button");
  button.type="button";
  button.className="combat-weapon-name ui-control";
  button.disabled=!!(entry.disabled || entry.reason);
  if (entry.reason) button.title=entry.reason;
  const label=document.createElement("span");
  label.textContent=entry.label;
  button.append(actionIcon(entry.icon),label);
  button.addEventListener("click",async event=>{
    event.stopPropagation();
    button.disabled=true;
    onAction?.();
    try { await entry.action(event); }
    catch (error) { notify(error); }
    finally { button.disabled=false; }
  });
  const row=document.createElement("li");
  row.append(button);
  list.append(row);
}

function buildNetMenu(root:HTMLElement, title:string, actions:MenuAction[], close:()=>void, reposition:()=>void) {
  const groups=categories.map(category=>({
    ...category, actions:actions.filter(action=>(action.category ?? "net")===category.id),
  })).filter(group=>group.actions.length);
  if (groups.length===1) {
    const group=groups[0]!;
    root.append(actionPanel(group.id==="net" ? title : group.label,group.actions,close));
    return;
  }

  const toolbar=document.createElement("div");
  toolbar.className="pnt-net-categories";
  toolbar.setAttribute("role","group");
  toolbar.setAttribute("aria-label","NET action categories");
  root.append(toolbar);
  const choices=groups.map(group=>{
    const panel=actionPanel(group.label,group.actions,close);
    panel.id="pnt-net-category-"+group.id;
    const button=document.createElement("button");
    button.type="button";
    button.className="control-icon ui-control";
    button.title=group.label;
    button.setAttribute("aria-label",group.label);
    button.setAttribute("aria-controls",panel.id);
    button.append(actionIcon(group.icon));
    toolbar.append(button);
    root.append(panel);
    return {id:group.id,button,panel};
  });
  const select=(id:ActionCategory)=>{
    for (const choice of choices) {
      const selected=choice.id===id;
      choice.button.classList.toggle("active",selected);
      choice.button.setAttribute("aria-expanded",String(selected));
      choice.panel.hidden=!selected;
    }
  };
  for (const choice of choices) choice.button.addEventListener("click",()=>{
    select(choice.id);
    reposition();
  });
  select(choices[0]!.id);
}

function nativeHudRows(hud:HTMLElement) {
  for (const side of ["right","left"]) {
    const rows=Array.from(hud.querySelectorAll(":scope > .col."+side+" > :is(.control-icon, button)")).flatMap(control=>{
      const box=control.getBoundingClientRect();
      return box.width && box.height && getComputedStyle(control).visibility==="visible" ? [box] : [];
    });
    if (rows.length) return rows.sort((a,b)=>a.top-b.top);
  }
  return [];
}

function positionNetMenu(root:HTMLElement, panel:HTMLElement, token:Token, nativeHud?:HTMLElement) {
  const start=canvas!.clientCoordinatesFromCanvas({x:token.x,y:token.y});
  const end=canvas!.clientCoordinatesFromCanvas({x:token.x+token.w,y:token.y+token.h});
  const combatId="pneuma-combattools";
  const combatSettings=game.settings as {get(module:string,key:string):unknown} | undefined;
  const combat=game.modules?.get(combatId) as {active?:boolean;api?:{
    hudRailRows?:(hud:HTMLElement)=>DOMRect[];
    hudScale?:()=>number;
  }} | undefined;
  const scale=combat?.active ? Number(combat.api?.hudScale?.() ?? combatSettings?.get(combatId,"hudScale")) || 1 : 1;
  root.style.scale=String(scale);
  const buttons=root.querySelectorAll<HTMLButtonElement>(":scope > .pnt-net-categories > button");
  for (const button of buttons) {
    button.style.width="";
    button.style.height="";
    button.style.marginBlockStart="";
  }
  let railTop:number|undefined;
  if (nativeHud?.isConnected) {
    for (const element of [nativeHud,...nativeHud.querySelectorAll<HTMLElement>(":scope > .col")]) {
      const box=element.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(element).visibility==="hidden") continue;
      start.x=Math.min(start.x,box.left);
      start.y=Math.min(start.y,box.top);
      end.x=Math.max(end.x,box.right);
      end.y=Math.max(end.y,box.bottom);
    }
    const controls=(combat?.active ? combat.api?.hudRailRows?.(nativeHud) : undefined) ?? nativeHudRows(nativeHud);
    railTop=controls[0]?.top;
    const last=controls.at(-1);
    const penultimate=controls.at(-2);
    buttons.forEach((button,index)=>{
      const box=controls[index] ?? last;
      if (!box) return;
      button.style.width=box.width/scale+"px";
      button.style.height=box.height/scale+"px";
      const previous=controls[index-1];
      if (index && previous && controls[index]) button.style.marginBlockStart=(box.top-previous.bottom)/scale+"px";
      else if (index && last && penultimate) button.style.marginBlockStart=(last.top-penultimate.bottom)/scale+"px";
      end.x=Math.max(end.x,box.right);
      start.x=Math.min(start.x,box.left);
    });
  }
  const margin=8, gap=5, right=window.innerWidth-margin, bottom=window.innerHeight-margin;
  panel.style.maxWidth="";
  panel.style.maxHeight="";
  const areas=[
    {left:Math.max(margin,end.x+gap),top:margin,right,bottom},
    {left:margin,top:margin,right:Math.min(right,start.x-gap),bottom},
    {left:margin,top:Math.max(margin,end.y+gap),right,bottom},
    {left:margin,top:margin,right,bottom:Math.min(bottom,start.y-gap)},
  ].filter(area=>area.left<area.right && area.top<area.bottom);
  const railWidth=root.offsetWidth-panel.offsetWidth;
  const width=root.offsetWidth*scale,height=root.offsetHeight*scale;
  const fit=(area:(typeof areas)[number])=>Math.min(width,area.right-area.left)*Math.min(height,area.bottom-area.top);
  const area=areas.find(area=>area.right-area.left>=width && area.bottom-area.top>=height) ??
    areas.reduce<(typeof areas)[number]|undefined>((best,area)=>!best || fit(area)>fit(best) ? area : best,undefined);
  if (!area) return false;
  root.classList.toggle("pnt-net-menu-flipped",area.right<=start.x-gap);
  panel.style.maxWidth=Math.max(0,(area.right-area.left)/scale-railWidth)+"px";
  const railHeight=(root.querySelector<HTMLElement>(":scope > .pnt-net-categories")?.offsetHeight ?? 0)*scale;
  const alignedTop=railTop!==undefined && railHeight && railTop>=area.top && railTop+railHeight<=area.bottom ? railTop : undefined;
  panel.style.maxHeight=(area.bottom-(alignedTop ?? area.top))/scale+"px";
  root.style.left=Math.max(area.left,Math.min(end.x+gap,area.right-root.offsetWidth*scale))+"px";
  root.style.top=(alignedTop ?? Math.max(area.top,Math.min(railTop ?? start.y,area.bottom-root.offsetHeight*scale)))+"px";
  return true;
}

function renderActions(root:HTMLElement, actions:MenuAction[]) {
  if (!actions.length) return;
  const title="Interface";
  const group=document.createElement("div");
  group.className="pnt-interface-control";
  const control=document.createElement("button");
  control.type="button";
  control.className="control-icon";
  control.title=title;
  control.setAttribute("aria-label",title);
  control.setAttribute("aria-expanded","false");
  control.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="M4 19h13v-8H4zm3-5h7m-7 2h3m7-2h4V5h-6M2 21h17"/>
    <circle cx="12" cy="5" r="2"/>
  </svg>`;
  const panel=actionPanel(title,actions);
  panel.hidden=true;
  group.append(control,panel);
  mountInterface(root,group);
  const show=(open:boolean)=>{
    panel.hidden=!open;
    control.classList.toggle("active",open);
    control.setAttribute("aria-expanded",String(open));
    if (open) {
      panel.classList.remove("pnt-interface-flipped");
      const box=panel.getBoundingClientRect();
      if (box.right>window.innerWidth || box.left<0) panel.classList.toggle("pnt-interface-flipped");
    }
  };
  control.addEventListener("click",event=>{event.stopPropagation();show(panel.hidden);});
  group.addEventListener("keydown",event=>{
    if (event.key==="Escape" && !panel.hidden) { event.stopPropagation(); show(false); control.focus(); }
  });
}

function accessPointAt(scene:Scene,user:User,x:number,y:number) {
  for (const point of scene.tokens) {
    if (!canSeeAccessPoint(point,user)) continue;
    const token=point.object;
    if (!token) continue;
    // NET Tools renders revealed markers independently of native hidden-token visibility.
    const center=token.center;
    const radians=(point.rotation ?? 0)*Math.PI/180;
    const dx=x-center.x, dy=y-center.y;
    const localX=Math.cos(radians)*dx+Math.sin(radians)*dy;
    const localY=-Math.sin(radians)*dx+Math.cos(radians)*dy;
    const width=token.w*Math.abs(point.texture.scaleX ?? 1);
    const height=token.h*Math.abs(point.texture.scaleY ?? 1);
    if (Math.abs(localX)>width/2 || Math.abs(localY)>height/2) continue;
    return token;
  }
}

function moveFloorLabel(floor:NonNullable<ReturnType<typeof tokenRoom>>) {
  return floor.depth==null ? "Move to floor" : "Move to Floor "+floor.depth+(floor.branch?.toUpperCase() ?? "");
}

function demonActions(clicked:TokenDocument,demon:TokenDocument):MenuAction[]{
  const scene=clicked.parent!;
  const self=clicked===demon;
  if(demon.parent!==scene || !mapFor(scene))return [];
  const {enlist,run,turn,remaining,reason}=demonStatus(demon);
  const actions:MenuAction[]=[];
  if(self && enlist)actions.push({gm:true,label:"Add to Initiative",icon:"fa-list-ol",action:()=>demonAction(demon)});
  const origin=tokenRoom(scene,demon);
  if (self && origin) for (const floor of adjacentRooms(scene,origin)) {
    actions.push({gm:true,label:moveFloorLabel(floor),icon:"fa-diagram-project",category:"movement",
      reason,action:()=>demonAction(demon,{id:"move",target:floor.id})});
  }
  const runners=runnersFor(scene);
  const catalog=objectCatalog();
  const definitions=netDefinitions("netActions");
  const prefix=self ? "" : demon.name+" · ";
  for(const target of self ? scene.tokens : [clicked]){
    if(!origin || target===demon || target.hidden || tokenRoom(scene,target)?.id!==origin.id)continue;
    const marker=tokenObject(target);
    const kind=catalog.find(entry=>entry.id===marker?.kind)?.template ?? marker?.kind;
    const runner=runners.find(member=>member.avatarId===target.id);
    const add=(id:"zap"|"control",label:string,program?:Item,blocked?:string)=>{
      const cost=definitions.find(entry=>entry.id===id)?.mechanics?.actionCost ?? 1;
      actions.push({gm:true,label:prefix+label,icon:id==="zap"?"fa-bolt":"fa-microchip",
        reason:reason || blocked || (remaining<cost ? "No NET Actions remaining." : undefined),
        action:()=>demonAction(demon,{id,target:target.id!,...(program ? {targetProgram:program.id!}:{})})});
    };
    if(kind==="controlnode"){
      const node=run.session?.nodeControls.find(n=>n.id===target.id);
      const own=node?.owner===run.id;
      const label=own ? "Activate Device" : node?.owner ? "Take Control" : "Control";
      add("control",label+(self ? " · "+target.name : "")+(node?.owner && !own ? " (DV "+node.total+")" : ""),undefined,
        own && node.lastTurn===nodeTurn(turn) ? "This Control Node already activated this turn." : undefined);
    }else if(runner || ["blackice","demon"].includes(String(target.actor?.type).toLowerCase()) ||
      kind==="blackice" || kind==="demon" || kind?.startsWith("ice-") || kind?.startsWith("demon-")){
      add("zap","Zap"+(self ? " · "+target.name : ""));
      if(self && runner){
        const physical=game.scenes?.find(s=>s.uuid===linksFor(scene)?.meatspaceSceneUuid);
        const actor=physical?.tokens.find(t=>t.uuid===runner.bodyUuid)?.actor ?? target.actor;
        for(const item of installedPrograms(actor))if(activeProgram(item) && nativeProgramClass(item)!=="Black ICE")
          add("zap","Zap "+item.name+(self ? " · "+target.name : ""),item);
      }
    }
  }
  if(self && !actions.length)actions.push({gm:true,label:"Zap / Control",icon:"fa-microchip",
    reason:reason ?? "No eligible targets on this floor.",action:async()=>{}});
  return actions;
}

function actionsFor(token:TokenDocument, user:User, directHit=false): MenuAction[] {
  const scene=token.parent;
  if (!scene) return [];
  if (get(token,"accessPoint")) return canSeeAccessPoint(token,user) ? accessPointInterface(token,user) : [];
  if (!claimsTokenHud(scene)) {
    const controlled=canvas?.tokens?.controlled ?? [];
    if (user.isGM && (!token.object?.controlled || controlled.length===1 && controlled[0]!==token.object)) return [];
    return runnerInterface(token);
  }
  const actions:MenuAction[]=[];
  if (user.isActiveGM && !["runId","generatedDemon","generatedIce","generatedObject","generatedRoot"].some(flag=>get(token,flag))) {
    const floor=tokenRoom(scene,token);
    if (floor?.regionId && !isResidentToken(scene,token) && catalogEntryForToken(token)) {
      actions.push({label:"Add to NET Floor",icon:"fa-plus",gm:true,action:async()=>{
        const {addTokenToNetFloor}=await import("./architecture-scene.js");
        await addTokenToNetFloor(token);
        ui.notifications?.info(token.name+" added to Floor "+floor.depth+(floor.branch?.toUpperCase() ?? ""));
      }});
    }
  }
  const runners=runnersFor(scene);
  const avatar=runners.find(member=>member.avatarId===token.id);
  const selected=runFor(scene);
  const controlled=canvas?.tokens?.controlled;
  const avatarDoc=controlled?.length===1 ? controlled[0]?.document : undefined;
  const selectedAvatar=avatarDoc?.parent===scene && avatarDoc.id===selected?.avatarId;
  if (user.isGM && !selectedAvatar) {
    if (avatarDoc && String(avatarDoc.actor?.type)==="demon") return [...actions,...demonActions(token,avatarDoc)];
    if (String(token.actor?.type)==="demon") return [...actions,...demonActions(token,token)];
  }
  const actingForPlayer=user.isGM && selectedAvatar && (isNetTarget(token) || !!avatar);
  // With a runner selected, a different runner under the pointer is a target.
  const clickedRunner=user.isGM && directHit && !selectedAvatar ? avatar : undefined;
  const run=clickedRunner ?? (selected?.userId===user.id || actingForPlayer ? selected : undefined);
  if (user.isGM && avatar && (!selectedAvatar || avatar.id===run?.id) && (avatar.userId!==user.id || avatar.combatId)) {
    actions.push({gm:true,label:"Grant NET Actions",icon:"fa-plus",action:()=>grantNetActions(scene,avatar.avatarId)});
    if (avatar.userId!==user.id) actions.push({gm:true,label:"End Run",icon:"fa-power-off",action:()=>confirmEndRunner(scene,avatar.id)});
  }
  const self=run && token.id===run.avatarId;
  if (!run || !self && !isNetTarget(token) && !avatar) return actions;

  const physical=game.scenes?.find(candidate=>candidate.uuid===linksFor(scene)?.meatspaceSceneUuid);
  const room=avatarRoom(scene,run);
  const runner=runnerBody(scene,run,physical)?.actor;
  const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  const turn=nodeTurn(turnKey(combat));
  const bolts=run.session?.multishot?.turn===turn ? run.session.multishot.remaining : 0;
  const randomize=runner && netRestricted(runner,"randomizeProgram");
  const scrambled=randomize && run.session?.scrambled?.turn===turn ? run.session.scrambled.programId : undefined;
  const budget=remainingActions(scene,run.id);
  const root=rootObject(token);
  const objectMarker=tokenObject(token);
  const marker=root ?? objectMarker;
  const target=self ? undefined : token.id ?? undefined;
  const tag=marker?.kind ?? "";
  const objectKind=tag ? objectCatalog(false).find(entry=>entry.id===tag)?.template ?? tag : tag;
  const actorType=String(token.actor?.type).toLowerCase();
  const blackIce=actorType==="blackice" || objectKind==="blackice" || tag.startsWith("ice-");
  const defender=blackIce || actorType==="demon" || objectKind==="demon" || tag.startsWith("demon");
  const defs=netDefinitions("netActions");
  let programs:ReturnType<typeof netDefinitions>|undefined;
  const add=(id:string,icon:string,target?:string, program?:Item,label?:string,reason?:string,
    options?:Pick<MenuAction,"iceTarget"|"category"> & {targetProgram?:string; chooseFrom?:Item[];sourceAvatar?:string;portal?:boolean;mary?:boolean})=>{
    const definition=defs.find(entry=>entry.id===id);
    if (!definition?.mechanics) return;
    const cost=id==="virus" ? 1 : id==="activate-program" ?
      (program && (scrambled===program.id || bolts && isBolt(program)) ? 0 : activityActionCost(id,program,programs)) : definition.mechanics.actionCost;
    const {targetProgram,chooseFrom,sourceAvatar,portal,mary,...menuOptions}=options ?? {};
    actions.push({label:label ?? definition.name,icon,action:async()=>{
      const selected=chooseFrom ? await chooseProgramTarget(program!.name,chooseFrom) : targetProgram;
      if (chooseFrom && !selected) return;
      const allowed=portal ? await choosePortalAccess(scene,run.avatarId) : undefined;
      if (portal && !Array.isArray(allowed)) return;
      const disguise=mary ? await chooseDisguise() : undefined;
      if (mary && !disguise) return;
      await runActivity(scene,{id,target,program:program?.id ?? undefined,...(selected ? {targetProgram:selected} : {}),
        ...(sourceAvatar ? {sourceAvatar} : {}),...(Array.isArray(allowed) ? {allowed} : {}),...(disguise ? {disguise} : {})},run.id);
    },
      disabled:cost!==undefined && budget<cost,reason,
      category:!target && (id==="activate-program" || id==="deactivate-program") ? "programs" : "net",...menuOptions});
  };

  const deployedIce=!self && avatar && room ? scene.tokens.filter(ice=>!!ice.id && !ice.hidden &&
    !!(ice.object?.isVisible ?? ice.object?.visible) && String(ice.actor?.type).toLowerCase()==="blackice" &&
    Number(foundry.utils.getProperty(ice.actor!,"system.stats.rez.value"))>0 &&
    tokenRoom(scene,ice)?.id===room.id && deployedBy(ice)?.run.id===avatar.id) : [];
  for (const ice of deployedIce) add("zap","fa-bolt",ice.id!,undefined,undefined,undefined,{iceTarget:ice});

  const targetFloor = target && tokenRoom(scene,token)?.id;
  const onSameFloor=!!room && targetFloor===room.id;
  const targetPrograms=avatar && onSameFloor
    ? installedPrograms(runnerBody(scene,avatar,physical)?.actor ?? token.actor)
      .filter(item=>!!item.id && nativeProgramClass(item)!=="Black ICE" && activeProgram(item,avatar.session?.programs))
    : [];
  if (onSameFloor && target) {
    for (const [id,kind,icon] of [["backdoor","password","fa-lock-open"],["eye-dee","file","fa-file"],
      ["control","controlnode","fa-microchip"],["virus","root","fa-bug"]] as const) {
      if (objectKind===kind && id==="backdoor" && passwordInfo(scene) && !run.opened) {
        actions.push({label:"Backdoor",icon,disabled:budget<=0,action:()=>runCommand(scene,"backdoor",undefined,undefined,undefined,run.id)});
      } else if (objectKind===kind && id==="control") {
        const node=run.session?.nodeControls?.find(row=>row.id===target);
        const own=node?.owner===run.id;
        if (own && controlDeviceUuidSync(scene,node)) continue;
        add(id,icon,target,undefined,own ? "Activate Device" : node?.owner ? "Take Control" : "Control",
          own ? "This Control Node has no available linked token." : undefined);
      } else if (objectKind===kind && !(id==="backdoor" && passwordInfo(scene))) add(id,icon,target);
    }
    if (avatar || defender) add("zap","fa-bolt",target);
    if (blackIce && get(token,"iceEngagement.runId")===run.id && !get(token,"iceEngagement.targetIceId"))
      add("slide","fa-person-running",target,undefined,undefined,
        runner && netRestricted(runner,"restrictSlide") ? "An active NET effect blocks Slide this turn." : undefined);
  }
  if (tag==="password" && !mapFor(scene) && passwordInfo(scene) && !run.opened) {
    actions.push({label:"Backdoor",icon:"fa-lock-open",disabled:budget<=0,action:()=>runCommand(scene,"backdoor",undefined,undefined,undefined,run.id)});
  }
  if (self) {
    if (bolts) actions.push({label:"Finish Multishot",icon:"fa-check",category:"programs",action:()=>runActivity(scene,{id:"finish-multishot"},run.id)});
    if (randomize && !scrambled) actions.push({label:"Activate random program",icon:"fa-shuffle",category:"programs",
      disabled:budget<1,action:()=>runActivity(scene,{id:"scramble"},run.id)});
    add("pathfinder","fa-map");
    add("cloak","fa-user-secret",undefined,undefined,undefined,run.session?.used?.swiftyClean && gear(runner,"swifty") ? "Already used Swifty Clean this run." : undefined);
    if (room) for (const floor of adjacentRooms(scene,room)) {
      actions.push({label:moveFloorLabel(floor),
        icon:"fa-diagram-project",category:"movement",action:()=>runActivity(scene,{id:"move",target:floor.id},run.id)});
    }
  }
  if (self || onSameFloor || deployedIce.length) {
    programs=netDefinitions("programs");
    const borrowed=borrowedPrograms(scene,run,turnKey(combat));
    const captures=activePossessions(scene,run).filter(link=>link.controller===run.id);
    const redirected=captures.flatMap(link=>{
      const owner=runnersFor(scene).find(member=>member.id===link.victim);
      const item=owner && installedPrograms(netRunnerActor(scene,owner)).find(item=>item.id===link.program && activeProgram(item));
      if (owner && item && !link.recipient && (onSameFloor && avatar || self) && nativeProgramClass(item)!=="Attacker") {
        if (nativeProgramClass(item)!=="Black ICE" || !self)
          actions.push({label:"Redirect "+item.name,icon:"fa-repeat",category:"net",
            action:()=>runActivity(scene,{id:"redirect-possession",sourceAvatar:owner.avatarId,program:item.id!,target},run.id)});
      }
      return owner && item && nativeProgramClass(item)==="Attacker" ? [{item,sourceAvatar:owner.avatarId,possessed:true}] : [];
    });
    const available=[...installedPrograms(runner).map(item=>({item,sourceAvatar:undefined,possessed:false})),
      ...borrowed.map(row=>({item:row.item,sourceAvatar:row.owner.avatarId,possessed:false})),...redirected];
    for (const {item,sourceAvatar,possessed} of available) {
      const profile=programProfile(item,programs);
      const native=nativeProgramClass(item);
      const programClass=native ?? profile?.programClass;
      if ((!profile?.mechanics && !native) || !item.id) continue;
      if (bolts && !isBolt(item)) continue;
      const iceRestriction=native==="Black ICE" && runner && netRestricted(runner,"restrictIcePrograms")
        ? "An active NET effect blocks Black ICE program changes this turn." : undefined;
      const locked=!sourceAvatar && (swarmLocked(run,item,combat) || !!programPossessed(scene,run,item));
      if (!possessed && activeProgram(item,sourceAvatar ? undefined : run.session?.programs)) {
        if(native==="Black ICE" && avatar && !self && target && onSameFloor){
          if(canDirectIce(scene,run,item) && !directIceTarget(scene,run,item,target).error)
            actions.push({label:"Direct "+item.name,icon:"fa-bolt",category:"net",action:()=>runActivity(scene,{id:"direct-ice",target,program:item.id!},run.id)});
        }
        if (self) add("deactivate-program","fa-eject",undefined,item,"Derez "+item.name,
          locked ? "An enemy program controls this copy." : iceRestriction,{sourceAvatar});
        continue;
      }
      const limit=profile?.mechanics?.usesPerRun;
      const reason=iceRestriction ?? (limit!==undefined && (run.session?.used[item.id] ?? 0)>=limit
        ? (limit===1 ? "Already rezzed this run." : "This program has reached its use limit for the run.")
        : programActivationBlock(scene,run,(sourceAvatar ? sourceAvatar+"/" : "")+item.id));
      if (randomize && scrambled!==item.id || locked) continue;
      const mary=native==="Black ICE" && (blackIceActorSource(item)==="ice-typhoid-mary" || item.name.trim().toLowerCase()==="typhoid mary");
      if (profile?.id==="portal") {
        if (target && onSameFloor && objectKind==="password")
          add("activate-program","fa-door-open",target,item,"Open Portal",reason,{portal:true,sourceAvatar});
        continue;
      }
      if (profile?.id==="multishot" && self) {
        add("activate-program","fa-code-branch",undefined,item,"Multishot",reason,{sourceAvatar});
        continue;
      }
      if (programClass==="Attacker" && target) {
        const antiProgram=foundry.utils.getProperty(item,"system.class")==="antiprogramattacker";
        const valid=profile?.mechanics?.targets ?? (antiProgram ? ["program","ice"] : ["netrunner"]);
        const label=antiProgram ? item.name : "Attack with "+item.name;
        if (onSameFloor && (defender ? valid.includes("ice") : avatar && valid.includes("netrunner")))
          add("activate-program","fa-bolt",target,item,label,reason,{sourceAvatar});
        if (valid.includes("program") && targetPrograms.length) {
          add("activate-program","fa-bolt",target,item,item.name,reason,{chooseFrom:targetPrograms,sourceAvatar});
          for (const enemy of targetPrograms)
            add("activate-program","fa-bolt",target,item,item.name+" - "+enemy.name,reason,{targetProgram:enemy.id!,sourceAvatar});
        }
        if (valid.includes("ice")) for (const ice of deployedIce)
          add("activate-program","fa-bolt",ice.id!,item,label,reason,{iceTarget:ice,sourceAvatar});
      } else if (self && programClass!=="Attacker") {
        const blackIceProgram=programClass==="Black ICE";
        const label="Rez "+item.name+(blackIceProgram ? " (Lying in Wait)" : "");
        add("activate-program","pnt-rez-glyph",undefined,item,label,
          reason,{sourceAvatar,mary,...(blackIceProgram ? {category:"net"} : {})});
      }
    }
  }
  if (self && !run.resident) {
    actions.push({label:"View Meatspace",icon:"fa-person",category:"movement",disabled:!physical,action:async()=>physical?.view()});
    if (run.userId===user.id) actions.push(
      {label:"Jack Out",icon:"fa-right-from-bracket",category:"movement",reason:jackOutReason(scene,run.id),action:()=>runCommand(scene,"out",undefined,undefined,undefined,run.id)},
      {label:"Unsafe Jack Out",icon:"fa-triangle-exclamation",category:"movement",action:()=>runCommand(scene,"unsafeOut",undefined,undefined,undefined,run.id)},
    );
  }
  return actions;
}

export function claimsTokenHud(scene:Scene|null) {
  return !!scene && !!(linksFor(scene) || get(scene,"sourceArchitecture"));
}

export function configureNetTokenControls() {
  CONFIG.Token.rulerClass = class NetRuler extends CONFIG.Token.rulerClass {
    override refresh(data:foundry.canvas.placeables.tokens.TokenRuler.Data):void {
      const doc=this.token.document;
      if (!data.passedWaypoints.length || String(doc.actor?.type).toLowerCase()!=="blackice" || !claimsTokenHud(doc.parent)) {
        return super.refresh(data);
      }
      // An active path starts at the ICE's current position. Earlier steps are history.
      const activePath=data.pendingWaypoints.length>0 || Object.keys(data.plannedMovement).length>0;
      super.refresh({...data,passedWaypoints:activePath ? data.passedWaypoints.slice(-1) : []});
    }
  };
  type TokenPointer = Parameters<Token["_onClickRight"]>[0];
  CONFIG.Token.objectClass = class NetToken extends CONFIG.Token.objectClass {
    private netHudClick=false;
    private usesNetMenu(event:TokenPointer) {
      return claimsTokenHud(this.document.parent) && canvas?.activeLayer===canvas?.tokens &&
        !canvas?.controls?.ruler?.active && !(event as TokenPointer & {shiftKey?:boolean}).shiftKey;
    }

    override get isVisible() {
      const runner=foundry.utils.getProperty(this.document,stealthPath);
      if (typeof runner==="string" && !game.user?.isGM && runner!==game.user?.id) return false;
      const shared=netTokenVisibility(this.document);
      if (shared===false) {
        this.detectionFilter=null;
        return false;
      }
      if (super.isVisible) return true;
      if (!shared) return false;
      // A spectator may have no native vision source. Render the same artwork
      // as the NET object detection mode over the scene's exploration mask.
      this.detectionFilter=netArtworkFilter();
      return true;
    }

    private canOpenAccessPointHud(event:TokenPointer) {
      const doc=this.document, user=game.user;
      // The native owner handler can select the AP instead of the runner.
      // Bind its HUD directly for GMs too, preserving the Meatspace selection.
      return !!user && this.isVisible && !this.isPreview &&
        canvas?.activeLayer===canvas?.tokens && !canvas?.controls?.ruler?.active &&
        !(event as TokenPointer & {shiftKey?:boolean}).shiftKey &&
        canSeeAccessPoint(doc,user);
    }

    protected override _canHUD(user:User,event?:TokenPointer) {
      return super._canHUD(user,event) || !!event && this.canOpenAccessPointHud(event);
    }

    protected override _onClickRight(event:TokenPointer) {
      if (this.usesNetMenu(event)) {
        this.netHudClick=false;
        return event.stopPropagation();
      }
      this.netHudClick=this.canOpenAccessPointHud(event);
      if (this.netHudClick) return event.stopPropagation();
      return super._onClickRight(event);
    }

    protected override _onUnclickRight(event:TokenPointer) {
      if (this.usesNetMenu(event)) return event.stopPropagation();
      if (!this.netHudClick) return super._onUnclickRight(event);
      this.netHudClick=false;
      event.stopPropagation();
      if (this.canOpenAccessPointHud(event)) openTokenHUD(this);
    }

    protected override _onClickRight2(event:TokenPointer) {
      if (this.usesNetMenu(event) || this.canOpenAccessPointHud(event)) return event.stopPropagation();
      return super._onClickRight2(event);
    }

    override constrainMovementPath(...args: Parameters<Token["constrainMovementPath"]>): ReturnType<Token["constrainMovementPath"]> {
      const native = super.constrainMovementPath(...args);
      const scene = this.document.parent;
      if (!scene?.grid.isSquare || !runnersFor(scene).some(run=>run.avatarId===this.document.id)) return native;
      const origin = tokenRoom(scene,this.document);
      if (!origin) return native;
      const [path, constrained] = native;
      for (let i=1; i<path.length; i++) {
        const previous = path[i-1]!;
        const destination = path[i]!;
        const cells = scene.grid.getDirectPath([previous,destination]).slice(1,-1);
        const entry = cells.map(cell=>({...destination,...scene.grid.getTopLeftPoint(cell),snapped:true,explicit:false,checkpoint:false}))
          .find(point=>{
            const room = tokenRoom(scene,this.document,point);
            return room && room.id!==origin.id;
          });
        if (entry) {
          // Foundry 13.351 exposes this method, but the pinned v13 types omit it.
          const token = this as unknown as {
            createTerrainMovementPath?(waypoints: typeof path, options: {preview:boolean}):
              Parameters<Token["constrainMovementPath"]>[0];
          };
          const waypoints = [...path.slice(0,i),entry];
          const shortened = token.createTerrainMovementPath?.(waypoints,{preview:args[1]?.preview ?? false});
          if (!shortened) return [waypoints,true];
          const [stopped] = super.constrainMovementPath(shortened,args[1]);
          return [stopped,true];
        }
        const floor = tokenRoom(scene,this.document,destination);
        if (floor && floor.id!==origin.id) return [path.slice(0,i+1),constrained || i<path.length-1];
      }
      return native;
    }

  };
}

export function registerNetContext() {
  let menu:HTMLElement|undefined;
  let menuTarget:Token|undefined;
  const closeMenu=()=>{ menu?.remove(); menu=undefined; menuTarget=undefined; };
  const positionMenu=(nativeHud?:HTMLElement)=>{
    const panel=menu?.querySelector<HTMLElement>(":scope > section:not([hidden])");
    const hud=tokenHUD();
    const anchorHud=nativeHud ?? (hud?.object===menuTarget ? hud?.element : undefined);
    if (menu && menuTarget && panel && !positionNetMenu(menu,panel,menuTarget,anchorHud)) closeMenu();
  };
  Hooks.on("renderTokenHUD",(hud:TokenHUD,root:HTMLElement)=>{
    root.querySelectorAll(".pnt-interface-control, .pnt-interface-column").forEach(element=>element.remove());
    const token=hud.object;
    root.classList.toggle("pneuma-ap-hud",!!token && !!get(token.document,"accessPoint"));
    const user=game.user;
    if (!token || !user) return;
    if (claimsTokenHud(token.document.parent)) {
      if (token===menuTarget) requestAnimationFrame(()=>{ if (token===menuTarget) positionMenu(root); });
      return;
    }
    const actions=actionsFor(token.document,user);
    if (!token.isOwner && actions.length && !root.querySelector(".pneuma-combat-column")) {
      root.querySelectorAll<HTMLElement>(":scope > .col > button, :scope > .attribute").forEach(control=>{control.hidden=true;});
    }
    renderActions(root,actions);
  });
  Hooks.on("pneumaCombatToolsRenderCTH",(_hud,root,data)=>{
    if (!data.selfCTH) return;
    const control=root.querySelector<HTMLElement>(".pnt-interface-control");
    if (control) mountInterface(root,control);
  });

  document.addEventListener("contextmenu",event=>{
    const board=document.getElementById("board");
    const user=game.user, scene=canvas?.scene;
    if (!user || !scene || !canvas?.ready || canvas.activeLayer!==canvas.tokens ||
        canvas.controls?.ruler?.active || event.target!==board || event.shiftKey) return;
    const {x,y}=canvas.canvasCoordinatesFromClient({x:event.clientX,y:event.clientY});
    const hits=scene.tokens.filter(doc=>{
      const token=doc.object;
      return !!token && x>=token.x && y>=token.y && x<token.x+token.w && y<token.y+token.h &&
        (token.isVisible ?? token.visible);
    });
    if (claimsTokenHud(scene)) {
      event.preventDefault();
      closeMenu();
      const hud=tokenHUD();
      if (hud?.element?.isConnected) void hud.close().catch(notify);
      const run=runFor(scene);
      const hovered=canvas.tokens.hover?.document;
      const target=(hovered && hits.includes(hovered) ? hovered : hits.at(-1)) ?? scene.tokens.find(doc=>doc.id===run?.avatarId);
      if (!target?.object) return;
      const actions=actionsFor(target,user,hits.includes(target));
      if (!actions.length) return;
      menu=document.createElement("div");
      menu.id="pnt-net-menu-root";
      menu.className="placeable-hud pneuma-combat-menu-host";
      menu.tabIndex=-1;
      menuTarget=target.object;
      const remaining=user.isGM && String(target.actor?.type)==="demon" ? demonStatus(target).remaining : Infinity;
      const heading=target.id===run?.avatarId ? "NET Actions" : target.name;
      buildNetMenu(menu,Number.isFinite(remaining) ? heading+" · "+remaining+" NET Actions left" : heading,actions,closeMenu,()=>positionMenu());
      document.body.append(menu);
      positionMenu();
      return;
    }
    if (hits.length) return;
    // Revealed AP markers can be clicked even when their native tokens are hidden.
    const token=accessPointAt(scene,user,x,y);
    if (!token) return;
    event.preventDefault();
    openTokenHUD(token);
  },true);
  document.addEventListener("pointerdown",event=>{
    if (menu && event.target instanceof Node && !menu.contains(event.target)) closeMenu();
  },true);
  document.addEventListener("keydown",event=>{ if (event.key==="Escape") closeMenu(); });
  Hooks.on("canvasPan",closeMenu);
  Hooks.on("canvasTearDown",closeMenu);
  Hooks.on("updateToken",(token,changes)=>{
    if (canvas?.ready && canvas.scene===token.parent && changesSeatFields(changes,[stealthPath]))
      canvas.perception.update({refreshVision:true});
  });
}
