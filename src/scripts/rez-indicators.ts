import {currentDeck} from "./deck-gear.js";
import { changesSeatFields } from "./netarch/changed-fields.js";
import { linksFor, physicalScene } from "./access.js";
import { activeProgram, installedPrograms, nativeProgramClass } from "./native-net.js";
import { netDefinitions } from "./reference-settings.js";
import { runnersFor } from "./run.js";

type Point = { x: number; y: number };
type Indicator = { element: HTMLElement; image: HTMLImageElement; meter: HTMLElement; fill: HTMLElement; details: HTMLElement; retiring?: number };
type Strip = {
  element: HTMLElement;
  indicators: Map<string, Indicator>;
  token: Token;
  center: Point;
  halfWidth: number;
  halfHeight: number;
  width: number;
  height: number;
  size: number;
  radius: number;
};

const get = (document: object, path: string) => foundry.utils.getProperty(document, path);
const programsPerRow = 3;

function createIndicator(): Indicator {
  const element = document.createElement("div");
  element.className = "pnt-rez-program";
  element.tabIndex = 0;
  const image = document.createElement("img");
  image.alt = "";
  image.draggable = false;
  const meter = document.createElement("div");
  meter.className = "pnt-rez-meter";
  const fill = document.createElement("span");
  meter.append(fill);
  const details = document.createElement("div");
  details.className = "pnt-rez-details";
  details.setAttribute("aria-hidden", "true");
  element.append(image, meter, details);
  return {element, image, meter, fill, details};
}

type ProgramDisplay = Pick<ReturnType<typeof netDefinitions>[number],"art"|"effect">;

function updateIndicator(indicator: Indicator, program: Item, display?: ProgramDisplay) {
  const value = Number(get(program, "system.rez.value"));
  const max = Number(get(program, "system.rez.max"));
  const hasRez = Number.isFinite(value) && Number.isFinite(max) && max > 0;
  const label = program.name + (hasRez ? " · REZ " + value + "/" + max : "");
  let effect=display?.effect;
  if (!effect) {
    const description = get(program, "system.description.value");
    if (typeof description === "string" && description) {
      const content = document.createElement("template");
      content.innerHTML = description;
      effect = content.content.textContent?.trim();
    }
  }
  const text = effect ? label + "\n" + effect : label;
  if (indicator.details.textContent !== text) {
    indicator.details.textContent = text;
    indicator.element.setAttribute("aria-label", text);
  }
  const image = display?.art || program.img || "icons/svg/item-bag.svg";
  if (indicator.image.getAttribute("src") !== image) indicator.image.src = image;
  indicator.meter.hidden = !hasRez;
  indicator.fill.style.width = (hasRez ? Math.max(0, Math.min(1, value / max)) * 100 : 0) + "%";
}

function project(strip: Strip) {
  const {center, w, h} = strip.token;
  const point = canvas!.clientCoordinatesFromCanvas(center);
  const corner = canvas!.clientCoordinatesFromCanvas({x: center.x + w / 2, y: center.y + h / 2});
  strip.center = point;
  strip.halfWidth = Math.abs(corner.x - point.x);
  strip.halfHeight = Math.abs(corner.y - point.y);
  strip.size = Math.max(16, Math.min(32, strip.halfWidth * 0.72));
  const active = [...strip.indicators.values()].filter(indicator => indicator.retiring === undefined);
  const step = strip.size + 4;
  strip.width = Math.min(active.length, programsPerRow) * step;
  strip.height = Math.ceil(active.length / programsPerRow) * step;
  strip.radius = Math.max(
    Math.hypot(strip.halfWidth, strip.halfHeight) + strip.size * 0.6,
    active.length > 1 ? step / (2 * Math.sin(Math.PI / active.length)) : 0,
  );
  strip.element.style.left = point.x + "px";
  strip.element.style.top = point.y + "px";
  strip.element.style.setProperty("--rez-size", strip.size + "px");
  active.forEach(({element}, index) => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / active.length;
    const row = Math.floor(index / programsPerRow);
    const column = index % programsPerRow;
    const rowLength = Math.min(programsPerRow, active.length - row * programsPerRow);
    element.style.setProperty("--rez-strip-x", (column - (rowLength - 1) / 2) * step + "px");
    element.style.setProperty("--rez-strip-y", strip.halfHeight + strip.size / 2 + 5 + row * step + "px");
    element.style.setProperty("--rez-ring-x", Math.cos(angle) * strip.radius + "px");
    element.style.setProperty("--rez-ring-y", Math.sin(angle) * strip.radius + "px");
    element.style.setProperty("--rez-angle", (Math.sin(angle) * 10) + "deg");
  });
}

export function registerRezIndicators() {
  const strips = new Map<string, Strip>();
  let pointer: Point | undefined;
  let frame = 0;
  type Binding = {token:TokenDocument; actor:Actor|null; legacy?:{id:string}[]; dirty:boolean};
  const bindings=new Map<string,Binding>();
  let needsBindings=false;
  let expanded: Strip | undefined;

  function remove(id: string, strip: Strip) {
    for (const {retiring} of strip.indicators.values()) window.clearTimeout(retiring);
    strip.element.remove();
    strips.delete(id);
    if (expanded === strip) expanded = undefined;
  }

  function setExpanded() {
    const hovered = pointer;
    const focused = document.activeElement?.closest(".pnt-rez-strip");
    // Keep the current orbit while crossing its interior, even over a closer runner.
    if (expanded && !expanded.element.hidden && hovered && (!focused || focused === expanded.element) &&
      Math.hypot(hovered.x - expanded.center.x, hovered.y - expanded.center.y) <= expanded.radius + expanded.size * 0.76) return;
    let next: Strip | undefined;
    let distance = Infinity;
    for (const strip of strips.values()) {
      if (strip.element.hidden) continue;
      if (strip.element === focused) {
        next = strip;
        break;
      }
      if (!hovered) continue;
      const dx = hovered.x - strip.center.x, dy = hovered.y - strip.center.y;
      const fromCenter = Math.hypot(dx, dy);
      const inToken = Math.abs(dx) <= strip.halfWidth && Math.abs(dy) <= strip.halfHeight;
      const inStrip = Math.abs(dx) <= strip.width / 2 && dy >= strip.halfHeight && dy <= strip.halfHeight + strip.height + 5;
      if ((inToken || inStrip) && fromCenter < distance) {
        next = strip;
        distance = fromCenter;
      }
    }
    if (next === expanded) return;
    if (expanded) delete expanded.element.dataset.expanded;
    expanded = next;
    if (expanded) expanded.element.dataset.expanded = "true";
  }

  function bindTokens(scene:Scene) {
    const members=new Map(runnersFor(scene).map(member=>[member.avatarId,member]));
    const bodies=new Map(Array.from(physicalScene(scene)?.tokens ?? [],token=>[token.uuid,token]));
    const seen=new Set<string>();
    for (const token of scene.tokens) {
      if (!token.id) continue;
      const run=members.get(token.id);
      const actor=(run && bodies.get(run.bodyUuid)?.actor) ?? token.actor;
      if (!run && !currentDeck(actor)) continue;
      seen.add(token.id);
      const legacy=run?.session?.programs;
      const prior=bindings.get(token.id);
      if (prior?.token===token && prior.actor===actor && prior.legacy?.length===legacy?.length &&
          !legacy?.some((row,i)=>prior.legacy?.[i]?.id!==row.id)) continue;
      bindings.set(token.id,{token,actor,legacy:legacy?.map(({id})=>({id})),dirty:true});
    }
    for (const id of bindings.keys()) if (!seen.has(id)) {
      bindings.delete(id);
      const strip=strips.get(id);
      if (strip) remove(id,strip);
    }
  }

  function refreshProgramStrip(id:string,binding:Binding,object:Token,catalog:()=>Map<string,ProgramDisplay>) {
    const programs=installedPrograms(binding.actor).filter(program=>program.id && activeProgram(program,binding.legacy) &&
      nativeProgramClass(program)!=="Black ICE");
    let strip=strips.get(id);
    if (!strip && !programs.length) return;
    if (!strip) {
      const element = document.createElement("div");
      element.className = "pnt-rez-strip";
      element.dataset.token = id;
      strip = {element, indicators: new Map(), token: object, center: object.center,
        halfWidth: 0, halfHeight: 0, width: 0, height: 0, size: 0, radius: 0};
      strips.set(id, strip);
      document.body.append(element);
    }
    strip.token = object;
    const active = new Set(programs.map(program => program.id!));
    for (const [id, indicator] of strip.indicators) {
      if (active.has(id) || indicator.retiring !== undefined) continue;
      const current = strip;
      const tokenId = binding.token.id!;
      indicator.element.dataset.retiring = "true";
      indicator.element.tabIndex = -1;
      indicator.retiring = window.setTimeout(() => {
        indicator.element.remove();
        current.indicators.delete(id);
        if (!current.indicators.size) remove(tokenId, current);
      }, 220);
    }
    for (const program of programs) {
      let indicator = strip.indicators.get(program.id!);
      if (!indicator) {
        indicator = createIndicator();
        strip.indicators.set(program.id!, indicator);
        strip.element.append(indicator.element);
      } else if (indicator.retiring !== undefined) {
        window.clearTimeout(indicator.retiring);
        delete indicator.retiring;
        delete indicator.element.dataset.retiring;
        indicator.element.tabIndex = 0;
      }

      const name=program.name.toLowerCase();
      const entries=catalog();
      updateIndicator(indicator,program,entries.get(name) ?? entries.get(name.trim().replace(/[^a-z0-9]+/g,"-")));
    }
  }

  function clear() {
    window.cancelAnimationFrame(frame);
    frame = 0;
    pointer = undefined;
    needsBindings=false;
    bindings.clear();
    for (const [id, strip] of strips) remove(id, strip);
  }

  function schedule(rebind = false) {
    if (!canvas?.ready || !canvas.scene || (!rebind && !needsBindings && !bindings.size)) return;
    needsBindings ||= rebind;
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const scene = canvas?.ready && canvas.scene;
      if (!scene || !linksFor(scene)) return clear();
      if (needsBindings) {needsBindings=false;bindTokens(scene);}
      let catalog:Map<string,ProgramDisplay>|undefined;
      const programDisplay=()=>catalog ??= new Map(netDefinitions("programs").flatMap(entry=>
        [[entry.name.toLowerCase(),entry],[entry.id!,entry]] as const));
      for (const [id,binding] of bindings) {
        if (!binding.dirty && !strips.has(id)) continue;
        const object=binding.token.object;
        const visible=!!object?.isVisible && (!binding.token.hidden || game.user?.isGM);
        if (visible && binding.dirty) {
          refreshProgramStrip(id,binding,object,programDisplay);
          binding.dirty=false;
        }
        const strip=strips.get(id);
        if (!strip) continue;
        strip.element.hidden=!visible;
        if (visible) {strip.token=object;project(strip);}
      }
      setExpanded();
    });
  }

  function invalidate(actor:Actor|null) {
    if (!actor) return;
    let matched=false;
    for (const binding of bindings.values()) {
      if (binding.actor!==actor && (!actor.uuid || binding.actor?.uuid!==actor.uuid)) continue;
      binding.actor=actor;
      binding.dirty=true;
      matched=true;
    }
    if (matched) schedule();
    else if (canvas?.scene?.tokens.some(token=>token.actor===actor)) schedule(true);
  }

  Hooks.on("canvasReady",()=>{clear();schedule(true);});
  Hooks.on("updateScene",(scene,changes)=>{
    if (scene===canvas?.scene && changesSeatFields(changes,["links","run.members","run.avatarId","run.bodyUuid","run.session.programs"]
      .map(key=>"flags.pneuma-nettools."+key))) schedule(true);
  });
  function tokenChanged(token:TokenDocument) {
    const scene=canvas?.scene;
    if (scene && (token.parent===scene || token.parent?.uuid===linksFor(scene)?.meatspaceSceneUuid)) schedule(true);
  }
  Hooks.on("createToken",tokenChanged);
  Hooks.on("deleteToken",tokenChanged);
  Hooks.on("updateToken",(token,changes)=>{
    if (changesSeatFields(changes,["actorId","actorLink","delta.items"])) {
      tokenChanged(token);
      if (changesSeatFields(changes,["delta.items"])) invalidate(token.actor);
    } else if (token.parent===canvas?.scene && changesSeatFields(changes,["x","y","width","height","hidden","elevation"])) schedule();
  });
  Hooks.on("updateActor",(actor,changes)=>{if (changesSeatFields(changes,["items"])) invalidate(actor);});
  function itemChanged(item:Item) {
    if (["program","cyberdeck"].includes(String(item.type))) invalidate(item.actor);
  }
  Hooks.on("createItem",itemChanged);
  Hooks.on("deleteItem",itemChanged);
  Hooks.on("updateItem",(item,changes)=>{
    if (String(item.type)==="cyberdeck" && changesSeatFields(changes,["system.equipped","system.installedItems"]) ||
        String(item.type)==="program" && changesSeatFields(changes,["name","img","system.class","system.isRezzed","system.rez","system.description","system.installLocation"]))
      invalidate(item.actor);
  });
  Hooks.on("updateSetting",setting=>{
    if (setting.key!=="pneuma-nettools.programs") return;
    for (const binding of bindings.values()) binding.dirty=true;
    schedule();
  });
  Hooks.on("sightRefresh",()=>schedule());
  Hooks.on("canvasPan",()=>schedule());
  Hooks.on("refreshToken",token=>{if (token.id && bindings.has(token.id)) schedule();});
  Hooks.on("canvasTearDown", clear);
  document.addEventListener("pointermove", event => {
    if (!strips.size) return;
    pointer = event.target instanceof Element && (event.target.id === "board" || event.target.closest(".pnt-rez-strip"))
      ? {x: event.clientX, y: event.clientY} : undefined;
    setExpanded();
  });
  window.addEventListener("blur", () => { pointer = undefined; setExpanded(); });
  document.addEventListener("focusin", setExpanded);
  document.addEventListener("focusout", () => { if (strips.size) schedule(); });
}
