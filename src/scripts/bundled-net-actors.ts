import { MODULE_ID } from "./netarch/constants.js";
import { ensureNETToolsFolder, WORLD_FOLDERS } from "./netarch/world-folders.js";

const actorFolders = [WORLD_FOLDERS.blackIce, WORLD_FOLDERS.blanks, WORLD_FOLDERS.cameras, WORLD_FOLDERS.demon,
  WORLD_FOLDERS.netObjects, WORLD_FOLDERS.programs] as const;

type BundledActor = {
  id: string;
  folder: typeof actorFolders[number];
  actor: Actor.CreateData;
};

let provisioning: Promise<void> | undefined;

export function bundledActorId(actor: Actor) {
  return actor.flags?.[MODULE_ID]?.bundledActor;
}

export async function ensureBundledNetActors() {
  if (!game.user?.isActiveGM) return;
  provisioning ??= provision().finally(() => { provisioning = undefined; });
  return provisioning;
}

async function provision() {
  const route = foundry.utils.getRoute("modules/" + MODULE_ID + "/assets/net-actors/actors.json");
  const response = await fetch(route);
  if (!response.ok) throw Error("Could not load the bundled NETTools actors.");
  const templates = await response.json() as BundledActor[];
  const existing = new Set(Array.from(game.actors ?? [], bundledActorId));
  for (const group of actorFolders) {
    const missing = templates.filter(template => template.folder === group && !existing.has(template.id));
    if (!missing.length || !game.user?.isActiveGM) continue;
    const folder = await ensureNETToolsFolder("Actor", group);
    if (!game.user?.isActiveGM) return;
    await Actor.createDocuments(missing.map(({id, actor}) => ({
      ...actor, folder: folder.id,
      ownership: {default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE},
      flags: {[MODULE_ID]: {bundledActor: id}},
    })));
  }
}
