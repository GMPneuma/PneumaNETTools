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
const packSources = await mkdtemp(resolve(root, "dist/.black-ice-items-"));
const packOutput = resolve(root,"dist/packs/black-ice-programs");
try {
  for (const {id} of templates.filter(row=>row.id.startsWith("ice-"))) {
    const kind=id.slice(4);
    const itemId="pntIce"+kind.padEnd(10,"0");
    const item={
      _key:"!items!"+itemId,_id:itemId,name:kind[0].toUpperCase()+kind.slice(1),type:"program",
      img:"systems/cyberpunk-red-core/icons/compendium/blackice/"+kind+".webp",
      system:{class:"blackice",size:2,isRezzed:false,per:0,spd:0,atk:0,def:0,rez:{max:0,value:0},
        damage:{standard:"",blackIce:""}},
      flags:{"pneuma-nettools":{blackIceActorSource:id}},
    };
    await writeFile(resolve(packSources,itemId+".json"),JSON.stringify(item));
  }
  await compilePack(packSources,packOutput);
  // LevelDB recreates these on open. Preserve its numbered recovery logs.
  await Promise.all(["LOCK","LOG","LOG.old"].map(file=>rm(resolve(packOutput,file),{force:true})));
} finally {
  if (!packSources.startsWith(resolve(root,"dist/.black-ice-items-"))) throw Error("Invalid compendium staging path.");
  await rm(packSources,{recursive:true,force:true});
}
for (const folder of ["styles","templates"]) await cp(resolve(root,"src",folder),resolve(root,"dist",folder),{recursive:true});
await copyFile(resolve(root, "module.json"), resolve(root, "dist/module.json"));
await copyFile(resolve(root, "CREDITS.txt"), resolve(root, "dist/CREDITS.txt"));
