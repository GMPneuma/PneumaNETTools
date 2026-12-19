import {catalogActor,DEFAULT_OBJECTS,objectCatalog} from "./architecture-catalog.js";
import {stockIceProfiles} from "./ice-attack-profile.js";

const label="Black ICE Programs";
const packName="pneuma-black-ice-programs";
const key=(name:string)=>name.trim().toLowerCase().replace(/\.+$/,"");
const get=(doc:object,path:string)=>foundry.utils.getProperty(doc,path);

export function blackIceProgramData(actor:Actor, name:string):Item.CreateData|undefined {
  const kind=key(name);
  const profile=stockIceProfiles.get(kind);
  if (!profile || String(actor.type)!=="blackIce") return;
  const subtype=get(actor,"system.class");
  const per=Number(get(actor,"system.stats.per"));
  const spd=Number(get(actor,"system.stats.spd"));
  const atk=Number(get(actor,"system.stats.atk"));
  const def=Number(get(actor,"system.stats.def"));
  const rez=Number(get(actor,"system.stats.rez.max"));
  if ((subtype!=="antipersonnel" && subtype!=="antiprogram") ||
      ![per,spd,atk,def,rez].every(stat=>Number.isInteger(stat) && stat>=0) ||
      rez<=0 || per+spd+atk+def===0) return;
  const cost=Number(get(actor,"system.cost"));
  const damage=subtype==="antiprogram" ? {standard:"",blackIce:profile.damage} : {standard:profile.damage};
  return {
    name,type:"program",img:"systems/cyberpunk-red-core/icons/compendium/blackice/"+kind+".webp",
    system:{class:"blackice",blackIceType:subtype,size:2,isRezzed:false,per,spd,atk,def,rez:{max:rez,value:rez},
      damage,...(Number.isFinite(cost) && cost>=0 ? {price:{market:cost}} : {})},
  } as unknown as Item.CreateData;
}

export async function fillBlackIcePrograms(source?:CompendiumCollection<"Actor">) {
  if (!game.user?.isGM) throw Error("Only a GM can create the Black ICE Programs compendium.");
  const stock=objectCatalog().filter(entry=>entry.id.startsWith("ice-"));
  const kinds=new Set(stock.map(entry=>entry.id.slice(4)));
  const actors=source
    ? (await Promise.all(Array.from(await source.getIndex({fields:["type"]})).filter(row=>
      row.type==="blackIce" && kinds.has(key(row.name ?? ""))).map(row=>source.getDocument(row._id!))))
      .filter(actor=>actor!=null)
    : Array.from(game.actors ?? []);
  const byName=new Map<string,Actor[]>();
  for (const actor of actors) {
    if (String(actor.type)!=="blackIce") continue;
    const name=key(actor.name);
    const group=byName.get(name) ?? [];
    group.push(actor);
    byName.set(name,group);
  }
  let pack=game.packs?.get("world."+packName);
  if (pack && (pack.documentName!=="Item" || pack.metadata.label!==label))
    throw Error("A different compendium is using the NET Tools Black ICE Programs ID.");
  const names=new Set(pack ? Array.from(await pack.getIndex()).map(row=>key(row.name ?? "")) : []);
  const missing:string[]=[];
  const items:Item.CreateData[]=[];
  for (const entry of stock) {
    const kind=entry.id.slice(4);
    if (names.has(kind)) continue;
    const name=DEFAULT_OBJECTS.find(row=>row.id===entry.id)!.label;
    const configured=!source ? catalogActor(entry) : undefined;
    const candidates=byName.get(kind) ?? [];
    const item=(configured && blackIceProgramData(configured,name)) ??
      candidates.map(actor=>blackIceProgramData(actor,name)).find(data=>!!data);
    if (item) items.push(item);
    else missing.push(name);
  }
  if (!items.length && !pack)
    throw Error("No Black ICE with complete stats were found. Choose a populated Actor compendium or assign NET Catalog actors with stats.");
  if (!pack) {
    pack=await CompendiumCollection.createCompendium({type:"Item",label,name:packName});
    await pack.configure({locked:false,ownership:{...pack.metadata.ownership,PLAYER:"OBSERVER",TRUSTED:"OBSERVER"}});
  }
  if (items.length && pack.locked) throw Error("Unlock the Black ICE Programs compendium before adding items.");
  const created=items.length ? await Item.createDocuments(items,{pack:pack.collection}) : [];
  return {pack,created:created.length,missing};
}

export async function promptBlackIcePrograms() {
  const content=document.createElement("div");
  const hint=document.createElement("p");
  hint.textContent="Create installable Black ICE programs from actors you already have. Players can drag programs from the resulting compendium to their character sheets.";
  const field=document.createElement("label");
  field.className="form-group";
  const select=document.createElement("select");
  select.name="actorPack";
  select.add(new Option("World and assigned NET Catalog actors",""));
  for (const pack of game.packs ?? []) if (pack.documentName==="Actor")
    select.add(new Option(pack.metadata.label+" ("+pack.metadata.packageName+")",pack.collection));
  field.append("Black ICE source",select);
  content.append(hint,field);
  const source=await foundry.applications.api.DialogV2.prompt({
    window:{title:label},content,rejectClose:false,
    ok:{label:"Create Programs",callback:()=>select.value},
  });
  if (typeof source!=="string") return;
  const pack=source ? game.packs?.get(source) : undefined;
  if (source && pack?.documentName!=="Actor") throw Error("The selected Actor compendium is unavailable.");
  const result=await fillBlackIcePrograms(pack as CompendiumCollection<"Actor">|undefined);
  result.pack.render(true);
  if (result.missing.length)
    ui.notifications?.warn("Black ICE with missing actor stats: "+result.missing.join(", ")+".");
  if (result.created) ui.notifications?.info("Added "+result.created+" programs to "+label+".");
}
