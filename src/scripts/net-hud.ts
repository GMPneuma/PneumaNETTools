import { physicalScene } from "./access.js";
import { linkedPage } from "./journal-pages.js";
import { getNetActionReadout, runFor, runActivity } from "./run.js";

const shortcutId="pneuma-nettools";
type Shortcuts = {
  version:number;
  register(id:string,content:HTMLElement,options?:{after:string}):void;
  unregister(id:string):void;
  getPopupPosition?():{left:number;top:number}|undefined;
  subscribePopupLayout?(listener:()=>void):()=>void;
};

function shortcutAPI() {
  const crew=game.modules?.get("pneuma-crewtools") as {active?:boolean;api?:{hudShortcuts?:Shortcuts}} | undefined;
  return crew?.active && crew.api?.hudShortcuts?.version===1 ? crew.api.hudShortcuts : undefined;
}

function destination() {
  const user=game.user;
  if (!user?.id) return;
  const net=game.scenes?.find(scene=>runFor(scene)?.userId===user.id);
  const run=net && runFor(net);
  const physical=net && physicalScene(net);
  if (!net || !physical || !run) return;
  const viewingNet=(canvas?.scene ?? game.scenes?.viewed)?.id===net.id;
  const scene=viewingNet ? physical : net;
  const token=viewingNet ? physical.tokens.find(token=>token.uuid===run.bodyUuid) : net.tokens.get(run.avatarId);
  return {scene,token,viewingNet};
}

export function registerNetHud() {
  registerNetActionHud();
  const button=document.createElement("button");
  button.type="button";
  button.className="pnt-net-hud-toggle";
  const icon=document.createElement("i");
  icon.setAttribute("aria-hidden","true");
  button.append(icon);
  let registered:Shortcuts|undefined;
  let switching=false;
  function refresh() {
    const target=destination();
    const api=target ? shortcutAPI() : undefined;
    if (registered!==api) {
      registered?.unregister(shortcutId);
      registered=api;
      if (api) {
        api.register(shortcutId,button,{after:"pneuma-combattools"});
      }
    }
    if (!target) return;
    const caption=target.viewingNet ? "Switch to Meatspace" : "Switch to NetSpace";
    if (button.title!==caption) {
      button.title=caption;
      button.setAttribute("aria-label",caption);
      icon.className="fa-solid "+(target.viewingNet ? "fa-person" : "fa-network-wired");
    }
    button.disabled=switching;
  }

  button.onclick=async event=>{
    event.stopPropagation();
    if (switching) return;
    const target=destination();
    if (!target) return;
    switching=true;
    refresh();
    try {
      if (typeof await target.scene.view()==="number") throw Error("That scene could not be viewed.");
      const token=target.token?.object;
      if (token?.isOwner && token.isVisible) token.control({releaseOthers:true});
    } catch (error) {
      ui.notifications?.error(error instanceof Error ? error.message : String(error));
    } finally {
      switching=false;
      refresh();
    }
  };
  Hooks.once("ready",refresh);
  Hooks.on("canvasReady",refresh);
  Hooks.on("updateScene",refresh);
  Hooks.on("deleteScene",refresh);
}

function registerNetActionHud() {
  const panel=document.createElement("section");
  panel.id="pnt-net-action-hud";
  panel.setAttribute("aria-label","NET Actions");
  panel.innerHTML='<i class="fas fa-microchip" aria-hidden="true"></i><span>NET Actions</span>';
  const value=panel.appendChild(document.createElement("output"));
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
    if (!readout) return detach();
    if (!panel.isConnected) {
      document.body.append(panel);
      unsubscribeLayout=shortcutAPI()?.subscribePopupLayout?.(schedule);
      treeObserver.observe(document.body,{childList:true,subtree:true});
      bindAnchors();
    }
    if (value.value!==readout.value) value.value=readout.value;
    value.setAttribute("aria-label",readout.description);
    panel.title=readout.description;
    panel.toggleAttribute("data-empty",readout.empty);
    notice.hidden=!readout.blocked;
    const personal=run && run.userId===game.user?.id ? run : undefined;
    const files=personal?.session?.files ?? [];
    const discovery=personal?.session?.discoveryPageUuid;
    const virus=personal?.virus;
    const key=JSON.stringify([personal?.id,files,discovery,virus,readout.blocked,readout.empty,readout.virusReason]);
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
        progress.onclick=()=>void runActivity(scene,{id:"virus",target:virus.root})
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
  Hooks.on("updateScene",scene=>{if (scene===canvas?.scene) schedule();});
  Hooks.on("updateToken",token=>{if (token.parent===canvas?.scene) schedule();});
  for (const hook of ["updateCombat","deleteCombat","updateCombatant","updateActor","updateItem","createItem","deleteItem",
    "createActiveEffect","updateActiveEffect","deleteActiveEffect","updateUser"] as const) Hooks.on(hook,schedule);
  window.addEventListener("resize",schedule);
  Hooks.on("updateWorldTime",schedule);
}
