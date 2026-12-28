import {registerRunIndex} from "./run-index.js";
import { registerNetworkMusic } from "./network-music.js";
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
import { importLegacyProgramArtwork, registerReferenceSettings } from "./reference-settings.js";
import { registerBackgroundSettings } from "./background-settings.js";
import { refreshBackgroundChoices } from "./architecture-editor.js";
import { registerSceneRebuilds } from "./architecture-scene.js";
import { registerObjectCatalog } from "./architecture-catalog.js";
import { registerArchitectureSheet } from "./architecture-entry.js";
import { registerInterface } from "./interface.js";
import { registerNetSheetActions } from "./obstacle.js";
import { runnersFor, getCombatContext, getAvatarCombatant, getDeviceAttack, hasDeviceControl, getQuickhackAction, spendQuickhackAction, getNetActionReadout, linksFor, migratePublicViews, registerNetMovementRestriction, registerRun, netDamageAction, respondToNetAttack, runActivity, runCommand, visibleToPlayers } from "./run.js";
import {withReplacedDeviceLinks} from "./device-links.js";
import {onGMQueue} from "./run-channel.js";
import {spectatorSight} from "./run-party.js";
import { MODULE_ID } from "./run-channel.js";
import { registerBlackICE } from "./black-ice.js";
import { ensureBundledNetActors } from "./bundled-net-actors.js";
import {blackIceActorSource} from "./native-net.js";

declare global {
  interface SettingConfig {
    "pneuma-nettools.iconColor": string | null;
  }
}

function applyHudIconColor(color: string | null) {
  document.documentElement.style.setProperty("--pneuma-nettools-hud-icon-color", color || "");
}

Hooks.once("init", () => {
  const iconColorField = new foundry.data.fields.ColorField();
  game.settings!.register<typeof iconColorField, typeof MODULE_ID, "iconColor">(MODULE_ID, "iconColor", {
    name: "NET Tools HUD icon color",
    hint: "Set the icon color for NET Tools actions on the token HUD.",
    scope: "world", config: true, type: iconColorField, default: "#64f1df",
    onChange: applyHudIconColor,
  });
  // RED has already applied passive and default-on bonuses when it asks for
  // situational modifiers. Override only the inherited initiative dialog.
  // Both modules can be enabled together or used independently.
  void import(foundry.utils.getRoute("systems/cyberpunk-red-core/modules/rolls/cpr-rolls.js")).then(({CPRInitiative})=>{
    const proto=CPRInitiative?.prototype;
    if (proto && !Object.hasOwn(proto,"handleRollDialog"))
      Object.defineProperty(proto,"handleRollDialog",{configurable:true,writable:true,value:async()=>true});
  }).catch(error=>console.error("Automatic initiative unavailable",error));
  const module = game.modules?.get(MODULE_ID);
  if (module) Object.assign(module, {api: {deckHardened,netArchScanner:netArchScannerApi(), getCombatContext, getAvatarCombatant, getDeviceAttack, hasDeviceControl, withReplacedDeviceLinks, withDeviceControlTransaction:(apply:()=>Promise<void>)=>onGMQueue(apply), getQuickhackAction, spendQuickhackAction, getNetActionReadout, claimsTokenHud}});
  registerRunIndex();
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
  registerNetworkMusic();
  registerNetFloorDisplay();
  registerRezIndicators();
  registerNetSheetActions((actor, token, event, control) => {
    const match=game.scenes?.contents.flatMap(scene=>runnersFor(scene).filter(run=>run.userId===game.user?.id)
      .map(run=>({scene,run}))).find(({scene,run})=>{
        const avatar=scene.tokens.get(run.avatarId);
        if (token) return token.uuid===run.bodyUuid || token.uuid===avatar?.uuid;
        const body=game.scenes?.find(s=>s.uuid===linksFor(scene)?.meatspaceSceneUuid)?.tokens.find(t=>t.uuid===run.bodyUuid);
        return actor.uuid===body?.actor?.uuid || actor.uuid===avatar?.actor?.uuid;
      });
    const program=control.dataset.programId;
    const execution=control.dataset.executionType;
    if (!match) {
      const item=program && actor.items.get(program);
      if (execution!=="rez" || !item || !blackIceActorSource(item)) return false;
      ui.notifications?.warn("Jack In before rezzing "+item.name+" from the NET Tools compendium.");
      return true;
    }
    const {scene,run}=match;
    const task=async()=>{
      if (control.dataset.interfaceAbility==="backdoor") return runCommand(scene,"backdoor",undefined,undefined,event,run.id);
      if (execution==="rez" || execution==="derez")
        return runActivity(scene,{id:execution==="rez" ? "activate-program" : "deactivate-program",program},run.id);
      const targets=Array.from(game.user?.targets ?? []).filter(candidate=>candidate.document.parent?.id===scene.id);
      if (targets.length!==1) throw Error("Target one token on the NET scene or right-click a NET target.");
      return runActivity(scene,{id:program ? "activate-program" : "zap",program,target:targets[0]!.id},run.id);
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
    const doc = this.document;
    if (!doc.parent || !game.user || game.user.isGM) return native.call(this);
    const sight=spectatorSight(doc,game.user);
    return sight===undefined ? native.call(this) : sight && !this.isPreview && visibleToPlayers(doc.parent);
  };
});

const migrateViews = () => { void migratePublicViews().catch(error=>ui.notifications?.error(String(error))); };
Hooks.once("ready", migrateViews);
Hooks.once("ready", () => applyHudIconColor(game.settings!.get(MODULE_ID, "iconColor")));
Hooks.on("userConnected",user=>{if(user.isGM) migrateViews();});

Hooks.once("ready",()=>void readyNetArchScanner().catch(error=>ui.notifications?.error(String(error))));
const provisionNetActors = () => void ensureBundledNetActors().catch(error => ui.notifications?.error(String(error)));
Hooks.once("ready", provisionNetActors);
Hooks.on("userConnected", user => { if (user.isGM) provisionNetActors(); });
const migrateProgramArtwork = () => void importLegacyProgramArtwork().catch(error=>ui.notifications?.error(String(error)));
Hooks.once("ready", migrateProgramArtwork);
