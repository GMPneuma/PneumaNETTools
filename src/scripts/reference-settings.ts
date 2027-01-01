import {saveSetting} from "./gm-edits.js";
import { stockMechanics, type Mechanics } from "./reference-mechanics.js";
import { mechanicsEditor } from "./reference-mechanics-ui.js";
import { artwork } from "./architecture-catalog-ui.js";
import { bundledActorId } from "./bundled-net-actors.js";

const programClasses = ["Booster","Attacker","Defender"] as const;
type ProgramClass = typeof programClasses[number];
interface Entry { name:string; description:string; programClass?:ProgramClass | null; id?:string; effect?:string; mechanics?:Mechanics; art?:string|null }
type CatalogKey = "programs" | "netActions";
declare global {
  interface SettingConfig {
    "pneuma-nettools.programs": Entry[];
    "pneuma-nettools.netActions": Entry[];
  }
}

// Core rules, Netrunning: Interface abilities and NET actions (pp. 197–200),
// standard cyberdeck programs (pp. 201–202). Black ICE uses a separate object catalog.
const programs: [string,string,string][] = [
  ["Eraser","A trace-cleanup utility.","eraser"],
  ["See Ya","An architecture reconnaissance utility.","seeya"],
  ["Speedy Gonzalvez","A reflex booster for NET encounters.","speedy"],
  ["Worm","A utility for breaking password gates.","worm"],
  ["Armor","A protective layer against brain damage.","armor"],
  ["Flak","A defense against attacks from standard programs.","flak"],
  ["Shield","A one-hit defense against standard programs.","shield"],
  ["Banhammer","An attack optimized for ordinary programs.","banhammer"],
  ["Sword","An attack optimized for Black ICE.","sword"],
  ["DeckKRASH","An attack that disrupts a runner's connection.","deckkrash"],
  ["Hellbolt","A neural attack that can ignite gear.","hellbolt"],
  ["Nervescrub","A neural attack that impairs the target's attributes.","nervescrub"],
  ["Poison Flatline","A sabotage program that attacks installed software.","poisonflatline"],
  ["Superglue","A restraint program that limits a runner's escape.","superglue"],
  ["Vrizzbolt","A neural attack that slows a runner's next turn.","vrizzbolt"],
];
const progmasPrograms: Entry[] = [
  {id:"superballs",name:"Superballs",description:"A Booster that distracts pursuing Black ICE.",programClass:"Booster"},
  {id:"shadow",name:"Shadow",description:"An Anti-Personnel Attacker that disrupts enemy Boosters.",programClass:"Attacker"},
  {id:"portal",name:"Portal",description:"A Booster that grants chosen runners and programs passage through an obstruction.",programClass:"Booster"},
  {id:"reflector",name:"Reflector",description:"A Defender that absorbs Zap damage while active.",programClass:"Defender"},
  {id:"multishot",name:"Multishot",description:"An Attacker that launches up to two Bolt programs.",programClass:"Attacker"},
  {id:"murphy",name:"Murphy",description:"An Attacker that scrambles program activation.",programClass:"Attacker"},
  {id:"possessor",name:"Possessor",description:"An Anti-Program Attacker that redirects an enemy program.",programClass:"Attacker"},
  {id:"swarm",name:"Swarm",description:"An Attacker that temporarily grants access to enemy programs.",programClass:"Attacker"},
];
const retiredNetActions = new Set(["jack in","jack out","miscellaneous net action"]);
// An optional third field identifies the previous stock wording in saved catalogs.
const netActions: [string,string,string?][] = [
  ["Activate Program","Use an installed program. An attacker resolves its attack, while a booster or defender stays active."],
  ["Deactivate Program","Derez a running program on your deck voluntarily."],
  ["Backdoor","Attempt to bypass a password that blocks progress through the architecture."],
  ["Cloak","Conceal evidence of your visit and changes you made before disconnecting."],
  ["Control","Runners and Demons must beat the node's DV or its holder's Control total. Runners open the linked token from the HUD and spend one NET Action when they fire. Demons use Activate Device. Each node can fire or activate once per turn.","Take over a Control Node. Operating a device attached to it costs a further NET action."],
  ["Eye-Dee","Beat the File DV to pin its link below NET Actions until Jack Out. Observer access to a linked journal page persists.","Examine a file to determine what it contains and what it may be worth."],
  ["Pathfinder","The GM chooses RAW Reveal or Reveal X levels. Beating the optional Pathfinder DV also grants Observer access to the Discovery Page.","Scout the layout ahead. The check determines how much of the architecture you uncover."],
  ["Slide","Try to slip away from one pursuing non-Demon Black ICE and move to another floor."],
  ["Virus","Start at Root. The GM sets a duration in turns or a required number of successful Interface checks against a DV. Attempt one check per round.","At the architecture's lowest floor, install a lasting change. The GM sets the difficulty and time required."],
  ["Zap","Runners and Demons roll Interface to deal brain damage to a runner or REZ damage to a program, Black ICE, or Demon.","Use your Interface to deal brain damage to a Netrunner or REZ damage to a program."],
];

const stockProgramClasses = new Map<string,ProgramClass>(programs.map(([name], index) =>
  [name.toLowerCase(), index < 4 ? "Booster" : index < 7 ? "Defender" : "Attacker"] as const,
));
for (const entry of progmasPrograms) stockProgramClasses.set(entry.name.toLowerCase(),entry.programClass!);

function programClass(entry:Entry): ProgramClass | null {
  if (entry.programClass === null) return null;
  return programClasses.find(label=>label===entry.programClass) ?? stockProgramClasses.get(entry.name.trim().toLowerCase()) ?? null;
}

const entryId=(name:string)=>name.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-");
const programArtworkKeys=new Map(programs.map(([name,,key])=>[entryId(name),key]));
const programArtworkPath="modules/pneuma-nettools/assets/net-actors/art/Programs/";
const fallbackArtwork="icons/svg/item-bag.svg";

function defaultProgramArtwork(entry:Entry) {
  const key=programArtworkKeys.get(entry.id ?? entryId(entry.name));
  return key ? `${programArtworkPath}${key}.webp` : undefined;
}

export async function importLegacyProgramArtwork() {
  if (!game.user?.isActiveGM) return;
  const legacy=new Map(Array.from(game.actors ?? [],actor=>[bundledActorId(actor),actor.img] as const));
  const entries=game.settings!.get("pneuma-nettools","programs");
  const updated=entries.map(entry=>{
    const key=programArtworkKeys.get(entry.id ?? entryId(entry.name));
    const image=key && legacy.get("program-"+key);
    return entry.art===undefined && image && image!==defaultProgramArtwork(entry) ? {...entry,art:image} : entry;
  });
  if (updated.some((entry,index)=>entry!==entries[index])) await saveSetting("programs",updated,JSON.stringify(entries));
}

const revisedActions=new Map(netActions.filter(([, ,previous])=>previous!==undefined).map(([name,description,previous])=>[entryId(name),{description,previous}]));

function prepareEntry(entry:Entry, key:CatalogKey): Entry {
  const id=entry.id ?? entryId(entry.name);
  const stock=stockMechanics.get(id);
  const revised=key==="netActions" ? revisedActions.get(id) : undefined;
  return {
    ...entry, id, description:revised && entry.description===revised.previous ? revised.description : entry.description,
    ...(key === "programs" ? {programClass:programClass(entry)} : {}),
    effect:entry.effect ?? stock?.effect ?? "",
    mechanics:entry.mechanics ?? (stock ? structuredClone(stock.mechanics) : undefined),
  };
}

function registerCatalog(key:CatalogKey, defaults:[string,string,string?][]) {
  const settings = game.settings!;
  settings.register("pneuma-nettools",key,{
    scope:"world",config:false,type:Array,default:withProgmas(defaults.map(([name,description])=>({name,description})),key)
      .map(entry=>prepareEntry(entry,key)),
  });
}

function withProgmas(entries:Entry[],key:CatalogKey) {
  if (key!=="programs") return entries;
  entries=entries.filter(Boolean);
  const ids=new Set(entries.flatMap(entry=>[entry.id,entryId(entry.name)]));
  return [...entries,...progmasPrograms.filter(entry=>!ids.has(entry.id!))];
}

export function referencePanel(key:CatalogKey, changed:()=>void) {
  const title=key==="programs" ? "Programs" : "NET Actions";
  const settings=game.settings!;
  let original = JSON.stringify(settings.get("pneuma-nettools",key));
  let entries:Entry[] = withProgmas(JSON.parse(original) as Entry[],key)
    .filter(entry => key !== "netActions" || !retiredNetActions.has(entry.name.trim().toLowerCase()))
    .map(entry => prepareEntry(entry,key));
  let savedEntries = JSON.stringify(entries);

  let selected = entries[0];
  let query = "";

  const form=document.createElement("div");
  form.className="pnt-reference-form";
  const program=key==="programs";
  const builtInIds=new Set((program ? [...programs,...progmasPrograms.map(entry=>[entry.name])] : netActions).map(([name])=>entryId(name)));
  const canRemove=(entry:Entry)=>!!entry.id && !builtInIds.has(entry.id);
  const readOnly=(entry:Entry)=>program && builtInIds.has(entry.id ?? entryId(entry.name));
  const noun=program ? "program" : "NET action";
  const nameField='<label>Name<input class="pnt-reference-name" type="text" required></label>';
  form.innerHTML=`
    <div class="pnt-reference-workspace">
      <aside class="pnt-reference-sidebar">
        <label class="pnt-reference-search"><i class="fas fa-search" aria-hidden="true"></i>
          <input type="search" aria-label="Search ${title}" placeholder="Search ${title.toLowerCase()}">
        </label>
        <nav class="pnt-reference-list" aria-label="${title}">
          ${(program ? [...programClasses,"Unclassified"] : [title]).map(group =>
            `<details open data-group="${group}"><summary>${group}</summary><div class="pnt-reference-entries"></div></details>`,
          ).join("")}
        </nav>
        <button type="button" class="pnt-reference-add"><i class="fas fa-plus" aria-hidden="true"></i>Add ${noun}</button>
      </aside>
      <section class="pnt-reference-detail${program ? " pnt-program-detail" : ""}" aria-label="${program ? "Program details" : "Edit NET action"}">
        <div class="pnt-reference-fields">
          ${program ? `<div class="pnt-program-header"><div class="pnt-program-artwork"></div><div class="pnt-program-identity">
            ${nameField}<label>Program class<select class="pnt-program-class"><option value="">Unclassified</option>${programClasses.map(label=>`<option>${label}</option>`).join("")}</select></label>
          </div></div>` : nameField}
          <label>Description<textarea class="pnt-reference-description" rows="2" required></textarea></label>
          <label>Effect<textarea class="pnt-reference-effect" rows="2"></textarea></label>
          <div class="pnt-reference-mechanics"></div>
          <button type="button" class="pnt-reference-remove"><i class="fas fa-trash" aria-hidden="true"></i>Remove ${noun}</button>
        </div>
        ${program ? `<div class="pnt-program-summary" hidden>
          <div class="pnt-program-header"><img class="pnt-program-artwork" alt=""><div class="pnt-program-identity"><h3></h3><p></p></div></div>
          <p class="pnt-program-description"></p><p class="pnt-program-effect"></p>
        </div>` : ""}
        <p class="pnt-reference-empty" hidden></p>
      </section>
    </div>
`;
  const search=form.querySelector<HTMLInputElement>('[type="search"]')!;
  const list=form.querySelector("nav")!;
  const groups=new Map(Array.from(list.querySelectorAll("details"),tree=>[tree.dataset.group!,tree]));
  const classPicker=form.querySelector<HTMLSelectElement>(".pnt-program-class");
  const artField=form.querySelector<HTMLElement>(".pnt-reference-fields .pnt-program-artwork");
  const summary=form.querySelector<HTMLElement>(".pnt-program-summary");
  const groupFor=(entry:Entry)=>groups.get(program ? entry.programClass ?? "Unclassified" : title)!;
  const name=form.querySelector<HTMLInputElement>(".pnt-reference-name")!;
  const description=form.querySelector<HTMLTextAreaElement>(".pnt-reference-description")!;
  const effect=form.querySelector<HTMLTextAreaElement>(".pnt-reference-effect")!;
  const mechanics=form.querySelector<HTMLElement>(".pnt-reference-mechanics")!;
  const fields=form.querySelector<HTMLElement>(".pnt-reference-fields")!;
  const empty=form.querySelector<HTMLElement>(".pnt-reference-empty")!;
  const add=form.querySelector<HTMLButtonElement>(".pnt-reference-add")!;
  const remove=form.querySelector<HTMLButtonElement>(".pnt-reference-remove")!;
  const matches=(entry:Entry)=>entry.name.toLowerCase().includes(query.trim().toLowerCase());
  const drawDetail=()=>{
    const entry=selected;
    const locked=!!entry && readOnly(entry);
    if (entry && canRemove(entry)) fields.append(remove);
    else remove.remove();
    fields.hidden=!entry || locked;
    empty.hidden=!!entry;
    empty.textContent=entries.length ? "No matching entries." : "Add a "+noun+" to get started.";
    if (summary) {
      summary.hidden=!locked;
      if (entry && locked) {
        summary.querySelector("img")!.src=entry.art ?? defaultProgramArtwork(entry) ?? fallbackArtwork;
        summary.querySelector("h3")!.textContent=entry.name;
        summary.querySelector(".pnt-program-identity p")!.textContent=entry.programClass ?? "Unclassified";
        summary.querySelector(".pnt-program-description")!.textContent=entry.description;
        summary.querySelector(".pnt-program-effect")!.textContent=entry.effect ?? "";
      }
    }
    name.disabled=description.disabled=!entry;
    name.value=entry?.name ?? "";
    if (classPicker) classPicker.value=entry?.programClass ?? "";
    description.value=entry?.description ?? "";
    effect.value=entry?.effect ?? "";
    effect.disabled=!entry;
    artField?.replaceChildren(...(entry && !locked ? [artwork(entry.art ?? undefined,fallbackArtwork,value=>{
      entry.art=value ?? null;
      changed();
    },false,"Choose program artwork","image")] : []));
    mechanics.replaceChildren(...(entry && !locked ? [mechanicsEditor(entry,program,changed)] : []));
  };
  const drawList=()=>{
    for (const tree of groups.values()) tree.querySelector(".pnt-reference-entries")!.replaceChildren();
    for(const entry of entries.filter(matches)){
      const choice=document.createElement("button");
      choice.type="button";
      choice.textContent=entry.name || "Untitled "+noun;
      choice.setAttribute("aria-current",String(entry===selected));
      choice.onclick=()=>{
        selected=entry;
        for(const other of Array.from(list.querySelectorAll("button"))) other.setAttribute("aria-current",String(other===choice));
        drawDetail();
      };
      groupFor(entry).querySelector(".pnt-reference-entries")!.append(choice);
    }
    for (const [group,tree] of groups) tree.hidden=(group==="Unclassified" || !!query.trim()) && !tree.querySelector("button");
  };
  search.value=query;
  search.oninput=()=>{
    query=search.value;
    for (const tree of groups.values()) tree.open=true;
    if(!selected || !matches(selected))selected=entries.find(matches);
    drawList();drawDetail();
  };
  name.oninput=()=>{
    if(!selected || readOnly(selected))return;
    selected.name=name.value;
    if(!matches(selected))search.value=query="";
    drawList();changed();
  };
  if (classPicker) classPicker.onchange=()=>{
    if (!selected || readOnly(selected)) return;
    selected.programClass=programClasses.find(label=>label===classPicker.value) ?? null;
    const mechanics=selected.mechanics;
    if (mechanics && (mechanics.check==="none" || mechanics.check==="programAttack")) {
      const attacker=selected.programClass==="Attacker";
      mechanics.check=attacker ? "programAttack" : "none";
      if (!attacker && !mechanics.targets.includes("self")) mechanics.targets.push("self");
    }
    groupFor(selected).open=true;
    drawList();drawDetail();changed();
  };
  description.oninput=()=>{if(selected && !readOnly(selected)) {selected.description=description.value;changed();}};
  effect.oninput=()=>{if(selected && !readOnly(selected)) {selected.effect=effect.value;changed();}};
  add.onclick=()=>{
    search.value=query="";
    selected={id:foundry.utils.randomID(),name:"",description:"",effect:"",...(program ? {programClass:selected?.programClass ?? "Booster"} : {})};
    entries.push(selected);
    groupFor(selected).open=true;
    drawList();drawDetail();changed();
    list.querySelector('button[aria-current="true"]')?.scrollIntoView({block:"nearest"});
    name.focus();
  };
  remove.onclick=()=>{
    if(!selected || !canRemove(selected))return;
    const visible=entries.filter(matches), index=visible.indexOf(selected);
    entries=entries.filter(entry=>entry!==selected);
    selected=visible[index+1] ?? visible[index-1];
    drawList();drawDetail();changed();
    (list.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? add).focus();
  };
  drawList();drawDetail();changed();
  function validate() {
    const names=new Set(entries.filter(readOnly).map(entry=>entry.name.trim().toLowerCase()));
    for(const entry of entries){
      if (readOnly(entry)) continue;
      const label=entry.name.trim().toLowerCase();
      if(!label || !entry.description.trim() || names.has(label)){
        selected=entry;
        search.value=query="";
        drawList();drawDetail();
        const invalid=!label || names.has(label) ? name : description;
        invalid.focus();
        ui.notifications?.warn(names.has(label) ? "Give each entry a different name." : "Each entry needs a name and description.");
        return false;
      }
      names.add(label);
    }
    if(JSON.stringify(settings.get("pneuma-nettools",key))!==original) throw Error(title+" changed. Reopen the catalog before saving.");
    return true;
  }
  async function save() {
    const savedPrograms=program ? new Map(withProgmas(JSON.parse(original) as Entry[],key).map(entry=>[entry.id ?? entryId(entry.name),entry])) : undefined;
    const values=entries.map(e=>readOnly(e) ? savedPrograms!.get(e.id!)! :
      {...e,name:e.name.trim(),description:e.description.trim(),effect:e.effect?.trim()});
    await saveSetting(key,values,original);
    original=JSON.stringify(values);
    savedEntries=JSON.stringify(entries);
  }
  return {element:form,dirty:()=>JSON.stringify(entries)!==savedEntries,validate,save};
}

export function netDefinitions(key:CatalogKey) {
  const entries = withProgmas(game.settings?.get("pneuma-nettools",key) ?? [],key);
  return entries.filter(entry=>key==="programs" || !retiredNetActions.has(entry.name.trim().toLowerCase()))
    .map(entry=>prepareEntry(key==="programs" ? {...entry,art:entry.art ?? defaultProgramArtwork(entry)} : entry,key));
}

export function registerReferenceSettings(){
  registerCatalog("programs",programs);
  registerCatalog("netActions",netActions);
}
