import {registerEntryCards} from "./deck-actions.js";
import {registerRecovery} from "./deck-recovery.js";
import {registerGear,deckHardened} from "./deck-gear.js";
import {netArchScannerApi, registerNetArchScanner, readyNetArchScanner} from "./netarch/main.js";
import { registerRezIndicators } from "./rez-indicators.js";
import { registerMeatspaceBlindness } from "./meatspace-blindness.js";
import { registerMeatspaceBackgroundEffect } from "./meatspace-background-effect.js";
import { registerNetEffects } from "./net-effects.js";
import { registerNetExchanges } from "./net-exchange.js";
import { registerPathfinder } from "./pathfinder.js";
import { registerNetFloorDisplay, registerNetObjectDetection } from "./net-floor-display.js";
import { registerNetHud } from "./net-hud.js";
import { claimsTokenHud, configureNetTokenControls, registerNetContext } from "./net-context.js";
import { registerReferenceSettings } from "./reference-settings.js";
import { registerBackgroundSettings } from "./background-settings.js";
import { refreshBackgroundChoices } from "./architecture-editor.js";
import { registerSceneRebuilds } from "./architecture-scene.js";
import { registerObjectCatalog } from "./architecture-catalog.js";
import { registerArchitectureSheet } from "./architecture-entry.js";
import { registerInterface } from "./interface.js";
import { registerNetSheetActions } from "./obstacle.js";
import { runnersFor, getCombatContext, getAvatarCombatant, getNetActionReadout, linksFor, migratePublicViews, registerNetMovementRestriction, registerRun, netDamageAction, respondToNetAttack, runActivity, runCommand, runFor, visibleToPlayers } from "./run.js";
import { MODULE_ID } from "./run-channel.js";
import { registerBlackICE } from "./black-ice.js";
import { ensureBundledNetActors } from "./bundled-net-actors.js";

Hooks.once("init", () => {
  const module = game.modules?.get(MODULE_ID);
  if (module) Object.assign(module, {api: {deckHardened,netArchScanner:netArchScannerApi(), getCombatContext, getAvatarCombatant, getNetActionReadout, claimsTokenHud}});
  registerNetArchScanner();
  registerEntryCards();
  registerGear();
  registerRecovery();
  registerReferenceSettings();
  registerObjectCatalog();
  registerBackgroundSettings(refreshBackgroundChoices);
  registerArchitectureSheet();
  registerRun();
  registerBlackICE();
  registerNetMovementRestriction();
  registerNetExchanges(respondToNetAttack,netDamageAction);
  registerPathfinder();
  registerSceneRebuilds();
  registerInterface();
  registerNetContext();
  registerNetHud();
  registerNetFloorDisplay();
  registerRezIndicators();
  registerNetSheetActions((actor, token, event, control) => {
    const scene = game.scenes?.find(candidate => {
      const run = runFor(candidate);
      if (!run || run.userId !== game.user?.id) return false;
      const body = game.scenes?.find(s => s.uuid === linksFor(candidate)?.meatspaceSceneUuid)?.tokens.find(t => t.uuid === run.bodyUuid);
      const avatar = candidate.tokens.get(run.avatarId);
      if (token) return token.uuid === body?.uuid || token.uuid === avatar?.uuid;
      return actor.uuid === body?.actor?.uuid || actor.uuid === avatar?.actor?.uuid;
    });
    if (!scene) return false;
    const task=async()=>{
      if (control.dataset.interfaceAbility==="backdoor") return runCommand(scene,"backdoor",undefined,undefined,event);
      const program=control.dataset.programId;
      const execution=control.dataset.executionType;
      if (execution==="rez" || execution==="derez")
        return runActivity(scene,{id:execution==="rez" ? "activate-program" : "deactivate-program",program});
      const targets=Array.from(game.user?.targets ?? []).filter(candidate=>candidate.document.parent?.id===scene.id);
      if (targets.length!==1) throw Error("Target one token on the NET scene or right-click a NET target.");
      return runActivity(scene,{id:program ? "activate-program" : "zap",program,target:targets[0]!.id});
    };
    void task().catch(error=>ui.notifications?.error(String(error.message ?? error)));
    return true;
  });
});

Hooks.once("setup", () => {
  configureNetTokenControls();
  registerNetEffects();
  registerMeatspaceBlindness();
  registerMeatspaceBackgroundEffect();
  registerNetObjectDetection();
  // A registered spectator shares only the runner avatar's wall-limited sight.
  const tokens = CONFIG.Token.objectClass.prototype as unknown as {_isVisionSource(this: Token): boolean};
  const native = tokens._isVisionSource;
  tokens._isVisionSource = function(this: Token) {
    if (native.call(this)) return true;
    const doc = this.document;
    if (!doc.parent || !game.user || game.user.isGM || doc.hidden || !doc.sight.enabled || this.isPreview) return false;
    const run = runFor(doc.parent);
    return !!run && runnersFor(doc.parent).some(member=>member.avatarId===doc.id) && visibleToPlayers(doc.parent) && run.watchers.includes(game.user.id!);
  };
});

// Return participants still viewing the NET canvas when a GM ends or rebuilds the run.
const returnScenes = new Map<string,string>();
function remember(scene: Scene) {
  const id = scene.id!, run = runFor(scene), user = game.user;
  if (!user || user.isGM) return;
  const meatspace = linksFor(scene)?.meatspaceSceneUuid;
  const previous = returnScenes.get(id);
  if (meatspace && run && (run.userId === user.id || (visibleToPlayers(scene) && run.watchers.includes(user.id!)))) {
    returnScenes.set(id,meatspace);
  } else if (previous || (meatspace && visibleToPlayers(scene) && canvas?.scene?.id === id)) {
    returnScenes.delete(id);
    if (canvas?.scene?.id === id) {
      const physical = game.scenes?.find(entry=>entry.uuid === (previous ?? meatspace) && entry.visible);
      const target = physical ?? game.scenes?.active;
      if (target && target.id !== id) void target.view();
    }
  }
}
const migrateViews = () => { void migratePublicViews().catch(error=>ui.notifications?.error(String(error))); };
Hooks.once("ready", migrateViews);
Hooks.on("userConnected", migrateViews);
Hooks.once("ready", () => { for (const scene of game.scenes ?? []) remember(scene); });
Hooks.on("updateScene", remember);

Hooks.once("ready",()=>void readyNetArchScanner().catch(error=>ui.notifications?.error(String(error))));
const provisionNetActors = () => void ensureBundledNetActors().catch(error => ui.notifications?.error(String(error)));
Hooks.once("ready", provisionNetActors);
Hooks.on("userConnected", user => { if (user.isGM) provisionNetActors(); });
