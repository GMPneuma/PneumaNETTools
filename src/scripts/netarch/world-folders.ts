import {MODULE_ID} from "./constants.js";

export const WORLD_FOLDERS = {
  root: "NETTools",
  netarchAPs:"Access Points",
  blackIce:"BlackICE",
  blanks:"Blanks",
  cameras:"Cameras",
  demon:"Demon",
  netObjects:"NetObjects",
  programs:"Programs",
} as const;
export type WorldFolderType = "Actor" | "Scene" | "Item" | "JournalEntry" | "RollTable" | "Playlist";
const pending = new Map<string, Promise<Folder>>();

export function findNETToolsFolder(type: WorldFolderType, child?: string): Folder | undefined {
  const parent = child ? findNETToolsFolder(type) : undefined;
  if (child && !parent) return undefined;
  const identity = child ?? "root";
  return game.folders?.find(folder => folder.type === type
    && (folder.folder?.id ?? null) === (parent?.id ?? null)
    && (foundry.utils.getProperty(folder, `flags.${MODULE_ID}.NETToolsFolder`) === identity
      || folder.name === (child ?? WORLD_FOLDERS.root)));
}

/** Foundry requires a separate same-named root for each document type. */
export async function ensureNETToolsFolder(type: WorldFolderType, child?: string): Promise<Folder> {
  if (!game.user?.isGM) throw new Error("Only a GM can create NETTools folders.");
  if (child?.includes("/") || child?.includes("\\")) throw new Error("Use a single child folder name.");
  const key = `${type}:${child ?? ""}`;
  const existingTask = pending.get(key);
  if (existingTask) return existingTask;
  const task = (async () => {
    const parent = child ? await ensureNETToolsFolder(type) : undefined;
    const name = child ?? WORLD_FOLDERS.root;
    const existing = findNETToolsFolder(type, child);
    if (existing) return existing;
    const created = await Folder.create({name, type, folder: parent?.id ?? null, sorting: "a",
      flags: {[MODULE_ID]: {NETToolsFolder: child ?? "root"}}} as Folder.CreateData);
    if (!created) throw new Error(`Could not create NETTools/${name}.`);
    return created;
  })();
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}
