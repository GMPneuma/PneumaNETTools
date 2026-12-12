import { runnersFor } from "./run-party.js";
import { MODULE_ID, onGMQueue } from "./run-channel.js";

const flagPath = "flags." + MODULE_ID + ".meatspaceBlind";
const removePath = "flags." + MODULE_ID + ".-=meatspaceBlind";
const read = (document: object, path: string) => foundry.utils.getProperty(document,path);

function matchesItem(item: Item, name: string, source: string) {
  return read(item,"_stats.compendiumSource") === source || item.name?.trim().toLowerCase() === name;
}

export function hasVirtuality(actor: Actor) {
  const goggles = actor.items.some(item => String(item.type) === "gear" &&
    matchesItem(item,"virtuality goggles","Compendium.cyberpunk-red-core.core_gear.Item.ECoCsPyfIEBCSggM") &&
    Number(read(item,"system.amount") ?? 1) > 0);
  if (goggles) return true;
  const eyes = new Set<string>();
  for (const item of actor.items) {
    if (String(item.type) !== "cyberware" || !matchesItem(item,"virtuality","Compendium.cyberpunk-red-core.core_cyberware.Item.Ie6Wzt8dwpdQ516v") ||
        !read(item,"system.isInstalledInActor")) continue;
    const installedIn = read(item,"system.installedIn") as string[] | undefined;
    const eyeId = installedIn?.[0];
    const eye = eyeId && actor.items.get(eyeId);
    if (eye && String(eye.type) === "cyberware" && read(eye,"system.type") === "cyberEye" && read(eye,"system.isFoundational")) eyes.add(eyeId);
  }
  return eyes.size >= 2;
}

function blindRunId(token: TokenDocument) {
  const flag = read(token,flagPath) as {runId: string; bodyUuid: string} | undefined;
  return flag?.bodyUuid === token.uuid ? flag?.runId : undefined;
}

export async function applyMeatspaceBlindness(token: TokenDocument, runId: string) {
  await token.update({[flagPath]:{runId,bodyUuid:token.uuid}});
  if (blindRunId(token) !== runId) throw Error("Could not apply blindness to the runner's meatspace token.");
}

export async function clearMeatspaceBlindness(token: TokenDocument, runId: string) {
  if (blindRunId(token) !== runId) return;
  await token.update({[removePath]:null});
  if (blindRunId(token) === runId) throw Error("Could not clear blindness from the runner's meatspace token.");
}

export function registerMeatspaceBlindness() {
  let grayscale: PIXI.Filter | undefined;

  function refreshArtwork(token: Token) {
    const mesh = token.mesh;
    if (!mesh) return;
    const filters = mesh.filters ?? [];
    if (blindRunId(token.document)) {
      if (!grayscale) {
        const filter = new PIXI.filters.ColorMatrixFilter();
        filter.desaturate();
        grayscale = filter;
      }
      if (!filters.includes(grayscale)) mesh.filters = [...filters,grayscale];
    } else if (grayscale && filters.includes(grayscale)) {
      const remaining = filters.filter(filter => filter !== grayscale);
      mesh.filters = remaining.length ? remaining : null;
    }
  }

  Hooks.on("drawToken", refreshArtwork);
  Hooks.on("refreshToken", refreshArtwork);

  // Actor effects would also reach the linked NET avatar and any other linked tokens.
  const documents = CONFIG.Token.documentClass.prototype;
  const hasStatusEffect = documents.hasStatusEffect;
  documents.hasStatusEffect = function(statusId: string) {
    return (statusId === CONFIG.specialStatusEffects.BLIND && !!blindRunId(this)) || hasStatusEffect.call(this,statusId);
  };

  type CanvasToken = Token & {
    effects: PIXI.Container;
    _getVisionBlindedStates(): {blind: boolean; burrow: boolean};
    _drawEffects(): Promise<void>;
    _drawEffect(src: string): Promise<PIXI.Sprite | undefined>;
  };
  const tokens = CONFIG.Token.objectClass.prototype as unknown as CanvasToken;
  const getVisionBlindedStates = tokens._getVisionBlindedStates;
  tokens._getVisionBlindedStates = function() {
    const states = getVisionBlindedStates.call(this);
    return blindRunId(this.document) ? {...states,blind:true} : states;
  };
  const drawEffects = tokens._drawEffects;
  tokens._drawEffects = async function() {
    await drawEffects.call(this);
    const blind = CONFIG.specialStatusEffects.BLIND;
    if (!blindRunId(this.document) || hasStatusEffect.call(this.document,blind)) return;
    const status = CONFIG.statusEffects.find(effect => effect.id === blind);
    const image = status?.img ?? status?.icon ?? "systems/cyberpunk-red-core/icons/compendium/status/blinded.svg";
    const icon = await this._drawEffect(image);
    if (icon) {
      icon.zIndex = this.actor?.temporaryEffects.length ?? 0;
      this.effects.addChild(icon);
      this.renderFlags.set({refreshEffects:true});
    }
  };

  Hooks.on("updateToken", (token,changes) => {
    if (!canvas?.ready || canvas.scene !== token.parent) return;
    const changed = [flagPath,removePath].some(path => Object.hasOwn(changes,path) || read(changes,path) !== undefined);
    if (!changed) return;
    if (token.object) {
      refreshArtwork(token.object);
      token.object.renderFlags.set({redrawEffects:true});
    }
    canvas.perception.update({initializeVision:true});
  });

  const clearOrphans = () => {
    if (!game.user?.isActiveGM) return;
    void onGMQueue(async () => {
      const scenes = game.scenes?.contents ?? [];
      const active = new Map(scenes.flatMap(scene => runnersFor(scene).map(run => [run.bodyUuid,run.id] as const)));
      for (const scene of scenes) {
        for (const token of scene.tokens) {
          const id = blindRunId(token);
          if (id && active.get(token.uuid) !== id) await clearMeatspaceBlindness(token,id);
        }
      }
    }).catch(console.error);
  };
  Hooks.once("ready", clearOrphans);
  Hooks.on("deleteScene", clearOrphans);
}
