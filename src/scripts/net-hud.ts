import {activeScenes} from "./run-index.js";
import { showWelcome } from "./welcome.js";
import { musicMuted, selectedPlaylist, toggleMusic } from "./network-music.js";
import { networkFor, networkName } from "./network.js";
import { accessPointData, linksFor, physicalScene, revealedArchitectures } from "./access.js";
import { DEFAULT_OBJECTS } from "./architecture-catalog.js";
import { changesSeatFields,commandOnly } from "./netarch/changed-fields.js";
import { isAP } from "./netarch/model.js";
import { shortcutActions, view, type InterfaceAction } from "./interface.js";
import { linkedPage } from "./journal-pages.js";
import { controlDeviceUuid } from "./net-session.js";
import { getNetActionReadout, getRunActionReadout, runFor, runActivity, runnersFor } from "./run.js";

const shortcutId="pneuma-nettools";
const controlNodeArtwork=DEFAULT_OBJECTS.find(entry=>entry.id==="controlnode")?.art;
const fileArtwork=DEFAULT_OBJECTS.find(entry=>entry.id==="file")?.art;
type Shortcuts = {
  version:number;
  register(id:string,content:HTMLElement,options?:{after:string}):void;
  unregister(id:string):void;
  subscribe?(listener:()=>void):()=>void;
  getPopupPosition?():{left:number;top:number}|undefined;
  subscribePopupLayout?(listener:()=>void):()=>void;
};

function shortcutAPI() {
  const crew=game.modules?.get("pneuma-crewtools") as {active?:boolean;api?:{hudShortcuts?:Shortcuts}} | undefined;
  return crew?.active && crew.api?.hudShortcuts?.version===1 ? crew.api.hudShortcuts : undefined;
}

function hasCrewTools() {
  return !!game.modules?.get("pneuma-crewtools")?.active;
}

function destinations(preferConnected=true) {
  const current=canvas?.scene ?? game.scenes?.viewed;
  if (!current || !game.user?.id) return [];
  const physical=physicalScene(current);
  if (physical) return [physical];
  const connected=meatspaceRunner(current);
  if (preferConnected && connected) return [connected.scene];
  const discovered=revealedArchitectures(current);
  if (!discovered.size && !connected) return [];
  return Array.from(game.scenes ?? []).filter(scene=>{
    if (scene===connected?.scene) return true;
    const link=linksFor(scene);
    return link?.meatspaceSceneUuid===current.uuid && discovered.has(link.architectureUuid);
  }).sort((a,b)=>a.name.localeCompare(b.name));
}

export function registerNetHud() {
  registerWelcome();
  const button=document.createElement("button");
  button.type="button";
  button.className="pnt-net-hud-toggle";
  button.title="NetSpace";
  button.setAttribute("aria-label","NetSpace");
  button.setAttribute("aria-controls","pnt-net-action-hud");
  button.setAttribute("aria-expanded","false");
  const icon=button.appendChild(document.createElement("i"));
  icon.className="fa-solid fa-network-wired";
  icon.setAttribute("aria-hidden","true");
  const switcher=document.createElement("button");
  switcher.type="button";
  switcher.className="pnt-space-switcher";
  switcher.setAttribute("aria-controls","pnt-scene-switch");
  switcher.setAttribute("aria-expanded","false");
  const switchIcon=switcher.appendChild(document.createElement("i"));
  switchIcon.setAttribute("aria-hidden","true");
  const menu=document.createElement("div");
  menu.id="pnt-scene-switch";
  const list=document.createElement("div");
  const options=document.createElement("div");
  menu.append(list,options);
  let registered:Shortcuts|undefined;
  let unsubscribe:(()=>void)|undefined;
  let switching=false;
  let closeTimer=0;
  function close() {
    window.clearTimeout(closeTimer);
    menu.remove();
    switcher.setAttribute("aria-expanded","false");
  }
  function refresh() {
    close();
    const targets=destinations();
    const api=targets.length ? shortcutAPI() : undefined;
    if (registered!==api) {
      unsubscribe?.();
      registered?.unregister(shortcutId);
      registered=api;
      api?.register(shortcutId,button,{after:"pneuma-combattools"});
      unsubscribe=api?.subscribe?.(refresh);
    }
    if (!targets.length) button.remove();
    else if (!button.isConnected) document.body.append(button);
    const current=canvas?.scene ?? game.scenes?.viewed;
    const back=!!current && !!linksFor(current);
    switcher.title=back ? "MeatSpace" : "NetSpace";
    switcher.setAttribute("aria-label",switcher.title);
    switchIcon.className="fa-solid "+(back ? "fa-person" : "fa-network-wired");
    switcher.disabled=switching || !targets.length;
    schedulePanel();
  }
  async function execute(action:InterfaceAction) {
    if (switching || action.reason) return;
    switching=true;
    close();
    switcher.disabled=true;
    try { await action.action(); }
    catch (error) {ui.notifications?.error(error instanceof Error ? error.message : String(error));}
    finally {switching=false;refresh();}
  }
  function position() {
    const anchor=switcher.getBoundingClientRect();
    const zoom=menu.currentCSSZoom || 1;
    const bounds=menu.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(anchor.left,innerWidth-bounds.width-4))/zoom+"px";
    menu.style.top=Math.max(4,anchor.bottom+bounds.height+4>innerHeight ? anchor.top-bounds.height : anchor.bottom)/zoom+"px";
  }
  function row(parent:HTMLElement,label:string,icon:string) {
    const el=parent.appendChild(document.createElement("button"));
    el.type="button";
    el.appendChild(document.createElement("i")).className="fa-solid "+icon;
    el.append(label);
    return el;
  }
  function showActions(actions:InterfaceAction[]) {
    options.replaceChildren();
    const active=list.querySelector<HTMLElement>(".active");
    options.style.marginTop=active ? Math.max(0,active.offsetTop-list.scrollTop-6)+"px" : "";
    if (!actions.length) options.textContent="Jack in at an Access Point.";
    for (const action of actions) {
      const item=row(options,action.label,action.icon);
      item.disabled=!!action.reason;
      if (action.reason) item.title=action.reason;
      item.onclick=()=>void execute(action);
    }
    for (const reason of new Set(actions.map(action=>action.reason))) {
      if (!reason) continue;
      const note=document.createElement("small");
      note.className="pnt-entry-reason";
      note.textContent=reason;
      options.append(note);
    }
    position();
  }
  function open(hover=false) {
    const current=canvas?.scene ?? game.scenes?.viewed;
    const targets=destinations(!hover);
    const user=game.user;
    const first=targets[0];
    if (!user || switching || !current || !first || (hover && targets.length<2)) return;
    if (linksFor(current)) {
      const runner=runFor(current);
      const body=runner?.userId===user.id ? first.tokens.find(token=>token.uuid===runner.bodyUuid) : undefined;
      return void execute({label:"MeatSpace",icon:"fa-person",action:()=>view(first,body?.id ?? undefined)});
    }
    list.replaceChildren();
    options.replaceChildren();
    if (targets.length===1) {
      const actions=shortcutActions(first,current,user);
      const only=actions[0];
      if (only?.direct) return void execute(only);
      document.body.append(menu);
      showActions(actions);
    } else {
      for (const net of targets) {
        const choice=row(list,networkName(net),"fa-network-wired");
        const select=()=>{
          for (const child of list.children) child.classList.toggle("active",child===choice);
          showActions(shortcutActions(net,current,user));
        };
        choice.onmouseenter=choice.onfocus=choice.onclick=select;
      }
      document.body.append(menu);
      position();
    }
    switcher.setAttribute("aria-expanded","true");
  }
  switcher.onclick=event=>{event.stopPropagation();open();};
  switcher.onmouseenter=()=>{window.clearTimeout(closeTimer);open(true);};
  menu.onmouseenter=()=>window.clearTimeout(closeTimer);
  switcher.onmouseleave=menu.onmouseleave=()=>{
    if (list.childElementCount && menu.isConnected) closeTimer=window.setTimeout(close,300);
  };
  document.addEventListener("pointerdown",event=>{
    if (menu.isConnected && !event.composedPath().includes(menu) && !event.composedPath().includes(switcher)) close();
  },true);
  document.addEventListener("keydown",event=>{if (event.key==="Escape") close();});
  window.addEventListener("resize",close);
  const schedulePanel=registerNetActionHud(button,switcher,close);
  Hooks.once("ready",refresh);
  for (const hook of ["canvasReady","controlToken","createScene","deleteScene"] as const) Hooks.on(hook,refresh);
  Hooks.on("updateScene",(scene,changes)=>{
    if (scene===canvas?.scene || linksFor(scene)?.meatspaceSceneUuid===canvas?.scene?.uuid ||
      !changes || changesSeatFields(changes,["flags.pneuma-nettools.links"])) refresh();
  });
  for (const hook of ["createToken","deleteToken"] as const) Hooks.on(hook,(token:TokenDocument)=>{
    if (token.parent===canvas?.scene && accessPointData(token)?.accessPoint) refresh();
  });
  Hooks.on("updateToken",(token:TokenDocument,changes:object)=>{
    if (token.parent===canvas?.scene && changesSeatFields(changes,["flags.pneuma-nettools.discovery",
      "flags.pneuma-nettools.accessPoint","flags.pneuma-nettools.netarch"])) refresh();
  });
}

function registerWelcome() {
  const known=new WeakMap<Scene,Set<string>>();
  let current:{scene:Scene;id:string;popup:HTMLDialogElement}|undefined;
  function sync(scene:Scene,initial=false) {
    if (!scene || !linksFor(scene)) return;
    const previous=known.get(scene);
    const ids=new Set(runnersFor(scene).filter(run=>!run.resident && run.userId===game.user?.id).map(run=>run.id));
    known.set(scene,ids);
    if (current?.scene===scene && !ids.has(current.id)) current.popup.close();
    if (initial) return;
    const id=Array.from(ids).find(key=>!previous?.has(key));
    if (!id) return;
    const network=networkFor(scene);
    if (!network?.welcome.trim()) return;
    current?.popup.close();
    const popup=showWelcome(network);
    current={scene,id,popup};
    popup.addEventListener("close",()=>{if (current?.popup===popup) current=undefined;},{once:true});
  }
  Hooks.once("ready",()=>{for (const scene of game.scenes ?? []) sync(scene,true);});
  Hooks.on("updateScene",scene=>sync(scene));
  Hooks.on("deleteScene",scene=>{if (current?.scene===scene) current.popup.close();});
}

function meatspaceRunner(scene:Scene,selected?:TokenDocument) {
  const user=game.user;
  if (!user) return;
  const connected=Array.from(activeScenes()).filter(net=>linksFor(net))
    .flatMap(net=>runnersFor(net).filter(run=>!run.resident && (user.isGM || run.userId===user.id))
      .map(run=>({scene:net,run})));
  const local=connected.filter(entry=>linksFor(entry.scene)?.meatspaceSceneUuid===scene.uuid);
  return (selected && local.find(({run})=>run.bodyUuid===selected.uuid)) ??
    local.find(({run})=>run.userId===user.id) ??
    connected.find(({run})=>run.userId===user.id) ??
    (user.isGM ? local.find(({scene,run})=>runFor(scene)?.id===run.id) ?? local[0] : undefined);
}

export async function locateDevice(scene:Scene,runId:string,id:string) {
  const linked=async()=>{
    const run=runFor(scene,runId);
    if (!run || (!game.user?.isGM && run.userId!==game.user?.id)) throw Error("You no longer control this node.");
    const claim=run.session?.nodeControls?.find(node=>node.id===id && node.owner===run.id);
    if (!claim) throw Error("You no longer control this node.");
    const uuid=await controlDeviceUuid(scene,claim);
    const device=uuid && physicalScene(scene)?.tokens.find(token=>token.uuid===uuid);
    if (!device || isAP(device) || !device.parent || (device.hidden && !game.user?.isGM))
      throw Error("The linked token is unavailable.");
    return device;
  };
  const device=await linked();
  const target=device.parent!;
  await view(target);
  const deadline=Date.now()+10000;
  let retried=false;
  while (!canvas?.ready || canvas.scene?.id!==target.id || !device.object) {
    if (Date.now()>=deadline) {
      if (canvas?.scene?.id!==target.id) throw Error("Could not switch to the linked token's scene.");
      throw Error("The linked token hasn't finished loading. Try again.");
    }
    await new Promise(resolve=>setTimeout(resolve,50));
    if (canvas?.ready && canvas.scene?.id!==target.id) {
      if (retried) throw Error("Could not switch to the linked token's scene.");
      retried=true;
      await view(target);
    }
  }
  // The node can change hands while the physical scene loads.
  const current=await linked();
  if (current.uuid!==device.uuid) throw Error("The linked token changed. Try again.");
  if (!canvas?.ready || canvas.scene?.id!==target.id) throw Error("The active scene changed. Try again.");
  const token=current.object;
  if (!token) throw Error("The linked token is unavailable.");
  // Select the camera directly so Foundry uses its vision source.
  if (!token.isOwner) throw Error("Ask the GM to check ownership of the linked token.");
  if (!token.layer?.active) token.layer?.activate();
  if (!token.controlled) {
    if (token.control({releaseOthers:true})===false) throw Error("Could not select the linked token. Finish measuring or dragging and try again.");
  }
  await canvas.animatePan({...token.center,scale:Math.max(1,canvas.stage?.scale.x ?? 1),duration:250});
}

function registerNetActionHud(toggle:HTMLButtonElement,switcher:HTMLButtonElement,closeSceneMenu:()=>void) {
  const panel=document.createElement("section");
  panel.id="pnt-net-action-hud";
  panel.setAttribute("aria-label","Netrunner");
  const heading=panel.appendChild(document.createElement("div"));
  heading.className="pnt-network-heading";
  let identityKey="";
  const controls=panel.appendChild(document.createElement("div"));
  controls.className="pnt-net-panel-controls";
  const music=controls.appendChild(document.createElement("button"));
  music.type="button";
  music.className="pnt-music-toggle";
  const speaker=music.appendChild(document.createElement("i"));
  speaker.setAttribute("aria-hidden","true");
  let changingMusic=false;
  music.onclick=async()=>{
    changingMusic=true;
    music.disabled=true;
    try {await toggleMusic();}
    catch (error) {ui.notifications?.warn(String(error));}
    finally {changingMusic=false;schedule();}
  };
  const logo=controls.appendChild(document.createElement("span"));
  logo.className="pnt-net-panel-logo";
  logo.setAttribute("aria-hidden","true");
  controls.append(switcher);
  const actions=panel.appendChild(document.createElement("div"));
  actions.className="pnt-net-action-line";
  actions.innerHTML='<i class="fas fa-microchip" aria-hidden="true"></i><span>NET Actions</span>';
  const value=actions.appendChild(document.createElement("output"));
  const notice=actions.appendChild(document.createElement("small"));
  notice.textContent="Resolve pending check";
  const details=panel.appendChild(document.createElement("div"));
  details.className="pnt-run-details";
  let detailKey="";
  const anchorIds=["pneuma-crewtools-calendar","scene-controls","controls","scene-navigation","navigation","scene-navigation-active","sidebar",
    "pneuma-eye-hud","pneuma-eye-attachments"];
  let unsubscribeLayout:(()=>void)|undefined;
  let anchors:(HTMLElement|null)[]=[];
  let frame=0;
  let sourceScene:Scene|undefined;
  let expanded:boolean|undefined;
  let docked=false;
  let shiftedNavigation:HTMLElement|undefined;
  let navigationOffset=0;
  const sizeObserver=new ResizeObserver(schedule);
  const anchorObserver=new MutationObserver(schedule);
  const treeObserver=new MutationObserver(bindAnchors);

  function bindAnchors() {
    const next=anchorIds.map(id=>document.getElementById(id));
    if (next.every((element,index)=>element===anchors[index])) return;
    sizeObserver.disconnect();
    anchorObserver.disconnect();
    anchors=next;
    sizeObserver.observe(panel);
    for (const host of [document.documentElement,document.body]) {
      anchorObserver.observe(host,{attributeFilter:["style","class"]});
    }
    for (const anchor of anchors) {
      if (!anchor) continue;
      sizeObserver.observe(anchor);
      anchorObserver.observe(anchor,{attributes:true,attributeFilter:["hidden","style","class"]});
    }
    schedule();
  }

  function visibleBounds(element:HTMLElement|null|undefined) {
    if (!element?.checkVisibility({visibilityProperty:true,opacityProperty:true})) return;
    const bounds=element.getBoundingClientRect();
    if (bounds.width && bounds.height) return bounds;
  }

  function standalonePosition() {
    const [,sceneControls,legacyControls,navigation,legacyNavigation,activeNavigation,,biomonitor,attachments]=anchors.map(visibleBounds);
    const controls=sceneControls ?? legacyControls;
    const crew=hasCrewTools();
    const nav=crew ? [activeNavigation,navigation,legacyNavigation].find(bounds=>bounds && bounds.bottom<window.innerHeight/2) : undefined;
    const above=crew ? nav?.bottom ?? 0 : Math.max(biomonitor?.bottom ?? 0,attachments?.bottom ?? 0);
    return {left:(controls?.right ?? 4)+8,top:Math.max(16,controls?.top ?? 0,above+8)};
  }

  function positionNavigation(hud?:DOMRect) {
    const [, , , nativeNavigation, legacyNavigation, , sidebar]=anchors;
    const navigation=hud && !hasCrewTools() ? nativeNavigation ?? legacyNavigation ?? undefined : undefined;
    if (navigation!==shiftedNavigation) {
      shiftedNavigation?.classList.remove("pnt-scene-navigation-shifted");
      shiftedNavigation?.style.removeProperty("--pnt-navigation-offset");
      shiftedNavigation?.style.removeProperty("--pnt-navigation-width");
      shiftedNavigation=navigation;
      navigationOffset=0;
    }
    if (!navigation || !hud) return;
    const zoom=navigation.currentCSSZoom || 1;
    const biomonitorOffset=parseFloat(navigation.style.getPropertyValue("--pneuma-biomonitor-navigation-offset")) || 0;
    const nativeLeft=navigation.getBoundingClientRect().left-Math.max(navigationOffset,biomonitorOffset)*zoom;
    const left=Math.max(nativeLeft,hud.right+8);
    const right=visibleBounds(sidebar)?.left ?? window.innerWidth;
    navigationOffset=Math.ceil((left-nativeLeft)/zoom);
    const offsets={
      "--pnt-navigation-offset":navigationOffset,
      "--pnt-navigation-width":Math.max(0,Math.floor((right-nativeLeft-8)/zoom)-navigationOffset),
    };
    for (const [property,offset] of Object.entries(offsets)) {
      const value=offset+"px";
      if (navigation.style.getPropertyValue(property)!==value) navigation.style.setProperty(property,value);
    }
    if (!navigation.classList.contains("pnt-scene-navigation-shifted")) navigation.classList.add("pnt-scene-navigation-shifted");
  }

  function detach() {
    panel.remove();
    docked=false;
    toggle.setAttribute("aria-expanded","false");
    closeSceneMenu();
    positionNavigation(toggle.parentElement===document.body ? visibleBounds(toggle) : undefined);
    if (toggle.parentElement!==document.body) {
      sizeObserver.disconnect();
      anchorObserver.disconnect();
      treeObserver.disconnect();
      anchors=[];
    }
    unsubscribeLayout?.();
    unsubscribeLayout=undefined;
  }

  function refresh() {
    if (toggle.parentElement===document.body) {
      treeObserver.observe(document.body,{childList:true,subtree:true});
      bindAnchors();
      const {left,top}=standalonePosition();
      const zoom=toggle.currentCSSZoom || 1;
      const width=toggle.getBoundingClientRect().width;
      toggle.style.setProperty("--pnt-standalone-left",Math.max(8,Math.min(left,window.innerWidth-width-8))/zoom+"px");
      toggle.style.setProperty("--pnt-standalone-top",top/zoom+"px");
    }
    if (expanded===false) return detach();
    const current=canvas?.ready ? canvas.scene : undefined;
    const selected=current && game.user?.isGM && canvas?.tokens?.controlled?.length===1 ? canvas.tokens.controlled[0]?.document : undefined;
    const inNet=current && !!linksFor(current);
    const tracked=current && !inNet ? meatspaceRunner(current,selected) : undefined;
    const scene=tracked?.scene ?? (inNet ? current : undefined);
    sourceScene=scene;
    const demon=inNet && selected && String(selected.actor?.type)==="demon" ? selected : undefined;
    const run=tracked?.run ?? (scene && !demon ? runFor(scene) : undefined);
    const readout=demon ? getNetActionReadout(demon) : scene && run ? getRunActionReadout(scene,run) : undefined;
    const playlist=current && selectedPlaylist();
    if (!current || (!readout && !playlist && !toggle.isConnected) || !(expanded ?? !!(readout || playlist))) return detach();
    const muted=musicMuted();
    music.disabled=!playlist || changingMusic;
    music.title=!playlist ? "No NET music available" : muted ? "Unmute NET music" : "Mute NET music";
    music.setAttribute("aria-label",music.title);
    speaker.className=muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
    const targets=!scene && current ? destinations() : [];
    const networkScene=scene ?? (targets.length===1 ? targets[0] : undefined);
    const network=networkScene ? networkFor(networkScene) : undefined;
    const name=network?.publicName || networkScene?.name || "NetSpace";
    const nextKey=JSON.stringify([network?.logo,name]);
    if (identityKey!==nextKey) {
      identityKey=nextKey;
      heading.textContent=name;
      if (network?.logo) {
        const image=document.createElement("img");
        image.src=network.logo;
        image.alt="";
        logo.replaceChildren(image);
      } else {
        const emblem=document.createElement("i");
        emblem.className="fa-solid fa-network-wired";
        logo.replaceChildren(emblem);
      }
    }
    if (!panel.isConnected) {
      document.body.append(panel);
      unsubscribeLayout=shortcutAPI()?.subscribePopupLayout?.(schedule);
      treeObserver.observe(document.body,{childList:true,subtree:true});
      bindAnchors();
    }
    toggle.setAttribute("aria-expanded","true");
    actions.hidden=details.hidden=!readout;
    if (!readout) {
      panel.removeAttribute("title");
      position();
      return;
    }
    if (value.value!==readout.value) value.value=readout.value;
    value.setAttribute("aria-label",readout.description);
    panel.title=readout.description;
    panel.toggleAttribute("data-empty",readout.empty);
    notice.hidden=!readout.blocked;
    const personal=run && run.userId===game.user?.id ? run : undefined;
    const displayed=run && game.user?.isGM ? run : personal;
    const files=displayed?.session?.files?.map(file=>{
      const object=scene?.tokens.get(file.id) ?? scene?.tiles.get(file.id);
      return {...file,artwork:object?.texture?.src || fileArtwork};
    }) ?? [];
    const discovery=displayed?.session?.discoveryPageUuid;
    const nodes=displayed?.session?.nodeControls?.filter(node=>node.owner===displayed.id).map(node=>{
      const token=scene?.tokens.get(node.id);
      const object=token ?? scene?.tiles.get(node.id);
      return {id:node.id,deviceUuid:node.deviceUuid,name:node.name ?? token?.name ?? "Control Node",
        artwork:object?.texture?.src || controlNodeArtwork};
    }) ?? [];
    const virus=personal?.virus;
    const key=JSON.stringify([scene?.id,displayed?.id,files,discovery,nodes,virus,readout.blocked,readout.empty,readout.virusReason]);
    if (detailKey!==key && scene) {
      detailKey=key;
      details.replaceChildren();
      if (virus) {
        const progress=details.appendChild(document.createElement("button"));
        progress.type="button";
        progress.textContent=virus.name+" · "+virus.completed+"/"+virus.required+
          (virus.dv ? " · Interface DV "+virus.dv : " turns");
        progress.disabled=!virus.dv || readout.blocked || readout.empty || !!readout.virusReason;
        progress.title=readout.virusReason ?? (virus.dv ? "Roll Interface" : "Installing at Root");
        progress.onclick=()=>void runActivity(scene,{id:"virus",target:virus.root},personal.id)
          .catch(error=>ui.notifications?.warn(error.message));
      }
      const links:{id?:string;title:string;journalPageUuid?:string;artwork?:string}[]=[...files];
      if (discovery) links.push({title:"Pathfinder discovery",journalPageUuid:discovery});
      for (const file of links) {
        const src=file.artwork;
        const link=details.appendChild(document.createElement("button"));
        link.type="button";
        link.title=file.title;
        if (!file.id) {
          const icon=link.appendChild(document.createElement("i"));
          icon.className="fa-solid fa-compass";
          icon.setAttribute("aria-hidden","true");
        }
        if (src) {
          const tile=link.appendChild(document.createElement("img"));
          tile.src=src;
          tile.alt="";
          if (!file.journalPageUuid) link.onclick=()=>void new foundry.applications.apps.ImagePopout({src,window:{title:file.title}}).render(true);
        }
        if (file.journalPageUuid) {
          const uuid=file.journalPageUuid;
          link.title="Open Journal Page — "+file.title;
          link.onclick=async()=>{
            try {
              const page=linkedPage(uuid);
              if (!page?.id || !game.user || !page.testUserPermission(game.user,"OBSERVER"))
                return void ui.notifications?.warn("The linked Journal Page is unavailable. Ask the GM to check its link and permissions.");
              const sheet=page.parent?.sheet;
              if (!sheet) throw Error("No journal sheet is available.");
              const options={force:true,pageId:page.id};
              if (sheet instanceof foundry.applications.api.ApplicationV2) await sheet.render(options);
              else await sheet.render(true,options);
            } catch (error) {
              console.error("NETTools failed to open the linked Journal Page",error);
              ui.notifications?.warn("Could not open the linked Journal Page.");
            }
          };
        }
        link.append(document.createTextNode(file.title));
      }
      if (displayed) for (const {id,name,deviceUuid,artwork} of nodes) {
        const link=details.appendChild(document.createElement("button"));
        link.type="button";
        link.disabled=deviceUuid==="";
        link.title=link.disabled ? "No linked token" : "Locate linked token for "+name;
        if (artwork) {
          const icon=link.appendChild(document.createElement("img"));
          icon.src=artwork;
          icon.alt="";
        }
        link.append(name);
        link.onclick=async()=>{
          try {
            await locateDevice(scene,displayed.id,id);
          } catch (error) {ui.notifications?.warn(error instanceof Error ? error.message : String(error));}
        };
      }
    }
    position();
  }

  function position() {
    const [calendar,sceneControls,legacyControls]=anchors.map(visibleBounds);
    const controlEdge=(sceneControls ?? legacyControls)?.right;
    const standaloneButton=toggle.parentElement===document.body;
    const shared=calendar && !standaloneButton ? shortcutAPI()?.getPopupPosition?.() ?? {
      left:Math.max(calendar.left,(controlEdge ?? 0)+8),
      top:calendar.bottom+8,
    } : undefined;
    const zoom=panel.currentCSSZoom || 1;
    const standalone=standalonePosition();
    const button=standaloneButton ? visibleBounds(toggle) : undefined;
    const left=shared?.left ?? Math.max(8,Math.min(button?.left ?? standalone.left,
      window.innerWidth-panel.getBoundingClientRect().width-8));
    const top=shared?.top ?? (button ? button.bottom+8 : standalone.top);
    panel.style.left=left/zoom+"px";
    panel.style.top=top/zoom+"px";
    positionNavigation(standaloneButton ? panel.getBoundingClientRect() : undefined);
    const opened=!!shared && !docked;
    docked=!!shared;
    if (opened) document.dispatchEvent(new Event("pneumaCrewNetrunnerOpened"));
  }

  function schedule() {
    if (!frame) frame=requestAnimationFrame(()=>{frame=0;refresh();});
  }

  toggle.onclick=event=>{
    event.stopPropagation();
    expanded=!panel.isConnected;
    refresh();
  };
  const closeDockedPanel=()=>{
    if (!docked) return;
    expanded=false;
    detach();
  };
  for (const event of ["pneumaCrewMapOpened","pneumaCrewBiomonitorOpened","pneumaCrewWeatherOpened"])
    document.addEventListener(event,closeDockedPanel);
  Hooks.on("ready",schedule);
  Hooks.on("controlToken",schedule);
  Hooks.on("canvasReady",schedule);
  Hooks.on("canvasTearDown",()=>{
    if (frame) cancelAnimationFrame(frame);
    frame=0;
    detach();
    positionNavigation();
  });
  Hooks.on("updateScene",scene=>{
    if (scene===canvas?.scene || scene===sourceScene || linksFor(scene)?.meatspaceSceneUuid===canvas?.scene?.uuid) schedule();
  });
  Hooks.on("deleteScene",schedule);
  Hooks.on("updateToken",(token,changes)=>{
    if(token.parent!==canvas?.scene && token.parent!==sourceScene)return;
    // The panel displays names, program state and artwork, never token coordinates.
    if(changes && Object.keys(changes).every(key=>["x","y","rotation","_id"].includes(key)))return;
    schedule();
  });
  Hooks.on("updateTile",tile=>{if (tile.parent===sourceScene) schedule();});
  for (const hook of ["updateCombat","deleteCombat","updateCombatant","updateActor","updateItem","createItem","deleteItem",
    "createActiveEffect","updateActiveEffect","deleteActiveEffect"] as const) Hooks.on(hook,schedule);
  Hooks.on("updateUser",(_user,changes)=>{if(!commandOnly(changes)) schedule();});
  window.addEventListener("resize",schedule);
  Hooks.on("updateWorldTime",schedule);
  return schedule;
}
