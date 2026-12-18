import {saveSetting} from "./gm-edits.js";
import { stockMechanics, type Mechanics } from "./reference-mechanics.js";
import { mechanicsEditor } from "./reference-mechanics-ui.js";

const programClasses = ["Booster","Attacker","Defender"] as const;
type ProgramClass = typeof programClasses[number];
interface Entry { name:string; description:string; programClass?:ProgramClass | null; id?:string; effect?:string; mechanics?:Mechanics }
type CatalogKey = "programs" | "netActions";
declare global {
  interface SettingConfig {
    "pneuma-nettools.programs": Entry[];
    "pneuma-nettools.netActions": Entry[];
  }
}

// Core rules, Netrunning: Interface abilities and NET actions (pp. 197–200),
// standard cyberdeck programs (pp. 201–202). Black ICE uses a separate object catalog.
const programs: [string,string][] = [
  ["Eraser","A trace-cleanup utility."],
  ["See Ya","An architecture reconnaissance utility."],
  ["Speedy Gonzalvez","A reflex booster for NET encounters."],
  ["Worm","A utility for breaking password gates."],
  ["Armor","A protective layer against brain damage."],
  ["Flak","A defense against attacks from standard programs."],
  ["Shield","A one-hit defense against standard programs."],
  ["Banhammer","An attack optimized for ordinary programs."],
  ["Sword","An attack optimized for Black ICE."],
  ["DeckKRASH","An attack that disrupts a runner’s connection."],
  ["Hellbolt","A neural attack that can ignite gear."],
  ["Nervescrub","A neural attack that impairs the target’s attributes."],
  ["Poison Flatline","A sabotage program that attacks installed software."],
  ["Superglue","A restraint program that limits a runner’s escape."],
  ["Vrizzbolt","A neural attack that slows a runner’s next turn."],
];
const retiredNetActions = new Set(["jack in","jack out","miscellaneous net action"]);
// An optional third field identifies the previous stock wording in saved catalogs.
const netActions: [string,string,string?][] = [
  ["Activate Program","Use an installed program. An attacker resolves its attack, while a booster or defender stays active."],
  ["Deactivate Program","Derez a running program on your deck voluntarily."],
  ["Backdoor","Attempt to bypass a password that blocks progress through the architecture."],
  ["Cloak","Conceal evidence of your visit and changes you made before disconnecting."],
  ["Control","Runners and Demons must beat the node's DV or its holder's Control total. Activate Device costs a separate action and can be used once per node per turn.","Take over a Control Node. Operating a device attached to it costs a further NET action."],
  ["Eye-Dee","Beat the File DV to pin its link below NET Actions until Jack Out. Observer access to a linked journal page persists.","Examine a file to determine what it contains and what it may be worth."],
  ["Pathfinder","The GM chooses RAW Reveal or Reveal X levels. Beating the optional Pathfinder DV also grants Observer access to the Discovery Page.","Scout the layout ahead. The check determines how much of the architecture you uncover."],
  ["Slide","Try to slip away from one pursuing non-Demon Black ICE and move to another floor."],
  ["Virus","Start at Root. The GM sets a duration in turns or a required number of successful Interface checks against a DV. Attempt one check per round.","At the architecture's lowest floor, install a lasting change. The GM sets the difficulty and time required."],
  ["Zap","Runners and Demons roll Interface to deal brain damage to a runner or REZ damage to a program, Black ICE, or Demon.","Use your Interface to deal brain damage to a Netrunner or REZ damage to a program."],
];

const stockProgramClasses = new Map(programs.map(([name], index) =>
  [name.toLowerCase(), index < 4 ? "Booster" : index < 7 ? "Defender" : "Attacker"] as const,
));

function programClass(entry:Entry): ProgramClass | null {
  if (entry.programClass === null) return null;
  return programClasses.find(label=>label===entry.programClass) ?? stockProgramClasses.get(entry.name.trim().toLowerCase()) ?? null;
}

const entryId=(name:string)=>name.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-");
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
    scope:"world",config:false,type:Array,default:defaults.map(([name,description])=>prepareEntry({name,description},key)),
  });
}

export function referencePanel(key:CatalogKey, changed:()=>void) {
  const title=key==="programs" ? "Programs" : "NET Actions";
  const settings=game.settings!;
  let original = JSON.stringify(settings.get("pneuma-nettools",key));
  let entries:Entry[] = (JSON.parse(original) as Entry[])
    .filter(entry => key !== "netActions" || !retiredNetActions.has(entry.name.trim().toLowerCase()))
    .map(entry => prepareEntry(entry,key));
  let savedEntries = JSON.stringify(entries);

  let selected = entries[0];
  let query = "";

  const form=document.createElement("div");
  form.className="pnt-reference-form";
  const program=key==="programs";
  const builtInIds=new Set((program ? programs : netActions).map(([name])=>entryId(name)));
  const canRemove=(entry:Entry)=>!!entry.id && !builtInIds.has(entry.id);
  const noun=program ? "program" : "NET action";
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
      <section class="pnt-reference-detail" aria-label="Edit ${noun}">
        <div class="pnt-reference-fields">
          <label>Name<input class="pnt-reference-name" type="text" required></label>
          ${program ? `<label>Program class<select class="pnt-program-class"><option value="">Unclassified</option>${programClasses.map(label=>`<option>${label}</option>`).join("")}</select></label>` : ""}
          <label>Description<textarea class="pnt-reference-description" rows="2" required></textarea></label>
          <label>Effect<textarea class="pnt-reference-effect" rows="2"></textarea></label>
          <div class="pnt-reference-mechanics"></div>
          <button type="button" class="pnt-reference-remove"><i class="fas fa-trash" aria-hidden="true"></i>Remove ${noun}</button>
        </div>
        <p class="pnt-reference-empty" hidden></p>
      </section>
    </div>
`;
  const search=form.querySelector<HTMLInputElement>('[type="search"]')!;
  const list=form.querySelector("nav")!;
  const groups=new Map(Array.from(list.querySelectorAll("details"),tree=>[tree.dataset.group!,tree]));
  const classPicker=form.querySelector<HTMLSelectElement>(".pnt-program-class");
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
    if (entry && canRemove(entry)) fields.append(remove);
    else remove.remove();
    fields.hidden=!entry;
    empty.hidden=!!entry;
    empty.textContent=entries.length ? "No matching entries." : "Add a "+noun+" to get started.";
    name.disabled=description.disabled=!entry;
    name.value=entry?.name ?? "";
    if (classPicker) classPicker.value=entry?.programClass ?? "";
    description.value=entry?.description ?? "";
    effect.value=entry?.effect ?? "";
    effect.disabled=!entry;
    mechanics.replaceChildren(...(entry ? [mechanicsEditor(entry,program && !stockMechanics.has(entry.id ?? ""),changed)] : []));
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
    if(!selected)return;
    selected.name=name.value;
    if(!matches(selected))search.value=query="";
    drawList();changed();
  };
  if (classPicker) classPicker.onchange=()=>{
    if (!selected) return;
    selected.programClass=programClasses.find(label=>label===classPicker.value) ?? null;
    const mechanics=selected.mechanics;
    if (mechanics && !stockMechanics.has(selected.id ?? "") &&
        (mechanics.check==="none" || mechanics.check==="programAttack")) {
      const attacker=selected.programClass==="Attacker";
      mechanics.check=attacker ? "programAttack" : "none";
      if (!attacker && !mechanics.targets.includes("self")) mechanics.targets.push("self");
    }
    groupFor(selected).open=true;
    drawList();drawDetail();changed();
  };
  description.oninput=()=>{if(selected)selected.description=description.value;changed();};
  effect.oninput=()=>{if(selected)selected.effect=effect.value;changed();};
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
    const names=new Set<string>();
    for(const entry of entries){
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
    const values=entries.map(e=>({...e,name:e.name.trim(),description:e.description.trim(),effect:e.effect?.trim()}));
    await saveSetting(key,values,original);
    original=JSON.stringify(values);
    savedEntries=JSON.stringify(entries);
  }
  return {element:form,dirty:()=>JSON.stringify(entries)!==savedEntries,validate,save};
}

export function netDefinitions(key:CatalogKey) {
  const entries = game.settings?.get("pneuma-nettools",key) ?? [];
  return entries.filter(entry=>key==="programs" || !retiredNetActions.has(entry.name.trim().toLowerCase()))
    .map(entry=>prepareEntry(entry,key));
}

export function registerReferenceSettings(){
  registerCatalog("programs",programs);
  registerCatalog("netActions",netActions);
}
