import {bundledActorId} from "./bundled-net-actors.js";
import {stockIceProfiles} from "./ice-attack-profile.js";

const get=(doc:object,path:string)=>foundry.utils.getProperty(doc,path);

export function readIceActorStats(actor:Actor, source:string) {
  const kind=source.slice(4);
  const subtype=get(actor,"system.class");
  const per=Number(get(actor,"system.stats.per"));
  const spd=Number(get(actor,"system.stats.spd"));
  const atk=Number(get(actor,"system.stats.atk"));
  const def=Number(get(actor,"system.stats.def"));
  const max=Number(get(actor,"system.stats.rez.max"));
  if (typeof subtype!=="string" || !["antipersonnel","antiprogram","other"].includes(subtype) ||
      ![per,spd,atk,def,max].every(stat=>Number.isInteger(stat) && stat>=0) || max<=0 ||
      (bundledActorId(actor) && per+spd+atk+def===0))
    throw Error("Set starting stats on "+actor.name+"'s Actor sheet or assign a configured Black ICE actor in NET Catalog → NET Objects.");
  const formula=stockIceProfiles.get(kind)?.damage ?? "";
  const damage=subtype==="antiprogram" ? {standard:"",blackIce:formula} : {standard:formula,blackIce:""};
  return {subtype,stats:{per,spd,atk,def,rez:{max,value:max}},damage};
}
