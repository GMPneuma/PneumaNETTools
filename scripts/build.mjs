import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const root = resolve(import.meta.dirname, "..");
const compiler = resolve(root, "node_modules/typescript/bin/tsc");

// These templates supply artwork only. The GM supplies gameplay data in-world.
const templates = JSON.parse(await readFile(resolve(root, "src/assets/net-actors/actors.json"), "utf8"));
for (const {id, actor} of templates) {
  if (actor.type !== "blackIce" && actor.type !== "demon") continue;
  if ("system" in actor || actor.items?.length || actor.effects?.length || actor.prototypeToken?.delta) {
    throw Error(`Cannot distribute actor data for ${id}. Remove stats, embedded items, effects and token overrides.`);
  }
}

execFileSync(process.execPath, [compiler, "-p", "tsconfig.json"], { cwd: root, stdio: "inherit" });
await cp(resolve(root, "src/assets"), resolve(root, "dist/assets"), { recursive: true });
await mkdir(resolve(root, "dist/styles"), { recursive: true });
async function writePack(name, items) {
  const stagePrefix=resolve(root,"dist/.pack-items-");
  const packSources=await mkdtemp(stagePrefix);
  const packOutput=resolve(root,"dist/packs",name);
  try {
    for (const item of items) {
      await writeFile(resolve(packSources,item._id+".json"),JSON.stringify({_key:"!items!"+item._id,type:"program",...item}));
    }
    await compilePack(packSources,packOutput);
    // LevelDB recreates these on open. Preserve its numbered recovery logs.
    await Promise.all(["LOCK","LOG","LOG.old"].map(file=>rm(resolve(packOutput,file),{force:true})));
  } finally {
    if (!packSources.startsWith(stagePrefix)) throw Error("Invalid compendium staging path.");
    await rm(packSources,{recursive:true,force:true});
  }
}
const progmasIce=new Set(["gremlin","shade","typhoid-mary","watcher"]);
await writePack("black-ice-programs",templates.filter(row=>row.id.startsWith("ice-")).map(({id,actor})=>{
  const kind=id.slice(4);
  return {
    _id:kind==="typhoid-mary" ? "pntIceTyphoid000" : "pntIce"+kind.padEnd(10,"0"),
    name:progmasIce.has(kind) ? actor.name : kind[0].toUpperCase()+kind.slice(1),
    img:progmasIce.has(kind) ? actor.img : "systems/cyberpunk-red-core/icons/compendium/blackice/"+kind+".webp",
    system:{class:"blackice",size:2,isRezzed:false,per:0,spd:0,atk:0,def:0,rez:{max:0,value:0},
      damage:{standard:"",blackIce:""}},
    flags:{"pneuma-nettools":{blackIceActorSource:id}},
  };
}));
await writePack("progmas-programs",[
  {id:"pntProgSuperball",name:"Superballs",class:"booster",rez:4,atk:0,price:200,size:1},
  {id:"pntProgShadow000",name:"Shadow",class:"antipersonnelattacker",rez:0,atk:0,price:100,size:1},
  {id:"pntProgPortal000",name:"Portal",class:"booster",rez:10,atk:0,price:300,size:2},
  {id:"pntProgReflector",name:"Reflector",class:"defender",rez:20,atk:0,price:100,size:1},
  {id:"pntProgMultishot",name:"Multishot",class:"antipersonnelattacker",rez:0,atk:-2,price:200,size:1},
  {id:"pntProgMurphy000",name:"Murphy",class:"antipersonnelattacker",rez:0,atk:0,price:100,size:1},
  {id:"pntProgPossessor",name:"Possessor",class:"antiprogramattacker",rez:10,atk:-2,price:300,size:1},
  {id:"pntProgSwarm0000",name:"Swarm",class:"antipersonnelattacker",rez:0,atk:-2,price:100,size:1},
].map(({id,name,class:programClass,rez,atk,price,size})=>({_id:id,name,img:"icons/svg/item-bag.svg",
  system:{class:programClass,size,isRezzed:false,atk,def:0,rez:{max:rez,value:rez},price:{market:price},damage:{standard:"",blackIce:""}},
})));
for (const folder of ["styles","templates"]) await cp(resolve(root,"src",folder),resolve(root,"dist",folder),{recursive:true});
await copyFile(resolve(root, "module.json"), resolve(root, "dist/module.json"));
await copyFile(resolve(root, "CREDITS.txt"), resolve(root, "dist/CREDITS.txt"));
