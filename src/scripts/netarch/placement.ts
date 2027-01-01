import {physicalScene} from "../access.js";
import {accessPointTypes} from "./types.js";
import {freshAP} from "./model.js";
import {MODULE_ID} from "./constants.js";

let cancelPlacement:(()=>void)|undefined;
export async function placeAccessPoint(net:Scene,architecture:Item) {
  const scene=physicalScene(net);
  if(!game.user?.isGM || !scene) throw Error("Choose a NetArch linked to a physical scene.");
  const select=document.createElement("select");
  select.name="type";
  for(const type of accessPointTypes()) select.add(new Option(type.label,type.id));
  const label=document.createElement("label");
  label.append("Access Point type",select);
  const content=document.createElement("div");
  content.append(label);
  const type=await foundry.applications.api.DialogV2.prompt({window:{title:"Place Access Point"},content,rejectClose:false,
    ok:{label:"Choose location",callback:(_event:Event,button:HTMLButtonElement)=>new FormData(button.form!).get("type")}});
  if(typeof type!=="string" || !type) return;
  const actor=game.actors?.find(actor=>actor.getFlag(MODULE_ID,"templateType")===type);
  if(!actor) throw Error("The Access Point template is unavailable.");
  cancelPlacement?.();
  if(canvas?.scene!==scene) await scene.view();
  if(!canvas?.ready || canvas.scene!==scene) throw Error("The physical scene could not be viewed.");
  const listener=new AbortController();
  const end=()=>{listener.abort();Hooks.off("canvasTearDown",tearDown);cancelPlacement=undefined;};
  const tearDown=Hooks.once("canvasTearDown",end);
  cancelPlacement=end;
  document.addEventListener("keydown",event=>{if(event.key==="Escape") end();},{signal:listener.signal});
  document.addEventListener("pointerdown",event=>{
    if(event.button!==0 || event.target!==document.getElementById("board") || canvas?.scene!==scene) return;
    event.preventDefault();event.stopImmediatePropagation();end();
    const pos=canvas.canvasCoordinatesFromClient({x:event.clientX,y:event.clientY});
    const create=async()=>{
      const half=scene.grid.size/4;
      // A template may predate a type's artwork selection. Leave the Actor intact.
      const art=game.settings?.get(MODULE_ID,"apTypes")?.entries?.find(entry=>entry.id===type)?.img;
      const token=await actor.getTokenDocument({x:pos.x-half,y:pos.y-half,actorLink:false,hidden:true,
        ...(art ? {texture:{src:art}} : {}),
        flags:{[MODULE_ID]:freshAP(type,architecture.uuid)}});
      const [placed]=await scene.createEmbeddedDocuments("Token",[token.toObject()]);
      if(!placed) throw Error("Access Point placement was cancelled.");
      ui.notifications?.info("Placed "+actor.name+" for "+architecture.name+".");
    };
    void create().catch(error=>ui.notifications?.error(String(error)));
  },{capture:true,signal:listener.signal});
  ui.notifications?.info("Click the physical map to place the Access Point. Escape cancels.");
}
