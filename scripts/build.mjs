import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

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
for (const folder of ["styles","templates"]) await cp(resolve(root,"src",folder),resolve(root,"dist",folder),{recursive:true});
await copyFile(resolve(root, "module.json"), resolve(root, "dist/module.json"));
await copyFile(resolve(root, "CREDITS.txt"), resolve(root, "dist/CREDITS.txt"));
