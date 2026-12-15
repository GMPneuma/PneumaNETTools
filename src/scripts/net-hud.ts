import { identity, showWelcome } from "./welcome.js";
import { musicMuted, selectedPlaylist, toggleMusic } from "./network-music.js";
import { networkFor, networkName } from "./network.js";
import { accessPointData, linksFor, physicalScene, revealedArchitectures } from "./access.js";
import { changesSeatFields } from "./netarch/changed-fields.js";
import { shortcutActions, view, type InterfaceAction } from "./interface.js";
import { linkedPage } from "./journal-pages.js";
import { getNetActionReadout, runFor, runActivity, runnersFor } from "./run.js";

const shortcutId="pneuma-nettools";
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

function destinations() {
  const current=canvas?.scene ?? game.scenes?.viewed;
  if (!current || !game.user?.id) return [];
  const physical=physicalScene(current);
  if (physical) return [physical];
  const discovered=revealedArchitectures(current);
  if (!discovered.size) return [];
  return Array.from(game.scenes ?? []).filter(scene=>{
    const link=linksFor(scene);
    return link?.meatspaceSceneUuid===current.uuid && discovered.has(link.architectureUuid);
  }).sort((a,b)=>a.name.localeCompare(b.name));
}

export function registerNetHud() {
  registerWelcome();
  registerNetActionHud();
  const button=document.createElement("button");
  button.type="button";
  button.className="pnt-net-hud-toggle";
  const icon=button.appendChild(document.createElement("i"));
  icon.setAttribute("aria-hidden","true");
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
    button.setAttribute("aria-expanded","false");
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
    if (!targets.length) {button.remove();return;}
    if (!button.isConnected) document.body.append(button);
    const back=!!linksFor(canvas?.scene ?? game.scenes!.viewed!);
    const caption=back ? "MeatSpace" : "NetSpace";
    button.title=caption;
    button.setAttribute("aria-label",caption);
    icon.className="fa-solid "+(back ? "fa-person" : "fa-network-wired");
    button.disabled=switching;
  }
  async function execute(action:InterfaceAction) {
    if (switching || action.reason) return;
    switching=true;
    close();
    button.disabled=true;
    try { await action.action(); }
    catch (error) {ui.notifications?.error(error instanceof Error ? error.message : String(error));}
    finally {switching=false;refresh();}
  }
  function position() {
    const anchor=button.getBoundingClientRect();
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
  function open(hover:boolean) {
    const current=canvas?.scene ?? game.scenes?.viewed;
    const targets=destinations();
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
    button.setAttribute("aria-expanded","true");
  }
  button.onclick=event=>{event.stopPropagation();open(false);};
  button.onmouseenter=()=>{window.clearTimeout(closeTimer);open(true);};
  menu.onmouseenter=()=>window.clearTimeout(closeTimer);
  button.onmouseleave=menu.onmouseleave=()=>{
    if (list.childElementCount && menu.isConnected) closeTimer=window.setTimeout(close,300);
  };
  document.addEventListener("pointerdown",event=>{
    if (menu.isConnected && !event.composedPath().includes(menu) && !event.composedPath().includes(button)) close();
  },true);
  document.addEventListener("keydown",event=>{if (event.key==="Escape") close();});
  window.addEventListener("resize",close);
  Hooks.once("ready",refresh);
  for (const hook of ["canvasReady","controlToken","createScene","updateScene","deleteScene"] as const) Hooks.on(hook,refresh);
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

function registerNetActionHud() {
  const panel=document.createElement("section");
  panel.id="pnt-net-action-hud";
  panel.setAttribute("aria-label","NET Actions");
  panel.innerHTML='<i class="fas fa-microchip" aria-hidden="true"></i><span>NET Actions</span>';
  let heading=identity();
  panel.prepend(heading);
  let identityKey="";
  const value=panel.appendChild(document.createElement("output"));
  const music=panel.appendChild(document.createElement("button"));
  music.type="button";
  music.className="pnt-music-toggle";
  const speaker=music.appendChild(document.createElement("i"));
  speaker.setAttribute("aria-hidden","true");
  music.onclick=async()=>{
    music.disabled=true;
    try {await toggleMusic();}
    catch (error) {ui.notifications?.warn(String(error));}
    finally {music.disabled=false;schedule();}
  };
  const notice=panel.appendChild(document.createElement("small"));
  notice.textContent="Resolve pending check";
  const details=panel.appendChild(document.createElement("div"));
  details.className="pnt-run-details";
  let detailKey="";
  const anchorIds=["pneuma-eye-hud","pneuma-crewtools-calendar","pneuma-biomon-shortcut","pneuma-eye-attachments","scene-controls","navigation","scene-navigation"];
  let unsubscribeLayout:(()=>void)|undefined;
  let anchors:(HTMLElement|null)[]=[];
  let frame=0;
  const sizeObserver=new ResizeObserver(schedule);
  const anchorObserver=new MutationObserver(schedule);
  const treeObserver=new MutationObserver(bindAnchors);

  function bindAnchors() {
    const next=anchorIds.map(id=>document.getElementById(id));
    if (next.every((element,index)=>element===anchors[index])) return;
    sizeObserver.disconnect();
    anchorObserver.disconnect();
    anchors=next;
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

  function detach() {
    panel.remove();
    sizeObserver.disconnect();
    anchorObserver.disconnect();
    treeObserver.disconnect();
    unsubscribeLayout?.();
    unsubscribeLayout=undefined;
    anchors=[];
  }

  function refresh() {
    const scene=canvas?.ready && canvas.scene;
    const selected=scene && game.user?.isGM && canvas?.tokens?.controlled?.length===1 ? canvas.tokens.controlled[0]?.document : undefined;
    const demon=selected && String(selected.actor?.type)==="demon" ? selected : undefined;
    const run=scene && !demon && runFor(scene);
    const avatar=demon ?? (run && scene.tokens.get(run.avatarId));
    const readout=avatar && getNetActionReadout(avatar);
    const playlist=scene && selectedPlaylist();
    if (!readout && !playlist) return detach();
    panel.toggleAttribute("data-music-only",!readout);
    panel.setAttribute("aria-label",readout ? "NET Actions" : "NET music");
    music.hidden=!playlist;
    if (playlist) {
      const muted=musicMuted();
      music.title=muted ? "Unmute NET music" : "Mute NET music";
      music.setAttribute("aria-label",music.title);
      speaker.className=muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
    }
    const network=scene ? networkFor(scene) : undefined;
    const nextKey=JSON.stringify([network?.logo,network?.publicName]);
    if (identityKey!==nextKey) {
      identityKey=nextKey;
      const next=identity(network);
      heading.replaceWith(next);
      heading=next;
    }
    if (!panel.isConnected) {
      document.body.append(panel);
      unsubscribeLayout=shortcutAPI()?.subscribePopupLayout?.(schedule);
      treeObserver.observe(document.body,{childList:true,subtree:true});
      bindAnchors();
    }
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
    const files=displayed?.session?.files ?? [];
    const discovery=displayed?.session?.discoveryPageUuid;
    const virus=personal?.virus;
    const key=JSON.stringify([displayed?.id,files,discovery,virus,readout.blocked,readout.empty,readout.virusReason]);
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
      const links:{id?:string;title:string;journalPageUuid?:string}[]=[...files];
      if (discovery) links.push({title:"Pathfinder discovery",journalPageUuid:discovery});
      for (const file of links) {
        const token=file.id ? scene.tokens.get(file.id) ?? scene.tiles.get(file.id) : undefined;
        const src=token?.texture.src;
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
    }
    position();
  }

  function position() {
    const [eye,calendar,shortcut,attachments,controls,nav,sceneNav]=anchors.map(visibleBounds);
    const dock=!eye && calendar ? shortcutAPI()?.getPopupPosition?.() : undefined;
    const anchor=eye ?? calendar ?? shortcut;
    const origin=dock?.left ?? anchor?.left ?? (controls?.right ?? 64)+8;
    const zoom=panel.currentCSSZoom || 1;
    const {width,height}=panel.getBoundingClientRect();
    const left=Math.max(8,Math.min(origin,window.innerWidth-width-8));
    let top=dock?.top ?? (anchor ? anchor.bottom+8 : Math.max(16,((nav ?? sceneNav)?.bottom ?? 0)+8));
    // A shortcut or popup origin can sit inside the full Crew HUD.
    for (const bounds of [calendar,attachments]) {
      if (bounds && bounds.right>left && bounds.left<left+width && bounds.top<top+height+8) {
        top=Math.max(top,bounds.bottom+8);
      }
    }
    panel.style.left=left/zoom+"px";
    panel.style.top=top/zoom+"px";
  }

  function schedule() {
    if (!frame) frame=requestAnimationFrame(()=>{frame=0;refresh();});
  }

  Hooks.on("ready",schedule);
  Hooks.on("controlToken",schedule);
  Hooks.on("canvasReady",schedule);
  Hooks.on("canvasTearDown",()=>{
    if (frame) cancelAnimationFrame(frame);
    frame=0;
    detach();
  });
  Hooks.on("updateScene",scene=>{
    if (scene===canvas?.scene || linksFor(scene)?.meatspaceSceneUuid===canvas?.scene?.uuid) schedule();
  });
  Hooks.on("deleteScene",schedule);
  Hooks.on("updateToken",token=>{if (token.parent===canvas?.scene) schedule();});
  for (const hook of ["updateCombat","deleteCombat","updateCombatant","updateActor","updateItem","createItem","deleteItem",
    "createActiveEffect","updateActiveEffect","deleteActiveEffect","updateUser"] as const) Hooks.on(hook,schedule);
  window.addEventListener("resize",schedule);
  Hooks.on("updateWorldTime",schedule);
}
