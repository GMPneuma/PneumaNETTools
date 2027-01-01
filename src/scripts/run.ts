import {activeScenes,tokenScenes,combatScenes} from "./run-index.js";
import {saveChecked} from "./persistence.js";
import {saveControls} from "./control-ownership.js";
import {offerEntry,expireEntry,takeEntry,swapPrograms} from "./deck-actions.js";
import {finishGear} from "./deck-recovery.js";
import {currentDeck,gear,protectedExit,deckDisabled} from "./deck-gear.js";
import {changesSeatFields} from "./netarch/changed-fields.js";
import {isAP} from "./netarch/model.js";
import {cardDamage, markDamageApplying, rollCardDamage} from "./net-damage.js";
import {confirmAction} from "./confirmation.js";
import {atRoot,progressVirus,registerVirusTurns,requestVirus,roundKey} from "./virus.js";
import {outsideAccessRange,revealedArchitectures} from "./access.js";
import { demonRun, demonId, dormantPath, dormantShared, memberOf, nodeTurn, ownerActorIds, isResidentToken, residentTokens, partyFor, runnersFor, sessionUpdate, type NetRun } from "./run-party.js";
import { applyMeatspaceBlindness, clearMeatspaceBlindness, hasVirtuality } from "./meatspace-blindness.js";
import { adjustedActions, netRestricted } from "./net-effects.js";
import { finishExchange } from "./net-exchange.js";
import { activeProgram, changeProgram, installedPrograms, nativeProgramClass, promptInterfaceRoll, rollInterfaceAbility } from "./native-net.js";
import { controlDeviceUuidSync, revealPathfinder } from "./net-session.js";
import { activityNeedsRoll, adjacentRooms, avatarRoom, enteredNetFloors, floorPasswords, freshState, hasNetPassages, linkedDeviceNodes, mapFor, netMoveBlock, netPassage, netRevealUpdate, passageMovementUpdates, planActivity, portalPassage, revealedNetFloors, roomAt, tileFloor, tokenRoom, trappedByPortal } from "./net-session.js";
import {activePossessions,expireSwarm,netRunnerActor,portalOpen,programPossessed,settlePossessions} from "./progmas.js";
import { netRollOptions, withNetLuck, rollNetInitiative } from "./net-roll.js";
import {automaticDemon, demonInitiativeBase, enlistBody, enlistNetDemons, preserveInitiativeTurn} from "./jack-initiative.js";
import { isStealthed, netBonus, postStealthCheck, stealthEntry } from "./net-stealth.js";
import { checkSpawnedIce, directIce, nextExitHit, applyExitDamage, beginRegularNetInitiative, cancelIceStealth, enterIceFloor, iceFloorMovementPending, pendingIce, pursuingIce, recheckIceFloor, releaseIce, resolveIceCheck, resumeIceInitiative, unsafeIceExit } from "./black-ice.js";
import { architectureDiscovered, combatMatchesMeatspace, entryAllowed, availableAccessPoints, interfaceActions as limitFor, linksFor, meatspaceCombat, physicalScene, requiresAccessPoint, stealthNetrunningAllowed } from "./access.js";
import { obstacleEntry, passwordInfo, prepareObstacle, releaseObstacle, setObstacleOpen } from "./obstacle.js";
import { MODULE_ID, onGMQueue, sceneResources, registerCommands, sendCommand, type Command } from "./run-channel.js";
import { meatspaceBackground, meatspaceBackgroundFlag, meatspaceBackgroundSource } from "./architecture-backgrounds.js";
import { buildLayout, builtLayout, readArchitecture } from "./architecture-model.js";
export { availableAccessPoints, linksFor } from "./access.js";

declare module "fvtt-types/configuration" {
  namespace Hooks {
    interface HookConfig {
      preMoveToken:(token:TokenDocument,movement:Readonly<TokenDocument.MovementOperation>)=>boolean|void;
    }
  }
}

declare global {
  interface FlagConfig {
    Token: {"pneuma-nettools": Partial<import("./netarch/data.js").APData> & {runId?: string; bodyUuid?: string; visitedFloors?: string[]; stealthUserId?:string; typhoidMary?:boolean}};
  }
}

const path = "flags." + MODULE_ID;
const runPath = path + ".run";
const ledgerPath = path + ".actions";
const initiativePath = path + ".iceInitiativePending";
const pendingIceMessage = "Resolve the pending Black ICE check first.";

export type {NetRun} from "./run-party.js";
export {runnersFor} from "./run-party.js";
export function runFor(scene: Scene,runId?:string): NetRun | null {
  const members=runnersFor(scene);
  if (runId!==undefined) return members.find(member=>member.id===runId) ?? null;
  if (!members.length) return null;
  const mine=members.filter(member=>member.userId===game.user?.id);
  const controlled=typeof canvas!=="undefined" ? canvas?.tokens?.controlled : undefined;
  const token=controlled?.length===1 ? controlled[0]?.document : undefined;
  const current=(member:NetRun)=>member.combatantId && activeCombat(scene,member.combatId)?.combatant?.id===member.combatantId;
  return (token && (game.user?.isGM ? members : mine).find(member=>member.bodyUuid===token.uuid || token.parent===scene && member.avatarId===token.id)) ??
    mine.find(current) ?? mine.find(member=>!member.resident) ?? mine[0] ?? members.find(current) ?? members[0]!;
}

export function getCombatContext(scene: Scene) {
  const links = linksFor(scene);
  if (!links) return undefined;
  const run = runFor(scene);
  let combat = run?.combatId ? game.combats?.get(run.combatId) : undefined;
  if (!run?.combatId) {
    try { combat = meatspaceCombat(scene,true); } catch { /* An ambiguous encounter is not displayed. */ }
  }
  const awaitingInitiative=combat && !combat.started && (!run?.combatId || foundry.utils.getProperty(combat,initiativePath));
  return {meatspaceSceneUuid:links.meatspaceSceneUuid,combatId:run?.combatId ?? combat?.id ?? null,
    ...(awaitingInitiative ? {awaitingInitiative:true} : {})};
}

type AdminAction = "allowEntry" | "blockEntry" | "requireAP" | "allowDirectEntry" | "linkHere" | "publish" | "hide" | "unlink" | "deleteArch";

async function admin(scene: Scene, action: AdminAction, local: () => Promise<void>, details: Pick<Command,"architectureUuid" | "endRun"> = {}) {
  if (!game.user?.isGM) throw Error("Only a GM can manage NET scenes.");
  if (game.user.isActiveGM) return onGMQueue(local,["linkHere","deleteArch","unlink"].includes(action) ? undefined : sceneResources(scene));
  await sendCommand({action, sceneId:scene.id!, runId:null, turnKey:"", total:null, bodyUuid:null, accessPointUuid:null,
    ...details});
}

export function setJackInAllowed(scene:Scene,allow:boolean) {
  return admin(scene,allow ? "allowEntry" : "blockEntry",()=>setEntry(scene,allow));
}

export function setAccessPointRequired(scene: Scene, required: boolean) {
  return admin(scene,required ? "requireAP" : "allowDirectEntry",()=>setEntryRequirement(scene,required));
}

async function setEntryRequirement(scene: Scene, required: boolean) {
  if (!linksFor(scene)) throw Error("Choose a linked NET architecture.");
  await scene.update({[path + ".requireAccessPoint"]:required});
}

async function setEntry(scene:Scene,allow:boolean) {
  if (!linksFor(scene)) throw Error("Choose a linked NET architecture.");
  await scene.update({[path+".allowJackIn"]:allow});
}

export function linkArchitectureHere(meatspace: Scene, architecture: Item) {
  return admin(meatspace, "linkHere", () => linkHere(meatspace,architecture), {architectureUuid:architecture.uuid});
}

export async function createNetArch(meatspace: Scene, netArchName?: string) {
  if (!game.user?.isGM) throw Error("Only a GM can manage NET scenes.");
  if (game.user.isActiveGM) return onGMQueue(()=>createHere(meatspace,netArchName));
  const uuid=await sendCommand({action:"createHere",sceneId:meatspace.id!,netArchName,
    runId:null,turnKey:"",total:null,bodyUuid:null,accessPointUuid:null});
  if (!uuid) throw Error("The GM did not return the new NetArch.");
  return uuid;
}

export function suggestedNetArchName(meatspace: Scene) {
  const prefix = meatspace.name + "-NetArch(";
  let highest = 0;
  for (const doc of [...(game.items ?? []), ...(game.scenes ?? [])]) {
    if (!doc.name.startsWith(prefix)) continue;
    const suffix = doc.name.slice(prefix.length);
    if (/^[0-9]+\)$/.test(suffix)) highest = Math.max(highest, Number(suffix.slice(0,-1)));
  }
  if (!Number.isSafeInteger(highest + 1)) throw Error("The next NetArch number is too large.");
  return prefix + (highest + 1) + ")";
}

async function createHere(meatspace: Scene, netArchName?: string) {
  if (linksFor(meatspace) || foundry.utils.getProperty(meatspace,path+".sourceArchitecture"))
    throw Error("Choose a meatspace scene for the new NetArch.");

  const name = netArchName === undefined ? suggestedNetArchName(meatspace) : typeof netArchName === "string" ? netArchName.trim() : "";
  if (!name) throw Error("Enter a name for the NetArch.");
  const {createArchitectureScene} = await import("./architecture-scene.js");
  const item = await Item.create({name,type:"netarch",system:{floors:[]}} as unknown as Item.CreateData);
  if (!item) throw Error("The NetArch item could not be created.");
  let net: Scene | undefined;
  try {
    net = await createArchitectureScene(item,meatspace);
    await link(net,item,meatspace);
  } catch (error) {
    if (net) await net.delete();
    await item.delete();
    throw error;
  }
  return item.uuid;
}

async function linkHere(meatspace: Scene, architecture: Item) {
  if (String(architecture.type) !== "netarch" || linksFor(meatspace) || foundry.utils.getProperty(meatspace,path+".sourceArchitecture"))
    throw Error("Open the meatspace scene to add an architecture.");
  const existing = game.scenes?.filter(net=>linksFor(net)?.architectureUuid === architecture.uuid) ?? [];
  if (existing.length === 1 && linksFor(existing[0]!)?.meatspaceSceneUuid === meatspace.uuid) return;
  if (existing.length) throw Error("This architecture is already linked. Clear its existing link before moving it.");
  const {architectureScenes,createArchitectureScene} = await import("./architecture-scene.js");
  const maps = architectureScenes(architecture);
  if (maps.includes(meatspace)) throw Error("Open the meatspace scene to add this architecture.");
  if (maps.length > 1) throw Error("Several NET maps represent this architecture. Resolve the duplicate maps before linking the architecture.");
  const net = maps[0] ?? await createArchitectureScene(architecture,meatspace);
  await link(net,architecture,meatspace);
}

async function link(scene: Scene, architecture: Item, meatspace: Scene) {
  if (!game.user?.isGM) throw Error("Only a GM can configure NET scenes.");
  if (entryRun(scene)) throw Error("End the current run before changing scene links.");
  if (String(architecture.type) !== "netarch" || scene.id === meatspace.id || linksFor(meatspace) ||
      game.scenes?.some(candidate=>linksFor(candidate)?.meatspaceSceneUuid === scene.uuid))
    throw Error("Choose a NET Architecture item and a separate meatspace scene.");
  if (game.scenes?.some(candidate => candidate.id !== scene.id && linksFor(candidate)?.architectureUuid === architecture.uuid))
    throw Error("This architecture is already linked. Clear its existing link before assigning another NET scene.");
  const changed = linksFor(scene)?.architectureUuid !== architecture.uuid || linksFor(scene)?.meatspaceSceneUuid !== meatspace.uuid;
  const idle=changed && runFor(scene);
  if (idle) await closeRun(scene,idle);
  await prepareObstacle(scene, architecture);
  const draft=readArchitecture(architecture);
  const layout=builtLayout(scene,architecture.uuid);
  const choice = changed ? draft.background : undefined;
  const source = meatspaceBackgroundSource(choice,meatspace);
  await scene.update({...(changed ? visibilityChanges(scene,false) : {}),
    [path+".ownerActorIds"]:layout?.ownerActorIds ?? draft.ownerActorIds,
    ...(!layout && foundry.utils.getProperty(scene,path+".runMap") ? {[path+".builtLayout"]:buildLayout(architecture.uuid,draft)} : {}),
    ...(choice?.id===meatspaceBackground.id ? {background:{src:source ?? choice.src},[meatspaceBackgroundFlag]:source} : {}),
    [path + ".links"]: {architectureUuid: architecture.uuid, meatspaceSceneUuid: meatspace.uuid}}, {autoReposition:false});
}

export function clearLinks(scene: Scene, endRun = false) {
  return admin(scene, "unlink", () => unlink(scene,endRun), {endRun});
}

async function unlink(scene: Scene, endRun: boolean) {
  if (!game.user?.isGM) throw Error("Only a GM can manage NET scenes.");
  const run = runFor(scene);
  if (run) {
    if (!endRun && entryRun(scene)) throw Error("Netrunners are jacked in. Click Unlink again to confirm that they should be jacked out.");
    await closeRun(scene,run);
  }
  await releaseObstacle(scene);
  const generated = foundry.utils.getProperty(scene,path+".sourceArchitecture") === linksFor(scene)?.architectureUuid;
  await scene.update({...visibilityChanges(scene,false), [path + ".-=links"]: null, [path + ".-=requireAccessPoint"]: null,
    ...(generated ? {} : {[path + ".sourceArchitecture"]: "", [path + ".-=builtRevision"]: null, [path + ".-=builtLayout"]: null})});
}

export function deleteNetArch(scene: Scene, architectureUuid: string) {
  return admin(scene,"deleteArch",()=>deleteArchitecture(scene,architectureUuid),{architectureUuid});
}

async function deleteArchitecture(scene: Scene, architectureUuid: string | undefined) {
  if (!game.user?.isGM) throw Error("Only a GM can manage NET scenes.");
  if (!architectureUuid || game.scenes?.get(scene.id!) !== scene || linksFor(scene)?.architectureUuid !== architectureUuid)
    throw Error("This NetArch link changed. Open NETTools and choose the linked architecture again.");
  if (game.scenes?.some(other=>other.id !== scene.id && linksFor(other)?.architectureUuid === architectureUuid))
    throw Error("This NetArch item is linked to another scene. Unlink the other scene first.");
  const item = await fromUuid(architectureUuid);
  if (item && (!(item instanceof Item) || String(item.type) !== "netarch" || item.compendium?.locked))
    throw Error("The linked NetArch item cannot be deleted.");

  const run = runFor(scene);
  if (run) await closeRun(scene,run);

  // Keep the source architecture recoverable if Foundry refuses to delete the map.
  await scene.delete();
  if (game.scenes?.get(scene.id!)) throw Error("The NET scene could not be deleted.");
  if (item instanceof Item) {
    await item.delete();
    if (await fromUuid(architectureUuid)) throw Error("The NET scene was deleted, but the NetArch item could not be deleted.");
  }
}

function bodyFor(scene: Scene, uuid: string | null) {
  const resident=uuid && scene.tokens.get(uuid.split(".").at(-1)!);
  if (resident && resident.uuid===uuid && isResidentToken(scene,resident)) return resident;
  if (!uuid) return;
  const token=physicalScene(scene)?.tokens.get(uuid.split(".").at(-1)!);
  return token?.uuid===uuid ? token : undefined;
}

export function getAvatarCombatant(token: TokenDocument): Combatant | undefined {
  const scene = token.parent;
  const run = scene && runnersFor(scene).find(member=>member.avatarId===token.id);
  if (!scene || !run?.combatantId || token.id !== run.avatarId || runAvatar(scene,run)!==token) return;
  const row = activeCombat(scene, run.combatId)?.combatants.get(run.combatantId);
  return row?.token?.uuid === run.bodyUuid ? row : undefined;
}

type Budget = {round: number; spent: number; bonus?: number; bonusTurn?: string; programs?: string[]};
function budget(row: Combatant) {
  return foundry.utils.getProperty(row, ledgerPath) as Budget | undefined;
}

function activeCombat(scene: Scene, id: string | null) {
  const combat = id ? game.combats?.get(id) : undefined;
  const physical=physicalScene(scene);
  return physical && combat?.started && combat.active && combatMatchesMeatspace(combat,physical) ? combat : undefined;
}

function floorChangeBlock(scene:Scene,run:NetRun,floorId?:string) {
  if (run.exiting) return "Unsafe Jack Out in progress.";
  const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  if (combat && !combat.started && foundry.utils.getProperty(combat,initiativePath))
    return "Wait for initiative before changing NET floors.";
  if (run.session?.exchange) return "Resolve the pending NET attack before changing floors.";
  if (iceFloorMovementPending(scene,run,floorId)) return pendingIceMessage;
  if (!run.combatId) return;
  const encounter=activeCombat(scene,run.combatId);
  if (!encounter) return "The linked encounter ended. Jack out before starting another run.";
  if (!run.combatantId || encounter.combatant?.id!==run.combatantId) return "Wait for the runner's turn.";
}

export function turnKey(combat: Combat | undefined) {
  return combat ? [combat.id, combat.round, combat.turn, combat.combatant?.id].join("/") : "";
}

function turnBudget(combat:Combat, row:Combatant, actor:Actor | null | undefined) {
  const ledger=budget(row);
  const round=combat.round ?? 0;
  const spent=ledger?.round===round ? ledger.spent : 0;
  const bonusTurn=turnKey(combat);
  const bonus=ledger?.bonusTurn===bonusTurn ? ledger.bonus ?? 0 : 0;
  const rankActions=String(actor?.type)==="demon" ? Number(foundry.utils.getProperty(actor!,"system.stats.actions")) : limitFor(actor);
  const base=Number.isSafeInteger(rankActions) && rankActions>0 ? rankActions+(String(actor?.type)==="demon" ? 0 : gear(actor,"hummingbird")) : 0;
  const programs=ledger?.round===round ? ledger.programs ?? [] : [];
  return {round,spent,bonus,bonusTurn,programs,base,total:base ? adjustedActions(actor,combat,row,base+bonus) : 0};
}

const programRoundMessage = "This program copy has already been activated this round.";

export function programActivationBlock(scene:Scene, run:NetRun, programId:string) {
  const combat=activeCombat(scene,run.combatId);
  const row=combat && runnerCombatant(combat,run);
  const ledger=row && budget(row);
  if (ledger && ledger.round===combat?.round && ledger.programs?.includes(programId)) return programRoundMessage;
}

function actionBudget(scene:Scene, run=runFor(scene)) {
  if (!run) return {remaining:0,label:"No active NET run",text:"—",available:false};
  if (!run.combatId) return {remaining:Infinity,label:"NET Actions · outside combat",text:"∞",available:true};
  const encounter=game.combats?.get(run.combatId);
  if (encounter && !encounter.started && foundry.utils.getProperty(encounter,initiativePath))
    return {remaining:0,label:"NET Actions · waiting for initiative",text:"Initiative",available:false};
  const combat=activeCombat(scene,run.combatId);
  const row=run.combatantId ? combat?.combatants.get(run.combatantId) : undefined;
  if (!combat || !row) return {remaining:0,label:"NET Actions · encounter unavailable",text:"—",available:false};
  if (combat.combatant?.id!==row.id) return {remaining:0,label:"NET Actions · waiting for runner's turn",text:"Waiting",available:false};
  const {base,bonus,total,spent}=turnBudget(combat,row,bodyFor(scene,run.bodyUuid)?.actor ?? row.actor);
  if (!base) return {remaining:0,label:"NET Actions · Interface unavailable",text:"—",available:false};
  const remaining=Math.max(0,total-spent);
  const details=bonus ? " (+"+bonus+" bonus)" : "";
  return {remaining,label:"NET Actions · "+remaining+"/"+total+" remaining"+details,text:remaining+" / "+total,available:true};
}

export function remainingActions(scene:Scene,runId?:string) { return actionBudget(scene,runFor(scene,runId)).remaining; }
export function netActionLabel(scene:Scene, run=runFor(scene)) { return actionBudget(scene,run).label; }

export function getNetActionReadout(token:TokenDocument) {
  const scene=token.parent;
  const user=game.user;
  if(scene && user?.isGM && String(token.actor?.type)==="demon" && linksFor(scene)){
    const {run,combat,row,reason,remaining}=demonContext(token,user);
    const total=combat && row ? turnBudget(combat,row,token.actor).total : 0;
    const value=!combat?.started ? "∞" : !row ? "Initiative" : combat.combatant?.id!==row.id ? "Waiting" : remaining+" / "+total;
    return {text:"NET Actions "+value,value,docked:true,description:token.name+" · "+(reason ?? value+" NET Actions"),
      blocked:!!run.session?.exchange,empty:remaining<=0,virusReason:undefined};
  }
  const run=scene && runnersFor(scene).find(member=>member.avatarId===token.id);
  return scene && run ? getRunActionReadout(scene,run) : undefined;
}

export function getRunActionReadout(scene:Scene,run:NetRun) {
  const user=game.user;
  if (!user || (!user.isGM && run.userId!==user.id)) return;
  const {remaining,label,text,available}=actionBudget(scene,run);
  const blocked=!!run.exiting || pendingIce(scene,run) || !!run.session?.exchange;
  return {text:"NET Actions "+text,value:text,docked:true,description:blocked ? label+". Resolve the pending check first." : label,
    virusReason:run.virus ? !atRoot(scene,run,run.virus.root) ? "Return to Root to continue."
      : !available ? "Wait for your turn." : run.virus.dv && run.virus.lastRound===roundKey(activeCombat(scene,run.combatId))
      ? "Already attempted this round." : undefined : undefined,
    blocked,empty:available && remaining===0};
}

export function jackOutReason(scene: Scene,runId?:string) {
  const run = runFor(scene,runId);
  if (!run) return "";
  const actor=bodyFor(scene,run.bodyUuid)?.actor;
  if (!actor || !runAvatar(scene,run)) return "";
  if (run.exiting) return "Unsafe Jack Out in progress.";
  if (run.session?.exchange) return "Resolve the pending NET attack first.";
  if (pendingIce(scene,run)) return pendingIceMessage;
  if (netRestricted(actor,"restrictExit")) return "An active NET effect blocks safe jack-out.";
  const combat=activeCombat(scene,run.combatId);
  if (combat && runnerCombatant(combat,run) && actionBudget(scene,run).remaining <= 0)
    return "Wait for a turn with an available NET Action.";
  return "";
}

function runAvatar(scene: Scene, run: NetRun) {
  const avatar=scene.tokens.get(run.avatarId);
  if (run.resident) return avatar?.uuid===run.bodyUuid ? avatar : undefined;
  return avatar && foundry.utils.getProperty(avatar,path+".runId")===run.id ? avatar : undefined;
}

export function canDirectIce(scene:Scene,run:NetRun,item:Item){
  if(programPossessed(scene,run,item))return false;
  const combat=activeCombat(scene,run.combatId);
  return !combat || !!combat.combatant && runnerCombatant(combat,run)?.id===combat.combatant.id;
}

function runnerCombatant(combat: Combat, run: NetRun) {
  const row=run.combatantId ? combat.combatants.get(run.combatantId) : undefined;
  return row?.token?.uuid===run.bodyUuid ? row : undefined;
}

async function spend<T>(combat: Combat | undefined, row: Combatant | undefined, actor: Actor | null, apply: () => Promise<T>, cost = 1, programId?:string) {
  if (!combat) return apply();
  if (!row || combat.combatant?.id !== row.id) throw Error("Wait for the runner's turn.");
  const previous = structuredClone(budget(row));
  const turn=turnKey(combat);
  const {round,spent,bonus,bonusTurn,programs,total,base}=turnBudget(combat,row,actor);
  if (programId && programs.includes(programId)) throw Error(programRoundMessage);
  if (cost === 0 && !programId) return apply();
  if (!base) throw Error("Select a NET role with Interface.");
  if (spent + cost > total) throw Error("No NET Actions remain this turn.");
  const activations=programId ? [...programs,programId] : previous?.programs && programs;
  const reserved={round,spent:spent+cost,...(bonus ? {bonus,bonusTurn} : {}),...(activations ? {programs:activations} : {})};
  await saveChecked(row,{[ledgerPath]:reserved});
  const savedBudget=JSON.stringify(budget(row));
  try {
    if (turnKey(combat)!==turn || !combat.started || !combat.active || combat.combatants.get(row.id!)!==row)
      throw Error("The turn changed. Try the action on the current turn.");
    return await apply();
  } catch (error) {
    const current=budget(row);
    if (JSON.stringify(current)===savedBudget && combat.combatants.get(row.id!)===row)
      await saveChecked(row,previous ? {[ledgerPath]:{...(activations ? {programs:[]} : {}),...previous}} : {[path+".-=actions"]:null});
    throw error;
  }
}

// Preserve user-specific scene ownership and only undo permission this run actually granted.
function grant(scene: Scene, run: NetRun, user: User) {
  if (user.isGM || scene.testUserPermission(user, "OBSERVER")) return {};
  const previous = scene.ownership[user.id!] ?? null;
  run.grants.push({userId: user.id!, previous});
  return {["ownership." + user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER};
}

function revoke(scene: Scene, run: NetRun, only?: string) {
  const changes: Record<string, number | null> = {};
  for (const {userId, previous} of run.grants) {
    if (only && only !== userId || scene.ownership[userId] !== CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) continue;
    changes[previous === null ? "ownership.-=" + userId : "ownership." + userId] = previous;
  }
  run.grants = run.grants.filter(grant => only !== undefined && grant.userId !== only);
  return changes;
}

// Until v0.5.1 listing a scene also granted persistent Observer ownership.
function legacyVisibility(scene: Scene) {
  return foundry.utils.getProperty(scene,path+".visibility") as {previous:Record<string,number|null>} | undefined;
}
export function visibleToPlayers(scene: Scene) {
  return !!linksFor(scene) && (foundry.utils.getProperty(scene,path+".playerListed") === true || !!legacyVisibility(scene));
}

function visibilityChanges(scene: Scene, enable: boolean): Record<string, unknown> {
  const legacy = legacyVisibility(scene);
  if (!legacy && enable === visibleToPlayers(scene)) return {};
  const changes: Record<string, unknown> = {[path+".playerListed"]:enable};
  const run = foundry.utils.deepClone(runFor(scene));
  if (!legacy) {
    if (!enable && run?.watchers.length) {
      for (const watcher of run.watchers) Object.assign(changes,revoke(scene,run,watcher));
      run.watchers = [];
      changes[runPath+".watchers"] = run.watchers;
      changes[runPath+".grants"] = run.grants;
    }
    return changes;
  }

  // Restore old public grants and retain temporary access for current participants.
  changes[path+".-=visibility"] = null;
  const observer = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
  const original: Record<string,number> = {...scene.ownership};
  const desired = {...original};
  for (const [key,prior] of Object.entries(legacy.previous)) {
    if (desired[key] !== observer) continue;
    if (prior === null) delete desired[key]; else desired[key] = prior;
  }
  if (run) {
    if (!enable) {
      for (const watcher of run.watchers) Object.assign(changes,revoke(scene,run,watcher));
      run.watchers = [];
    }
    for (const key of new Set([...runnersFor(scene).map(member=>member.userId),...run.watchers])) {
      if (!game.users?.get(key)?.isGM && (desired[key] ?? desired.default ?? 0) < observer) {
        run.grants.push({userId:key,previous:desired[key] ?? null});
        desired[key] = observer;
      }
    }
    changes[runPath+".watchers"] = run.watchers;
    changes[runPath+".grants"] = run.grants;
  }
  for (const key of new Set([...Object.keys(original),...Object.keys(desired)])) {
    if (desired[key] !== original[key]) changes["ownership."+(desired[key] === undefined ? "-=" : "")+key] = desired[key] ?? null;
  }
  return changes;
}

export async function migratePublicViews() {
  if (!game.user?.isActiveGM) return;
  for (const scene of game.scenes ?? []) {
    if (legacyVisibility(scene)) await onGMQueue(async()=>{
      if (legacyVisibility(scene)) await scene.update(visibilityChanges(scene,!!linksFor(scene)));
    },sceneResources(scene));
  }
}

async function setVisibility(scene: Scene, enable: boolean) {
  if (!linksFor(scene)) throw Error("Link this NET scene first.");
  const changes = visibilityChanges(scene,enable);
  if (Object.keys(changes).length) await scene.update(changes);
}
export function setPlayerVisibility(scene: Scene, enable: boolean) {
  return admin(scene, enable ? "publish" : "hide", () => setVisibility(scene,enable));
}

function verifyTurn(scene: Scene, run: NetRun | null, request: Command) {
  const combat = run ? activeCombat(scene, run.combatId) : meatspaceCombat(scene);
  if (turnKey(combat) !== request.turnKey) throw Error("The turn changed. Try the action on the current turn.");
  return combat;
}

// The resident's token is both body and avatar. Only the encounter membership
// is temporary, and it must never enter the generated defender baseline.
async function ownerMember(scene:Scene,token:TokenDocument,combat?:Combat,existing?:NetRun) {
  const id=existing?.id ?? foundry.utils.randomID();
  const current=combat?.combatant?.id;
  let row=combat?.combatants.find(candidate=>candidate.token?.uuid===token.uuid);
  let created=false;
  if (combat && !row) {
    [row]=await combat.createEmbeddedDocuments("Combatant",[{actorId:token.actorId,sceneId:scene.id,tokenId:token.id,
      flags:{[MODULE_ID]:{iceRunner:id,initiativeUser:game.user!.id}}}]);
    if (!row?.id) throw Error("Could not add the NetArch owner to initiative.");
    created=true;
  }
  const member={...(existing && memberOf(existing)),id,netOwner:true,resident:true,userId:existing?.userId ?? game.user!.id!,avatarId:token.id!,bodyUuid:token.uuid,
    combatId:combat?.id ?? null,combatantId:row?.id ?? null};
  const rollback=async()=>{
    if (created && combat && row?.id) await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
  };
  try {
    if (combat?.started && row && row.initiative==null) {
      await rollNetInitiative(combat,[row]);
      if (!Number.isFinite(row.initiative)) throw Error("The NetArch owner's initiative was not saved.");
    }
    if (combat) await preserveInitiativeTurn(combat,current);
    return {member,rollback};
  } catch (error) {
    await rollback();
    throw error;
  }
}

function startParty(scene:Scene,members:ReturnType<typeof memberOf>[],enteredFloors:string[]=[],grants:NetRun["grants"]=[]) {
  const shared=dormantShared(scene);
  return {
    ...(shared ? {[path+".-=demonShared"]:null} : {}),
    [runPath]:{members,...(shared ? {shared} : {}),opened:false,watchers:[],grants,enteredFloors,
      baseline:Array.from(scene.tokens).filter(doc=>foundry.utils.getProperty(doc,path+".generatedIce") || foundry.utils.getProperty(doc,path+".generatedDemon")).map(doc=>doc.toObject()),
      doors:Array.from(scene.walls).filter(doc=>doc.door && foundry.utils.getProperty(doc,path+".generated")).map(doc=>({_id:doc.id!,ds:doc.ds})),
      tiles:Array.from(scene.tiles).filter(doc=>foundry.utils.getProperty(doc,path+".generated")).map(doc=>({_id:doc.id!,hidden:doc.hidden}))},
  };
}

async function attachResident(token:TokenDocument) {
  const scene=token.parent;
  if (!scene || !linksFor(scene) || scene.tokens.get(token.id!)!==token || !isResidentToken(scene,token) || !token.actor || !limitFor(token.actor) || deckDisabled(token.actor)) return;
  if (!tokenRoom(scene,token) || alreadyConnected(token,true)) return;
  const party=partyFor(scene);
  const combatId=party?.members.find(member=>!member.netOwner && !member.exiting && member.combatId)?.combatId;
  const owner=await ownerMember(scene,token,combatId ? game.combats?.get(combatId) : undefined);
  try { await scene.update(party ? {[runPath+".members"]:[...party.members,owner.member]} : startParty(scene,[owner.member])); }
  catch (error) { await owner.rollback(); throw error; }
}

async function attachResidents(scene:Scene) {
  for (const token of residentTokens(scene)) await attachResident(token);
}

function entryRun(scene:Scene) {
  return runnersFor(scene).find(member=>!member.resident || member.combatId) ?? null;
}

function controllerFor(body:TokenDocument,requester:User) {
  if (!requester.isGM) return requester;
  const players=game.users?.filter(user=>!user.isGM && !!body.actor?.testUserPermission(user,"OWNER")) ?? [];
  const assigned=players.filter(user=>user.character?.id===body.actorId);
  if (assigned.length===1) return assigned[0]!;
  return players.length===1 ? players[0]! : requester;
}

// Use the physical runner's ledger even if a linked actor has another token.
// A resident defender or a spectator is not a jacked-in runner.
function quickhackRun(body:TokenDocument) {
  for (const scene of body.actorLink ? activeScenes() : tokenScenes(body.uuid)) {
    for (const run of runnersFor(scene)) {
      if (run.resident) continue;
      const connected = bodyFor(scene,run.bodyUuid);
      if (run.bodyUuid === body.uuid || (body.actorLink && body.actorId && connected?.actorLink && connected.actorId === body.actorId))
        return {scene,run,connected};
    }
  }
}

function quickhackContext(body:TokenDocument) {
  const match = quickhackRun(body);
  if (!match?.run.combatId) return;
  const {scene,run,connected} = match;
  const combat = activeCombat(scene,run.combatId);
  const turn = turnKey(combat);
  const key = JSON.stringify([scene.id,run.id,run.bodyUuid,turn]);
  const budget = actionBudget(scene,run);
  const reason = !canActForRunner(run,game.user,true) || !connected?.actor?.testUserPermission(game.user!, "OWNER")
    ? "Only the connected runner can take NET Actions."
    : !budget.available ? budget.label
    : budget.remaining <= 0 ? "No NET Actions remain this turn."
    : run.exiting || run.session?.exchange || pendingIce(scene,run) ? "Resolve the pending NET action first."
    : deckDisabled(connected.actor) ? "The cyberdeck is disabled." : undefined;
  return {scene,run,turn,key,reason};
}

export function getQuickhackAction(body:TokenDocument) {
  const context = quickhackContext(body);
  if (context) return {key:context.key,reason:context.reason};
}

export async function spendQuickhackAction(body:TokenDocument,key:string) {
  const context = quickhackContext(body);
  if (!context || context.key !== key) throw Error("The NET run or turn changed. Try again.");
  const {scene,run,turn,reason} = context;
  if (reason) throw Error(reason);
  await sendCommand({action:"quickhack",sceneId:scene.id!,runId:run.id,bodyUuid:run.bodyUuid,
    turnKey:turn,total:null,accessPointUuid:null});
}

function alreadyConnected(body:TokenDocument,linked=body.actorLink) {
  return Array.from(activeScenes()).some(scene=>runnersFor(scene).some(member=>{
    if (member.bodyUuid===body.uuid) return true;
    if (!linked || !body.actorId) return false;
    const other=bodyFor(scene,member.bodyUuid);
    return !!other && (other.actorLink || member.resident===true) && other.actorId===body.actorId;
  }));
}

async function join(scene: Scene, requester: User, command: Command) {
  const stealth=command.action==="joinStealth";
  if (stealth && !stealthNetrunningAllowed()) throw Error("The GM has disabled Stealth Netrunning.");
  if (!entryAllowed(scene)) throw Error("The GM has closed this architecture to Jack In.");
  const body = physicalScene(scene)?.tokens.find(token=>token.uuid===command.bodyUuid);
  if (!body || !body.actor?.testUserPermission(requester, "OWNER")) throw Error("Select a body token you own.");
  const user=controllerFor(body,requester);
  if (deckDisabled(body.actor)) throw Error("The cyberdeck is disabled.");
  if (!limitFor(body.actor) || !body.actor.items.some(item => String(item.type) === "cyberdeck" &&
      foundry.utils.getProperty(item, "system.equipped") === "equipped"))
    throw Error("Equip a cyberdeck and select a NET role on the runner's sheet.");
  const netOwner=!!body.actorId && ownerActorIds(scene).includes(body.actorId);
  const defenders=residentTokens(scene);
  if (alreadyConnected(body) || defenders.some(token=>token.actorId===body.actorId))
    throw Error("Jack out of the current run first.");
  const verifyEntry=()=>{
    if (physicalScene(scene)?.tokens.get(body.id!)!==body || !entryAllowed(scene) || deckDisabled(body.actor))
      throw Error("The runner or architecture is no longer available.");
    if ((command.accessPointUuid || requiresAccessPoint(scene)) && !availableAccessPoints(body, requester).some(entry => entry.netScene.id === scene.id && entry.accessPoint.uuid === command.accessPointUuid))
    throw Error("No discovered access point for this architecture is in connection range and line of sight.");
  };
  verifyEntry();
  const map=mapFor(scene);
  const first=map?.rooms.find(room=>room.id===map.entryId);
  const entry=first ? {x:first.x+scene.grid.size/2,y:first.y+scene.grid.size/2} : obstacleEntry(scene);
  if (!entry) throw Error("Rebuild the NetSpace scene before jacking in.");
  const party=partyFor(scene);
  const existing=entryRun(scene);
  const active = verifyTurn(scene,existing,command);
  const combat=active ?? (existing?.combatId ? game.combats?.get(existing.combatId) : undefined);
  const waiting=combat?.active && !combat.started && !!foundry.utils.getProperty(combat,initiativePath) &&
    combatMatchesMeatspace(combat,body.parent!);
  if (existing?.combatId && !active && !waiting) throw Error("End the previous encounter's NET run before joining.");
  const existingRow=combat?.combatants.find(candidate=>candidate.token?.uuid===body.uuid);
  const enlist=combat && !existingRow && (waiting || !!foundry.utils.getProperty(combat,path+".iceEncounter"));
  const finishing=active && !enlist && (!existingRow || netOwner && existingRow.initiative==null)
    ? await enlistBody(active,body,existingRow) : undefined;
  const row=existingRow ?? finishing;
  if (finishing) {
    // Sorting can shift the acting combatant's index without changing their turn.
    command.turnKey=turnKey(active);
    verifyEntry();
  }
  if (combat && !row && !enlist) throw Error("The encounter changed. Try Jack In again.");
  const blind = !hasVirtuality(body.actor);
  const options=netRollOptions(stealth ? command.rollOptions : undefined);
  await spend(enlist || finishing ? undefined : active, row, body.actor, () => withNetLuck(body.actor,options.luck,async () => {
    const quiet=stealth ? await stealthEntry(scene,body,options) : undefined;
    verifyTurn(scene,existing,command);
    const id = foundry.utils.randomID();
    const size = scene.grid.size;
    const x = Math.round(entry.x - size / 2);
    const y = Math.round(entry.y - size / 2);
    const floor = roomAt(scene,x+size/2,y+size/2);
    const squares = hasNetPassages(scene) ? Math.ceil(Math.hypot(scene.width ?? 0,scene.height ?? 0)/size) : 4;
    const sightRange = (scene.grid.distance || 1) * Math.max(4,squares);
    const [avatar] = await scene.createEmbeddedDocuments("Token", [{
      name: body.name + " (NET)", actorId: body.actorId, actorLink: body.actorLink, width: 1, height: 1,
      x, y,
      texture: {src: body.texture.src}, disposition: body.disposition, sight: {enabled: true, range: sightRange},
      flags: {[MODULE_ID]: {runId: id, bodyUuid: body.uuid, ...(quiet?.hidden ? {stealthUserId:user.id!} : {}),
        ...(!netOwner && floor?.regionId ? {visitedFloors:[floor.id]} : {})}},
    }]);
    if (!avatar) throw Error("The NET avatar could not be created.");
    const run: NetRun = {id, ...(netOwner ? {netOwner:true,resident:false} : {}), userId: user.id!, bodyUuid: body.uuid, accessPointUuid:command.accessPointUuid, avatarId: avatar.id!, combatId: combat?.id ?? null,
      combatantId: row?.id ?? null, opened: false, watchers: party?.watchers.filter(id=>id!==user.id) ?? [], grants: foundry.utils.deepClone(party?.grants ?? [])};
    const owners:Awaited<ReturnType<typeof ownerMember>>[]=[];
    let added:Combatant|undefined;
    const resetPrograms:Item[]=[];
    const previousBudget=finishing && structuredClone(budget(finishing));
    try {
      if (finishing && active && row) {
        const position=active.turns.findIndex(turn=>turn.id===row.id);
        if (position<0) throw Error("The runner is no longer in initiative.");
        const firstRound=(active.round ?? 1)+(position<(active.turn ?? 0) ? 1 : 0);
        await saveChecked(row,{[ledgerPath]:{round:firstRound,spent:stealth ? 2 : 1}});
      }
      if (combat && enlist) {
        const previous=combat.combatant?.id;
        [added]=await combat.createEmbeddedDocuments("Combatant",[{actorId:body.actorId,sceneId:body.parent!.id,tokenId:body.id,
          flags:{[MODULE_ID]:{iceRunner:id,initiativeUser:user.id!}}}]);
        if (!added?.id) throw Error("Could not add the runner to initiative.");
        run.combatantId=added.id;
        if (active) {
          await rollNetInitiative(active,[added]);
          const turn=active.turns.findIndex(entry=>entry.id===previous);
          if (previous && turn>=0 && active.combatant?.id!==previous) await active.update({turn});
          const firstRound=(active.round ?? 1)+(active.turns.indexOf(added)<=(active.turn ?? 0) ? 1 : 0);
          await saveChecked(added,{[ledgerPath]:{round:firstRound,spent:stealth ? 2 : 1}});
        }
      }
      if (blind) await applyMeatspaceBlindness(body,id);
      const ownership = grant(scene, run, user);
      const seen=new Set<string>();
      const current=active?.combatant?.id, round=active?.round;
      if (!enlist) verifyTurn(scene,existing,command);
      if (!netOwner && !party?.members.some(member=>!member.netOwner && !member.exiting)) for (const token of defenders) {
        const connected=runnersFor(scene).find(member=>member.resident && member.avatarId===token.id);
        if (!token.actor || !token.actorId || seen.has(token.actorId) || !limitFor(token.actor) ||
            !tokenRoom(scene,token) || deckDisabled(token.actor) ||
            (connected ? !combat || !!connected.combatId : alreadyConnected(token,true))) continue;
        owners.push(await ownerMember(scene,token,combat,connected));
        seen.add(token.actorId);
      }
      const previous=party?.members.filter(member=>!owners.some(owner=>owner.member.id===member.id)) ?? [];
      const members=[...previous.filter(member=>!member.resident),memberOf(run),
        ...previous.filter(member=>member.resident),...owners.map(owner=>owner.member)];
      const enteredFloors=floor && !netOwner ? [floor.id] : [];
      // Clear sheet state before publishing membership. This is not a combat
      // derez: no Reflector backlash, REZ repair, or deletion of previous tokens.
      for (const program of installedPrograms(body.actor)) {
        if (!activeProgram(program)) continue;
        resetPrograms.push(program);
        await saveChecked(program,{"system.isRezzed":false});
      }
      verifyEntry();
      if (owners.length && active?.started && active.round===round && active.combatant?.id===current)
        command.turnKey=turnKey(active);
      if (!enlist) verifyTurn(scene,existing,command);
      if (party) await scene.update({...(party.shared ? {[runPath+".shared"]:party.shared} : {}),[runPath+".members"]:members,[runPath+".watchers"]:run.watchers,[runPath+".grants"]:run.grants,...netRevealUpdate(scene,enteredFloors,true),...ownership});
      else await scene.update({...startParty(scene,members,enteredFloors,run.grants),...ownership});
      const saved=partyFor(scene)?.members.find(member=>member.id===id);
      if (saved?.avatarId!==avatar.id || !saved) throw Error("Foundry did not save the runner connection.");
    } catch (error) {
      for (const program of resetPrograms) {
        if (!activeProgram(program)) await saveChecked(program,{"system.isRezzed":true}).catch(console.error);
      }
      if (finishing && row) await saveChecked(row,previousBudget ? {[ledgerPath]:previousBudget} : {[path+".-=actions"]:null}).catch(console.error);
      if (added?.id && combat) await combat.deleteEmbeddedDocuments("Combatant",[added.id]);
      for (const owner of owners) await owner.rollback();
      try { if (blind) await clearMeatspaceBlindness(body,id); }
      finally { await avatar.delete(); }
      throw error;
    }
    if (quiet) await postStealthCheck(user.id!,"Jack In (Stealth)",quiet.hidden,quiet.roll,quiet.opponents,body.actor ?? undefined).catch(console.error);
  }),stealth ? 2 : 1);
}

// Unsafe exits may stay open for several damage cards. Release the runner's
// nodes when the exit starts, in the same write as the change to membership.
async function saveRunnerExit(scene:Scene,run:NetRun,changes:Record<string,unknown>,last=false) {
  const controls=partyFor(scene)?.shared?.nodeControls ?? [];
  const remaining=last ? [] : controls.map(node=>
    node.owner===run.id ? {id:node.id,lastTurn:node.lastTurn} : node);
  if (!last && controls.some(node=>node.owner===run.id)) changes[runPath+".shared.nodeControls"]=remaining;
  await saveControls(controls,remaining,()=>saveChecked(scene,changes),scene);
}

async function leaveRun(scene:Scene,run:NetRun,safe=false,closing=false) {
  await settlePossessions(scene,run);
  if (!run.resident) {
    const others=runnersFor(scene).filter(member=>member.id!==run.id);
    if (others.length && others.every(member=>member.resident)) {
      for (const owner of others) await leaveRun(scene,owner,false,true);
    }
  }
  await expireEntry(scene,run);
  const party=partyFor(scene)!;
  // A contested attack belongs to its attacker, even if the defender leaves first.
  const cancelled=new Map<string,NonNullable<NonNullable<NetRun["session"]>["exchange"]>>();
  const remaining=party.members.filter(member=>member.id!==run.id).map(member=>{
    const exchange=member.session?.exchange;
    if (!exchange || exchange.activity.target!==run.avatarId) return member;
    cancelled.set(member.id,exchange);
    return {...member,session:{...member.session!,exchange:null}};
  });
  for(const token of scene.tokens){
    if(String(token.actor?.type)!=="demon")continue;
    const exchange=demonRun(scene,token,game.user!).session?.exchange;
    if(exchange && (!remaining.length || exchange.activity.target===run.avatarId)){
      await finishExchange(exchange,"cancelled");
      if(remaining.length)await scene.update({[path+".demonSessions."+token.id+".exchange"]:null});
    }
  }
  const discoveries=remaining.length ? {
    ...netRevealUpdate(scene,[...enteredNetFloors(scene)],true),
    ...netRevealUpdate(scene,[...revealedNetFloors(scene)]),
  } : {};
  for (const ice of scene.tokens.filter(token=>pursuingIce(token,run))) await releaseIce(ice);
  if (!remaining.length) {
    await setObstacleOpen(scene,false);
    await restoreDefenders(scene);
  }
  const body=bodyFor(scene,run.bodyUuid);
  const actor=body?.actor;
  if (actor && !run.resident) {
    for (const program of installedPrograms(actor)) {
      const activatedHere=run.session?.programs.some(row=>row.id===program.id) ||
        run.session?.swarms?.some(link=>link.victim===run.id && program.id && link.changes[program.id]);
      if (activatedHere && activeProgram(program)) await changeProgram(actor,program,false,undefined,{jackingOut:true});
    }
  }
  if(actor && !run.resident)await finishGear(actor,run,safe);
  const avatar = runAvatar(scene,run);
  if (avatar) {
    await cancelIceStealth(avatar);
    if (run.resident) await avatar.update({[path+".-=iceCheckedFloor"]:null,[path+".-=unsafeExit"]:null,
      [path+".-=iceStealthCheck"]:null,[path+".-=iceStealthPassed"]:null,[path+".-=stealthUserId"]:null});
    else await avatar.delete();
  }
  if (body && !run.resident) await clearMeatspaceBlindness(body,run.id);
  if (remaining.length) {
    const ownership=remaining.some(member=>member.userId===run.userId) ? {} : revoke(scene,run,run.userId);
    await saveRunnerExit(scene,run,{[runPath+".members"]:remaining,[runPath+".grants"]:run.grants,...discoveries,...ownership});
  } else await saveRunnerExit(scene,run,{[path + ".-=run"]:null,[path+".-=demonSessions"]:null,...revoke(scene,run)},true);
  if (run.session?.exchange) await finishExchange(run.session.exchange,"cancelled");
  for (const exchange of cancelled.values()) await finishExchange(exchange,"cancelled");
  const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  const ownedEncounter=combat && foundry.utils.getProperty(combat,path+".iceEncounter")===scene.id;
  const waitingHere=combat && !combat.started && foundry.utils.getProperty(combat,initiativePath)===scene.id;
  if (combat) {
    const row=run.combatantId ? combat.combatants.get(run.combatantId) : undefined;
    if (row?.id && foundry.utils.getProperty(row,path+".iceRunner")===run.id) await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
    if (remaining.every(member=>member.netOwner)) {
      const demons=combat.combatants.filter(row=>row.sceneId===scene.id && automaticDemon(row));
      if (demons.length) await combat.deleteEmbeddedDocuments("Combatant",demons.map(row=>row.id!));
    }
    if (!remaining.length && (ownedEncounter || waitingHere || !combat.started && foundry.utils.getProperty(combat,initiativePath))) {
      const other=Array.from(combatScenes(combat.id)).find(net=>net!==scene);
      if (other) {
        if (ownedEncounter || waitingHere) await combat.update({...(ownedEncounter ? {[path+".iceEncounter"]:other.id} : {}),
          ...(waitingHere ? {[initiativePath]:other.id} : {})});
        const member=runnersFor(other).find(r=>r.combatId===combat.id);
        if (member && !combat.started) await resumeIceInitiative(other,member);
      } else if (!ownedEncounter || combat.combatants.size) await combat.update({[path+".-=iceEncounter"]:null,[path+".-=iceInitiativePending"]:null});
      else await combat.delete();
    }
    if (!closing && remaining.length && waitingHere) await resumeIceInitiative(scene,remaining[0]!);
  }
  if (closing) return;
  if (!run.resident && !remaining.length) await attachResidents(scene);
  for (const id of cancelled.keys()) {
    const attacker=runFor(scene,id);
    if (attacker?.exiting) await startUnsafeExit(scene,attacker,"");
  }
}

export async function closeRun(scene:Scene,_run:NetRun) {
  for (const member of runnersFor(scene)) {
    const current=runnersFor(scene).find(candidate=>candidate.id===member.id);
    if (current) await leaveRun(scene,current,false,true);
  }
}

async function restoreDefenders(scene:Scene) {
  const baseline=foundry.utils.getProperty(scene,runPath+".baseline") as TokenDocument.CreateData[]|undefined;
  if (baseline?.length) {
    const ids=baseline.flatMap(data=>typeof data._id==="string" && scene.tokens.has(data._id) ? [data._id] : []);
    if (ids.length) await scene.deleteEmbeddedDocuments("Token",ids);
    await scene.createEmbeddedDocuments("Token",baseline,{keepId:true});
  }
  const doors=foundry.utils.getProperty(scene,runPath+".doors") as {_id:string;ds:WallDocument["ds"]}[]|undefined;
  const changedDoors=doors?.filter(row=>scene.walls.has(row._id) && scene.walls.get(row._id)?.ds!==row.ds);
  if (changedDoors?.length) await scene.updateEmbeddedDocuments("Wall",changedDoors);
  const passages=passageMovementUpdates(scene,[]);
  if (passages.length) await scene.updateEmbeddedDocuments("Wall",passages);
  const tiles=foundry.utils.getProperty(scene,runPath+".tiles") as {_id:string;hidden:boolean}[]|undefined;
  const changedTiles=tiles?.filter(row=>scene.tiles.has(row._id) && scene.tiles.get(row._id)?.hidden!==row.hidden);
  if (changedTiles?.length) await scene.updateEmbeddedDocuments("Tile",changedTiles);
}

async function markExiting(scene:Scene,run:NetRun) {
  const members=partyFor(scene)!.members.map(member=>member.id===run.id ? {...member,exiting:true,...(run.empExit ? {empExit:true} : {})} : member);
  await saveRunnerExit(scene,run,{[runPath+".members"]:members});
}

async function startUnsafeExit(scene:Scene,run:NetRun,reason:string) {
  if (!run.empExit && protectedExit(bodyFor(scene,run.bodyUuid)?.actor) && !pendingIce(scene,run) && !run.session?.exchange) return leaveRun(scene,run,true);
  if (!run.exiting) {
    await markExiting(scene,run);
    await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor:bodyFor(scene,run.bodyUuid)?.actor}),
      content:"<strong>Unsafe Jack Out</strong> — "+reason,
      whisper:[...new Set([run.userId,...(game.users?.filter(user=>user.isGM).map(user=>user.id!) ?? [])])],
      flags:{[MODULE_ID]:{space:"netspace"}}}).catch(console.error);
  }
  // Finish an existing ambush or attack before opening the first exit card.
  if (pendingIce(scene,run) || run.session?.exchange) return;
  if (!await unsafeIceExit(scene,run)) await leaveRun(scene,run);
}

function demonContext(token:TokenDocument,user:User) {
  const scene=token.parent!;
  const combat=meatspaceCombat(scene,true);
  const row=combat?.combatants.find(r=>r.token?.uuid===token.uuid ||
    (r.sceneId===scene.id && r.tokenId===token.id));
  const run=demonRun(scene,token,user,combat);
  run.combatantId=row?.id ?? null;
  const active=combat?.started ? combat : undefined;
  const budget=active && row ? turnBudget(active,row,token.actor) : undefined;
  const reason=!(Number(foundry.utils.getProperty(token.actor!,"system.stats.rez.value"))>0)
    ? "Demon is derezzed." : run.session?.exchange ? "Resolve the pending Zap first."
    : active && !row ? "Add the Demon to initiative first."
    : active && active.combatant?.id!==row?.id ? "Wait for the Demon's turn." : undefined;
  return {combat,row,run,reason,turn:turnKey(active),remaining:budget ? budget.total-budget.spent : Infinity};
}

export function demonStatus(token:TokenDocument){
  const {combat,row,run,reason,turn,remaining}=demonContext(token,game.user!);
  return {enlist:!!combat && !row,reason,turn,remaining,run};
}

export async function demonAction(token:TokenDocument,activity?:NonNullable<Command["activity"]>){
  if(!game.user?.isGM || !token.actor || String(token.actor.type)!=="demon")throw Error("Select a Demon as GM.");
  const {run,turn}=demonContext(token,game.user);
  const rollOptions=activity && activityNeedsRoll(token.actor,activity,run)
    ? await promptInterfaceRoll(token.actor,activity.id==="zap"?"Zap":"Control",{action:activity.id}) : undefined;
  if(rollOptions===null)return;
  return sendCommand({action:activity?"demonAction":"enlistDemon",sceneId:token.parent!.id!,runId:run.id,
    activity,rollOptions,turnKey:turn,bodyUuid:null,accessPointUuid:null,total:null});
}

async function handleDemon(scene:Scene,command:Command,user:User){
  if(!user.isGM || !mapFor(scene))throw Error("Only a GM can operate a Demon on a NET scene.");
  const token=scene.tokens.find(t=>demonId(t)===command.runId);
  if(!token?.actor || String(token.actor.type)!=="demon")throw Error("Select a Demon.");
  const {combat,row,run,reason,turn}=demonContext(token,user);
  if(command.action==="enlistDemon"){
    if(!combat || row)throw Error("Choose a Demon outside the linked initiative.");
    if(!(Number(foundry.utils.getProperty(token.actor,"system.stats.rez.value"))>0))throw Error("Demon is derezzed.");
    const current=combat.combatant?.id;
    const initiative=demonInitiativeBase(combat.combatants.contents);
    await combat.createEmbeddedDocuments("Combatant",[{actorId:token.actorId,sceneId:scene.id,tokenId:token.id,initiative}]);
    await preserveInitiativeTurn(combat,current);
    return;
  }
  if(reason)throw Error(reason);
  const activity=command.activity;
  if(!activity?.target || !["zap","control","move"].includes(activity.id) || activity.program ||
     (activity.id!=="zap" && activity.targetProgram))throw Error("Choose Zap, Control, or a connected floor.");
  const verify=()=>{
    if(turn!==command.turnKey || demonContext(token,user).turn!==turn)throw Error("The turn changed.");
  };
  verify();
  const plan=await planActivity(scene,run,token.actor,activity,turn,verify,undefined,command.rollOptions);
  await spend(combat?.started ? combat : undefined,row,token.actor,async()=>{await plan.apply();},plan.cost);
}

async function processCommand(command: Command, user: User) {
  const scene = game.scenes?.get(command.sceneId);
  if (!scene || !user.active) throw Error("NET scene or player is unavailable.");
  if(command.action==="demonAction" || command.action==="enlistDemon")return handleDemon(scene,command,user);
  if(command.action==="smithy"){
    const body=scene.tokens.find(token=>token.uuid===command.bodyUuid);
    const actor=body?.actor;
    if(!actor?.testUserPermission(user,"OWNER"))throw Error("Select a runner you own.");
    const combat=game.combats?.find(c=>c.started && c.active && c.combatants.some(r=>r.token?.uuid===body?.uuid));
    const row=combat?.combatant;
    if(combat){
      if(!row || row.token?.uuid!==body?.uuid)throw Error("Wait for the runner's turn.");
      const {spent,total}=turnBudget(combat,row,actor);
      if(spent)throw Error("Smithy requires an unused Meat Action.");
      await spend(combat,row,actor,()=>swapPrograms(actor),total);
      return;
    }
    return swapPrograms(actor);
  }
  if (["allowEntry","blockEntry","requireAP","allowDirectEntry","linkHere","createHere","unlink","deleteArch","publish","hide"].includes(command.action)) {
    if (!user.isGM) throw Error("Only a GM can manage NET scenes.");
    if (command.action==="allowEntry" || command.action==="blockEntry") return setEntry(scene,command.action==="allowEntry");
    if (command.action==="requireAP" || command.action==="allowDirectEntry") return setEntryRequirement(scene,command.action==="requireAP");
    if (command.action === "createHere") return createHere(scene,command.netArchName);
    if (command.action === "unlink") return unlink(scene,command.endRun === true);
    if (command.action === "deleteArch") return deleteArchitecture(scene,command.architectureUuid);
    if (command.action === "linkHere") {
      const architecture = command.architectureUuid && await fromUuid(command.architectureUuid);
      if (!(architecture instanceof Item)) throw Error("The architecture is unavailable.");
      return linkHere(scene,architecture);
    }
    return setVisibility(scene,command.action === "publish");
  }
  if (!linksFor(scene)) throw Error("NET scene or player is unavailable.");
  if (command.action === "join" || command.action==="joinStealth") {
    await join(scene,user,command);
    const run=runnersFor(scene).find(member=>!member.resident && member.bodyUuid===command.bodyUuid);
    const avatar=run && scene.tokens.get(run.avatarId);
    // Movement or deletion during the scene write can precede membership indexing.
    if (run?.accessPointUuid && !run.exiting) {
      const body=bodyFor(scene,run.bodyUuid);
      const point=body?.parent?.tokens.get(run.accessPointUuid.split(".").at(-1)!);
      if (!body || !point || outsideAccessRange(body,point))
        return startUnsafeExit(scene,run,"The access point was lost during Jack In.");
    }
    if(run && avatar && mapFor(scene)) {
      const actor=bodyFor(scene,run.bodyUuid)?.actor;
      if(actor)await offerEntry(scene,run,actor).catch(console.error);
    }
    const combat=run?.combatId ? game.combats?.get(run.combatId) : undefined;
    const pending=run?.combatId && !combat?.started;
    if (run && avatar && (command.action==="join" && !run.combatId && mapFor(scene) || pending || combat?.started && mapFor(scene))) {
      try {
        if (combat?.started) {
          if (!run.netOwner && !isStealthed(scene,run)) await enlistNetDemons(combat,scene);
          await enterIceFloor(avatar).catch(console.error);
        } else await beginRegularNetInitiative(scene,run,avatar);
      }
      catch (error) {
        const current=runnersFor(scene).find(member=>member.id===run.id);
        if (current) await leaveRun(scene,current);
        throw error;
      }
    } else if (avatar) await enterIceFloor(avatar).catch(console.error);
    return;
  }
  const message=command.messageId ? game.messages?.get(command.messageId) : undefined;
  const damage=message && cardDamage(message);
  if (command.damageAction || damage && (command.action==="defend" || command.action==="cancelExchange")) {
    const flag=message && foundry.utils.getProperty(message,path+".exchange") as {sceneId:string;runId:string;defender?:string}|undefined;
    if (!message || !damage || !flag || flag.sceneId!==scene.id || flag.runId!==command.runId || !message.author?.isGM)
      throw Error("This NET damage card is no longer pending.");
    if (command.action!=="defend" && command.action!=="cancelExchange") throw Error("Invalid damage request.");
    const actor=flag.defender ? fromUuidSync(flag.defender) as Actor|null : null;
    const exit=damage.exchange.activity.id==="ice-exit";
    const exitRun=exit ? runnersFor(scene).find(member=>member.id===command.runId) : undefined;
    if (exit && (!exitRun || foundry.utils.getProperty(scene.tokens.get(exitRun.avatarId) ?? {},path+".unsafeExit.pending.messageId")!==message.id))
      throw Error("This unsafe exit hit is no longer pending.");
    if (command.action==="cancelExchange") {
      if (!user.isGM) throw Error("Only a GM can cancel the attack.");
      if (exit) await finishExchange(damage.exchange,"cancelled");
    } else if (command.damageAction==="roll") {
      return rollCardDamage(message,damage,user,command.bonus);
    } else {
      if (command.damageAction!=="apply" || damage.status!=="rolled" || damage.specs.length!==(damage.rolls?.length ?? 0))
        throw Error("Use the current damage action on the card.");
      if (!user.isGM && !actor?.testUserPermission(user,"OWNER")) throw Error("Only the target owner or GM can apply damage.");
      if (exit && !actor) throw Error("The original runner is unavailable.");
      await markDamageApplying(message);
      if (exit) await applyExitDamage(scene,flag.runId,actor!,damage);
    }
    if (exitRun) {
      if (!await nextExitHit(scene,exitRun,message.id!)) await leaveRun(scene,exitRun);
      return;
    }
  }
  if (command.missing && (!user.isGM || command.action!=="cancelExchange" || !command.messageId || message))
    throw Error("Only the GM can dismiss a missing card. Refresh NETTools.");
  const demon=(command.action==="defend" || command.action==="cancelExchange") && command.runId?.startsWith("demon-")
    ? scene.tokens.find(t=>demonId(t)===command.runId && String(t.actor?.type)==="demon") : undefined;
  const current = demon ? demonContext(demon,game.user!).run : runnersFor(scene).find(member=>member.id===command.runId);
  if (!current && command.runId) throw Error("The run changed. Open NETTools again.");
  if (!current) throw Error("No run is active.");
  const run = foundry.utils.deepClone(current);
  if (command.action==="revealPathfinder") {
    if (!user.isGM) throw Error("Only a GM can reveal Pathfinder floors.");
    return revealPathfinder(scene,run,command);
  }
  if (command.action === "watch" || command.action === "leaveWatch") {
    if (runnersFor(scene).some(member=>member.userId===user.id)) throw Error("Use View NET or View Meatspace while connected.");
    if (command.action === "watch") {
      if (!user.isGM) {
        const physical=physicalScene(scene);
        const shared=physical && revealedArchitectures(physical).has(linksFor(scene)!.architectureUuid) &&
          runnersFor(scene).some(member=>!member.netOwner && !game.users?.get(member.userId)?.isGM);
        if (!visibleToPlayers(scene) || !(shared || architectureDiscovered(scene,user))) throw Error("This architecture is not visible to players.");
      }
      if (run.watchers.includes(user.id!)) return;
      run.watchers.push(user.id!);
      const ownership = grant(scene, run, user);
      await scene.update({[runPath+".watchers"]:run.watchers,[runPath+".grants"]:run.grants,...ownership});
    } else {
      if (!run.watchers.includes(user.id!)) return;
      run.watchers = run.watchers.filter(id => id !== user.id);
      const ownership = revoke(scene, run, user.id!);
      await scene.update({[runPath+".watchers"]:run.watchers,[runPath+".grants"]:run.grants,...ownership});
    }
    return;
  }
  if (command.action === "grantActions") {
    if (!user.isGM) throw Error("Only a GM can grant bonus NET Actions.");
    const combat=verifyTurn(scene,run,command);
    const row=run.combatantId ? combat?.combatants.get(run.combatantId) : undefined;
    if (!combat || !row || combat.combatant?.id!==row.id) throw Error("Wait for the runner’s turn.");
    const amount=command.bonus;
    if (typeof amount!=="number" || !Number.isSafeInteger(amount) || amount<1) throw Error("Enter a positive whole number of bonus actions.");
    const {round,spent,bonus,bonusTurn,programs}=turnBudget(combat,row,bodyFor(scene,run.bodyUuid)?.actor);
    if (!Number.isSafeInteger(bonus+amount)) throw Error("The NET Action bonus is too large.");
    await row.update({[ledgerPath]:{round,spent,bonus:bonus+amount,bonusTurn,...(budget(row)?.programs ? {programs} : {})}});
    return;
  }
  if (command.action === "defend" || command.action === "cancelExchange") {
    if (command.missing) {
      const scouts=run.session?.pendingScouts;
      if (scouts?.some(row=>row.messageId===command.messageId))
        return saveChecked(scene,sessionUpdate(scene,run,{...run.session!,pendingScouts:scouts.filter(row=>row.messageId!==command.messageId)}));
      const avatar=scene.tokens.get(run.avatarId);
      if (avatar && foundry.utils.getProperty(avatar,path+".unsafeExit.pending.messageId")===command.messageId) {
        if (!await nextExitHit(scene,run,command.messageId)) await leaveRun(scene,run);
        return;
      }
    }
    if(!demon)await expireEntry(scene,run);
    const iceResult=!demon && await resolveIceCheck(scene,run,command.messageId,user,command.action==="cancelExchange",damage ? undefined : command.rollOptions,damage);
    if (iceResult) {
      if (iceResult!==true) {
        const current=runnersFor(scene).find(member=>member.id===run.id) ?? run;
        if (!current.empExit && protectedExit(bodyFor(scene,current.bodyUuid)?.actor)) await leaveRun(scene,current,true);
        else {
          if (!current.exiting) await markExiting(scene,current);
          if (!await unsafeIceExit(scene,current,iceResult)) await leaveRun(scene,current);
        }
      } else await resumeIceInitiative(scene,run).catch(console.error);
      return;
    }
    const exchange=run.session?.exchange;
    if (!exchange || exchange.messageId!==command.messageId) throw Error("This NET attack is no longer pending.");
    if (command.action==="cancelExchange") {
      if (!user.isGM) throw Error("Only a GM can cancel the attack.");
      await saveChecked(scene,sessionUpdate(scene,run,{...run.session!,exchange:null}));
      await finishExchange(exchange,"cancelled");
      return;
    }
    const attacker=demon?.actor ?? bodyFor(scene,run.bodyUuid)?.actor;
    if (!attacker) throw Error("The connected attacker is unavailable.");
    const verify=()=>{
      const latest=demon ? demonContext(demon,game.user!).run : runnersFor(scene).find(member=>member.id===run.id);
      if (latest?.session?.exchange?.messageId!==exchange.messageId) throw Error("This NET attack is no longer pending.");
    };
    const plan=await planActivity(scene,run,attacker,exchange.activity,exchange.turn,verify,{exchange,user,damage},damage ? undefined : command.rollOptions);
    const ejectRun=await plan.apply();
    const victim=ejectRun && runnersFor(scene).find(member=>member.id===ejectRun);
    if (victim) await startUnsafeExit(scene,victim,"A hostile program forced a disconnect.");
    return;
  }
  const body = bodyFor(scene, run.bodyUuid);
  if (command.action === "endRunner") {
    if (!user.isGM) throw Error("Only a GM can end another runner's connection.");
    return leaveRun(scene,run);
  }
  const gmSafeExit=command.action==="safeOut" && user.isGM && !run.resident && command.bodyUuid===run.bodyUuid;
  if (command.action==="safeOut" && !gmSafeExit) throw Error("Select the connected runner's Meatspace token as GM.");
  if ((command.action==="out" || command.action==="unsafeOut" || gmSafeExit) && (user.isGM || run.userId===user.id) &&
      (!body?.actor || !runAvatar(scene,run))) return leaveRun(scene,run);
  if (run.exiting) throw Error("Unsafe Jack Out in progress.");
  if (command.action==="unsafeOut") {
    if (run.userId!==user.id || !body?.actor?.testUserPermission(user,"OWNER")) throw Error("Only the connected runner can disconnect.");
    if (pendingIce(scene,run) || run.session?.exchange) throw Error("Resolve the pending check first.");
    return startUnsafeExit(scene,run,"The runner disconnected without a safe exit.");
  }
  if (command.action === "out" || gmSafeExit) {
    if (!gmSafeExit && user.isGM && run.userId !== user.id) return leaveRun(scene,run);
    if ((!gmSafeExit && run.userId !== user.id) || body?.actor && !body.actor.testUserPermission(user,"OWNER"))
      throw Error("Only the connected runner can take NET Actions.");
    if (!body?.actor) return leaveRun(scene,run);
    if (run.session?.exchange) throw Error("Resolve the pending NET attack first.");
    if (pendingIce(scene,run)) throw Error(pendingIceMessage);
    if (netRestricted(body.actor,"restrictExit")) throw Error("An active NET effect blocks safe jack-out.");
    if (trappedByPortal(scene,run)) return startUnsafeExit(scene,run,"A closed Portal trapped the runner behind a NET obstruction.");
    const combat=verifyTurn(scene,run,command);
    const row=combat && runnerCombatant(combat,run);
    return spend(row ? combat : undefined,row,body.actor,()=>leaveRun(scene,run,true));
  }
  const explicitRun=command.runId===run.id && (command.action==="backdoor" || command.action==="act" || command.action==="quickhack");
  if (!canActForRunner(run,user,explicitRun) || !body?.actor?.testUserPermission(user, "OWNER")) throw Error("Only the connected runner can take NET Actions.");
  if(command.action==="entryBonus")return takeEntry(scene,run,body.actor,command);
  const moving=command.action==="act" && command.activity?.id==="move";
  const blocked=moving ? floorChangeBlock(scene,run,avatarRoom(scene,run)?.id) : pendingIce(scene,run) ? pendingIceMessage : undefined;
  if (blocked) throw Error(blocked);
  const combat = verifyTurn(scene, run, command);
  if (!combat && run.combatId) throw Error("The linked encounter ended. Jack out before starting another run.");
  const row = run.combatantId ? combat?.combatants.get(run.combatantId) : undefined;
  if (deckDisabled(body.actor)) throw Error("The cyberdeck is disabled.");
  if (command.action === "quickhack") {
    if (!combat || run.resident || command.bodyUuid !== run.bodyUuid || !runnerCombatant(combat,run))
      throw Error("The NET run changed. Try again.");
    if (run.session?.exchange) throw Error("Resolve the pending NET attack first.");
    return spend(combat,row,body.actor,async()=>{});
  }
  if (command.action === "act") {
    if (run.session?.exchange) throw Error("Resolve the pending NET attack before taking another action.");
    if (!command.activity || typeof command.activity.id !== "string") throw Error("Choose a NET action.");
    if (command.activity.id==="device-attack") {
      if (!combat && meatspaceCombat(scene)) throw Error("Jack out and reconnect to fire this device during the active encounter.");
      const {target,deviceUuid}=command.activity;
      const device=physicalScene(scene)?.tokens.find(token=>token.uuid===deviceUuid);
      const deviceSceneId=device?.parent?.id;
      if (isAP(device)) throw Error("Access Points cannot be operated through Control Nodes.");
      const state=run.session;
      const claim=state?.nodeControls.find(node=>node.id===target && node.owner===run.id);
      if (!device?.id || !deviceSceneId || !device.actor?.testUserPermission(user,"OWNER") || !state || !claim ||
          !(await linkedDeviceNodes(scene,[claim],device.uuid)).length)
        throw Error("This runner no longer controls the selected device.");
      verifyTurn(scene,run,command);
      if (claim.lastTurn===nodeTurn(command.turnKey)) throw Error("This Control Node already activated this turn.");
      const activate=()=>spend(combat,row,body.actor,async()=>{
        verifyTurn(scene,run,command);
        const round=combat?.round;
        const current=combat?.combatant?.id;
        let added:Combatant|undefined;
        try {
          if (combat && !combat.combatants.some(entry=>entry.token?.uuid===device.uuid ||
              entry.sceneId===deviceSceneId && entry.tokenId===device.id)) {
            [added]=await combat.createEmbeddedDocuments("Combatant",[
              {actorId:device.actorId,sceneId:deviceSceneId,tokenId:device.id,initiative:-10},
            ]);
            if (!added?.id) throw Error("Could not add the fired device to initiative.");
            if (combat.round===round) await preserveInitiativeTurn(combat,current);
            if (activeCombat(scene,run.combatId)!==combat || combat.round!==round || combat.combatant?.id!==current)
              throw Error("The turn changed. Try the action on the current turn.");
          }
          const lastTurn=nodeTurn(turnKey(combat));
          const nodeControls=state.nodeControls.map(node=>node.id===claim.id ? {...node,lastTurn} : node);
          await scene.update(sessionUpdate(scene,run,{...state,nodeControls}));
          const saved=runFor(scene,run.id)?.session?.nodeControls.find(node=>node.id===claim.id && node.owner===run.id);
          if (saved?.lastTurn!==lastTurn) throw Error("The Control Node activation could not be saved.");
        } catch (error) {
          if (added?.id && combat) {
            await combat.deleteEmbeddedDocuments("Combatant",[added.id]);
            if (combat.round===round) await preserveInitiativeTurn(combat,current);
          }
          throw error;
        }
      });
      if (!foundry.utils.getProperty(device,"flags.pneuma-scenetools.hazardBody")) return activate();
      const combatTools=game.modules?.get("pneuma-combattools") as {active?:boolean;api?:{
        reserveControlledHazardAttack?(token:TokenDocument,apply:()=>Promise<void>):Promise<void>;
      }}|undefined;
      if (!combatTools?.active || !combatTools.api?.reserveControlledHazardAttack)
        throw Error("Update Combat Tools to fire a NET-controlled hazard.");
      return combatTools.api.reserveControlledHazardAttack(device,activate);
    }
    await expireEntry(scene,run);
    if (combat) {
      const swarms=await expireSwarm(scene,run,combat);
      if (swarms && run.session) run.session.swarms=swarms;
    }
    if (command.activity.id==="finish-multishot") {
      if (run.session?.multishot?.turn!==nodeTurn(command.turnKey)) throw Error("Multishot is no longer active.");
      const session={...run.session,multishot:{turn:nodeTurn(command.turnKey),remaining:0}};
      return saveChecked(scene,sessionUpdate(scene,run,session));
    }
    if (command.activity.id==="scramble") {
      const actor=body.actor;
      const turn=nodeTurn(command.turnKey);
      const session=run.session ?? freshState();
      if (!netRestricted(actor,"randomizeProgram") || session.scrambled?.turn===turn ||
          combat && (combat.combatant?.id!==row?.id || actionBudget(scene,run).remaining<1))
        throw Error("Random program activation is unavailable.");
      const choices=installedPrograms(actor).filter(item=>item.id);
      const random=choices[Math.floor(Math.random()*choices.length)];
      if (!random?.id) throw Error("The cyberdeck has no installed programs.");
      if (activeProgram(random) || programActivationBlock(scene,run,random.id)) {
        await spend(combat,row,actor,async()=>{
          if (activeProgram(random) && !programPossessed(scene,run,random)) await changeProgram(actor,random,false);
          await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),whisper:[run.userId],
            content:"<p>The randomly selected program was deactivated.</p>"});
        });
        return;
      }
      await spend(combat,row,actor,async()=>{
        await saveChecked(scene,sessionUpdate(scene,run,{...session,scrambled:{turn,programId:random.id!}}));
        const detail=document.createElement("p");
        detail.textContent="Random activation: "+random.name+". Select its action from the NET menu.";
        await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}),whisper:[run.userId],content:detail.outerHTML}).catch(console.error);
      });
      return;
    }
    if(command.activity.id==="redirect-possession"){
      const {sourceAvatar,program,target}=command.activity;
      const members=runnersFor(scene);
      const victim=members.find(member=>member.avatarId===sourceAvatar);
      const recipient=members.find(member=>member.avatarId===(target ?? run.avatarId) && !member.exiting);
      const link=activePossessions(scene,run).find(link=>link.controller===run.id && link.victim===victim?.id && link.program===program);
      const item=victim && installedPrograms(netRunnerActor(scene,victim)).find(item=>item.id===program && activeProgram(item));
      if (!run.session || !victim || !recipient || !link || link.recipient || !item ||
          !avatarRoom(scene,run) || avatarRoom(scene,recipient)?.id!==avatarRoom(scene,run)?.id ||
          combat && combat.combatant?.id!==row?.id) throw Error("Choose a target on your floor for the possessed program.");
      if (nativeProgramClass(item)==="Black ICE") await directIce(scene,victim,item,recipient.avatarId,run);
      const possessions=run.session.possessions!.map(entry=>entry.controller===link.controller && entry.possessor===link.possessor ?
        {...entry,recipient:recipient.id} : entry);
      return saveChecked(scene,sessionUpdate(scene,run,{...run.session,possessions}));
    }
    if(command.activity.id==="direct-ice"){
      const item=installedPrograms(body.actor).find(p=>p.id===command.activity?.program);
      if(!item || !command.activity.target || !canDirectIce(scene,run,item))throw Error("Direct your own active Black ICE on your turn.");
      return directIce(scene,run,item,command.activity.target);
    }
    if (command.activity.id==="virus") {
      const root=command.activity.target;
      if (!root || !atRoot(scene,run,root)) throw Error("Choose the Root on the runner's floor.");
      if (combat && (!row || combat.combatant?.id!==row.id || actionBudget(scene,run).remaining<1))
        throw Error("Wait for your turn with an available NET Action.");
      const task=run.virus;
      if (!task) {
        requestVirus(scene,run,root,async(current,configured)=>{
          const active=verifyTurn(scene,current,command);
          const runner=bodyFor(scene,current.bodyUuid)?.actor;
          if (!runner || !runner.testUserPermission(user,"OWNER")) throw Error("The runner is unavailable.");
          await spend(active,active && runnerCombatant(active,current),runner,()=>progressVirus(scene,current,configured,active));
        });
        return;
      }
      if (!task.dv || task.root!==root) throw Error("Virus installation is already in progress.");
      return spend(combat,row,body.actor,()=>progressVirus(scene,run,task,combat,body.actor ?? undefined,command.rollOptions));
    }
    const plan=await planActivity(scene,run,body.actor,command.activity,command.turnKey,()=>{
      verifyTurn(scene,run,command);
      if (!runnersFor(scene).some(member=>member.id===run.id)) throw Error("The run ended before the action resolved.");
    },undefined,command.rollOptions);
    verifyTurn(scene,run,command);
    const hidden=isStealthed(scene,run);
    const programId=command.activity.id==="activate-program" && command.activity.program ?
      (command.activity.sourceAvatar ? command.activity.sourceAvatar+"/" : "")+command.activity.program : undefined;
    await spend<void|string>(combat,row,body.actor,plan.apply,plan.cost,programId);
    const revealed=hidden && !isStealthed(scene,run);
    const avatar=scene.tokens.get(run.avatarId);
    const rezzedProgram=programId && installedPrograms(body.actor).find(item=>item.id===programId && activeProgram(item));
    if (avatar && rezzedProgram) await checkSpawnedIce(avatar,rezzedProgram).catch(console.error);
    if (avatar && (revealed || command.activity.id==="activate-program")) await recheckIceFloor(avatar).catch(console.error);
    else if (avatar && command.activity.id==="move") await enterIceFloor(avatar).catch(console.error);
    return;
  }
  if (command.action !== "backdoor") throw Error("Unknown NET action.");
  await expireEntry(scene,run);
  const password = passwordInfo(scene);
  if (!password || run.opened || typeof command.total !== "number" || !Number.isFinite(command.total)) throw Error("No valid Password roll is pending.");
  verifyPasswordFloor(scene,run,password.tileId);
  await spend(combat, row, body.actor, async () => {
    if (command.total! <= password.dv) return;
    await setObstacleOpen(scene, true);
    try { verifyTurn(scene,run,command); await saveChecked(scene,{[runPath + ".opened"]: true}); }
    catch (error) { await setObstacleOpen(scene, false); throw error; }
  });
}

export async function grantNetActions(scene:Scene, avatarId?:string) {
  if (!game.user?.isGM) throw Error("Only a GM can grant bonus NET Actions.");
  const run=runnersFor(scene).find(member=>(avatarId===undefined || member.avatarId===avatarId) && member.combatantId &&
    activeCombat(scene,member.combatId)?.combatant?.id===member.combatantId);
  const combat=run && activeCombat(scene,run.combatId);
  if (!run || !combat || combat.combatant?.id!==run.combatantId) throw Error("Wait for the runner’s turn.");
  const turn=turnKey(combat);
  const value:unknown=await foundry.applications.api.DialogV2.wait({
    window:{title:"Grant NET Actions"},
    content:'<label class="form-group">Extra actions for this turn<input name="bonus" type="number" min="1" step="1" value="1" required></label>',
    rejectClose:false,buttons:[
      {action:"cancel",label:"Cancel"},
      {action:"grant",label:"Grant",default:true,callback:(_event,button)=>new FormData(button.form ?? undefined).get("bonus")},
    ],
  });
  if (typeof value!=="string" || value==="cancel") return;
  await sendCommand({sceneId:scene.id!,action:"grantActions",bonus:Number(value),runId:run.id,
    turnKey:turn,bodyUuid:null,accessPointUuid:null,total:null});
}

export async function netDamageAction(scene:Scene,runId:string,messageId:string,roll:boolean,modify=false) {
  let bonus=0;
  if (roll && modify) {
    const value=await foundry.applications.api.DialogV2.wait({
      window:{title:"Modify NET Damage"},content:'<label>Damage modifier <input name="modifier" type="number" value="0" min="-99" max="99" required></label>',
      rejectClose:false,buttons:[{action:"cancel",label:"Cancel",callback:()=>null},
        {action:"roll",label:"Roll Damage",default:true,callback:(_event,button)=>new FormData(button.form!).get("modifier")}],
    });
    if (typeof value!=="string" || value.trim()==="") return false as const;
    bonus=Number(value);
  }
  return sendCommand({action:"defend",damageAction:roll ? "roll" : "apply",sceneId:scene.id!,runId,messageId,bonus,
    turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
}

// A deleted message must never cause a replay. Check live IDs again on the active GM.
export function missingCards(scene:Scene) {
  const cards:{label:string;dismiss:()=>Promise<void>}[]=[];
  if (!game.user?.isGM || !game.messages) return cards;
  function add(runId:string,name:string,kind:string,id:unknown) {
    if (typeof id!=="string" || !id || game.messages?.get(id)) return;
    cards.push({label:name+" · "+kind,dismiss:()=>sendCommand({sceneId:scene.id!,runId,messageId:id,
      action:"cancelExchange",missing:true,turnKey:"",bodyUuid:null,accessPointUuid:null,total:null})});
  }
  const runs=runnersFor(scene);
  for (const run of runs) {
    const avatar=scene.tokens.get(run.avatarId);
    const name=avatar?.name ?? run.id;
    add(run.id,name,"Attack",run.session?.exchange?.messageId);
    add(run.id,name,"Cloak",avatar && foundry.utils.getProperty(avatar,path+".iceStealthCheck.messageId"));
    add(run.id,name,"Unsafe exit hit",avatar && foundry.utils.getProperty(avatar,path+".unsafeExit.pending.messageId"));
    for (const scout of run.session?.pendingScouts ?? []) add(run.id,name,"Pathfinder",scout.messageId);
  }
  const demons=foundry.utils.getProperty(scene,path+".demonSessions") as Record<string,{exchange?:{messageId:string}}>|undefined;
  for (const [id,session] of Object.entries(demons ?? {})) {
    const demon=scene.tokens.get(id);
    if (demon && session.exchange) add(demonId(demon),demon.name,"Demon",session.exchange.messageId);
  }
  if (!runs.length) return cards;
  for (const token of scene.tokens) {
    const ice=foundry.utils.getProperty(token,path+".iceEngagement") as {runId:string;pending?:{messageId:string}}|undefined;
    if (ice?.pending && runs.some(run=>run.id===ice.runId)) add(ice.runId,token.name,"Black ICE",ice.pending.messageId);
  }
  return cards;
}

export async function respondToNetAttack(scene:Scene,runId:string,messageId:string,cancel:boolean) {
  const message=game.messages?.get(messageId);
  const exchange=message && foundry.utils.getProperty(message,path+".exchange") as
    {defender?:string; speed?:boolean; stealth?:boolean; defense?:{label:string;value:number}} | undefined;
  const defender=exchange?.defender && fromUuidSync(exchange.defender);
  const subject=exchange?.stealth ? "cloak" : exchange?.speed ? "speed" : undefined;
  const title=subject==="cloak" ? "Evade Black ICE" : subject==="speed" ? "Black ICE Speed Check" : "NET Defense";
  const rollOptions=!cancel && defender instanceof Actor && defender.testUserPermission(game.user!,"OWNER")
    ? await promptInterfaceRoll(defender,title,{defense:exchange?.defense,
      bonus:subject ? {label:subject==="cloak" ? "Cloak bonus" : "Speed bonus",value:netBonus(defender,subject,scene)} : undefined})
    : undefined;
  if (rollOptions===null) return false as const;
  return sendCommand({sceneId:scene.id!,runId,messageId,action:cancel ? "cancelExchange" : "defend",
    rollOptions,turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
}

function canActForRunner(run:NetRun,user:User|null|undefined,explicitRun:boolean) {
  return user?.id===run.userId || (user?.isGM && explicitRun);
}

function* deviceClaims(token:TokenDocument) {
  if (!token.parent || isAP(token)) return;
  for (const scene of activeScenes()) {
    if (linksFor(scene)?.meatspaceSceneUuid!==token.parent.uuid) continue;
    const runs=runnersFor(scene);
    const claims=(runs[0]?.session?.nodeControls ?? []).filter(node=>runs.some(run=>run.id===node.owner));
    if (claims.length) yield {scene,runs,claims};
  }
}

export function hasDeviceControl(token:TokenDocument):boolean {
  for (const {scene,claims} of deviceClaims(token)) {
    if (claims.some(claim=>controlDeviceUuidSync(scene,claim)===token.uuid)) return true;
  }
  return false;
}

export async function getDeviceAttack(token:TokenDocument) {
  const user=game.user;
  if (!user || !token.parent) return;
  const candidates:{scene:Scene;run:NetRun;nodeId:string;unused:boolean}[]=[];
  for (const {scene,runs,claims} of deviceClaims(token)) {
    for (const claim of await linkedDeviceNodes(scene,claims,token.uuid)) {
      const run=runs.find(member=>member.id===claim.owner)!;
      const combat=activeCombat(scene,run.combatId);
      candidates.push({scene,run,nodeId:claim.id,unused:claim.lastTurn!==nodeTurn(turnKey(combat))});
    }
  }
  if (!candidates.length) return;
  const own=candidates.filter(({run})=>run.userId===user.id);
  const available=own.length ? own : user.isGM ? candidates : [];
  const chosen=available.find(entry=>entry.unused) ?? available[0];
  if (!chosen) throw Error("Another runner controls this device.");
  if (available.some(({run})=>run.id!==chosen.run.id)) throw Error("More than one runner controls this device. Resolve the Control Node claims first.");
  const {scene,run,nodeId}=chosen;
  const actor=bodyFor(scene,run.bodyUuid)?.actor;
  if (!actor?.testUserPermission(user,"OWNER")) throw Error("The controlling runner is unavailable.");
  const combat=activeCombat(scene,run.combatId);
  if (!combat && meatspaceCombat(scene)) throw Error("Jack out and reconnect to fire this device during the active encounter.");
  const turn=turnKey(combat);
  return {actor,combat,operatorTokenUuid:run.bodyUuid,async commit(){
    await sendCommand({sceneId:scene.id!,action:"act",activity:{id:"device-attack",target:nodeId,deviceUuid:token.uuid},
      runId:run.id,turnKey:turn,bodyUuid:null,accessPointUuid:null,total:null});
  }};
}

export async function runActivity(scene:Scene,activity:NonNullable<Command["activity"]>,runId?:string) {
  const run=runFor(scene,runId);
  if (!run || !canActForRunner(run,game.user,runId===run.id)) throw Error("Only the connected runner can use this menu.");
  const turn=turnKey(activeCombat(scene,run.combatId));
  const actor=bodyFor(scene,run.bodyUuid)?.actor;
  if (activity.id==="activate-program" && actor && netRestricted(actor,"randomizeProgram") && run.session?.scrambled?.turn!==nodeTurn(turn))
    activity={id:"scramble"};
  const owner=activity.sourceAvatar ? runnersFor(scene).find(member=>member.avatarId===activity.sourceAvatar) : undefined;
  const program=activity.program ? installedPrograms(owner ? netRunnerActor(scene,owner) : actor).find(item=>item.id===activity.program) : undefined;
  if (activity.id==="activate-program" && program?.id) {
    const blocked=programActivationBlock(scene,run,(activity.sourceAvatar ? activity.sourceAvatar+"/" : "")+program.id);
    if (blocked) throw Error(blocked);
  }
  const virus=activity.id==="virus";
  if (virus && run.virus?.lastRound===roundKey(activeCombat(scene,run.combatId))) throw Error("Virus already attempted this round.");
  if (virus && run.virus && !run.virus.dv) throw Error("Virus installation advances automatically at Root.");
  const special=["finish-multishot","scramble","redirect-possession"].includes(activity.id);
  const rollOptions=actor && !special && (virus ? !!run.virus?.dv : activity.sourceAvatar ? !!program && nativeProgramClass(program)==="Attacker" : activityNeedsRoll(actor,activity,run))
    ? await promptInterfaceRoll(actor,virus ? "Virus · Interface DV "+run.virus?.dv : program?.name ?? "NET Check",
      {action:activity.id,program:activity.sourceAvatar ? undefined : program}) : undefined;
  if (rollOptions===null) return;
  return sendCommand({sceneId:scene.id!,action:"act",activity,runId:run.id,
    rollOptions,turnKey:turn,bodyUuid:null,accessPointUuid:null,total:null});
}

export function endRunnerConnection(scene: Scene, runId: string) {
  return sendCommand({sceneId:scene.id!,action:"endRunner",runId,turnKey:"",
    bodyUuid:null,accessPointUuid:null,total:null});
}

let rolling = false;
export async function runCommand(scene: Scene, action: Command["action"], body?: TokenDocument, accessPoint?: TokenDocument, event?: MouseEvent,runId?:string) {
  const leaving=action==="out" || action==="safeOut" || action==="unsafeOut";
  const run=leaving && body && !runId ? runnersFor(scene).find(member=>member.bodyUuid===body.uuid) : runFor(scene,runId);
  if ((runId!==undefined || leaving) && !run) throw Error("The run changed. Open NETTools again.");
  if (leaving && !body && !runId && (run?.userId!==game.user?.id || run?.resident) && runnersFor(scene).length>1)
    throw Error("Choose an individual runner to disconnect.");
  const entering=action==="join" || action==="joinStealth";
  const actingRun=entering ? entryRun(scene) : run;
  const combat = actingRun ? activeCombat(scene, actingRun.combatId) : meatspaceCombat(scene);
  const command: Command = {sceneId: scene.id!, action, runId: run?.id ?? null, turnKey: turnKey(combat),
    bodyUuid: body?.uuid ?? null, accessPointUuid: accessPoint?.uuid ?? null, total: null};
  if ((action==="unsafeOut" || action==="out" && run && trappedByPortal(scene,run)) && !await confirmAction("Unsafe Jack Out?",
    run && protectedExit(bodyFor(scene,run.bodyUuid)?.actor)
      ? "<p>Your Kirama deck protects this exit. Disconnect without spending a NET Action?</p>" :
    "<p>Every surviving Black ICE you encountered will apply its effect before you disconnect. This costs no NET Actions.</p>","Unsafe Jack Out")) return false as const;
  if (action==="joinStealth") {
    if (!stealthNetrunningAllowed()) throw Error("The GM has disabled Stealth Netrunning.");
    if (!body?.actor?.testUserPermission(game.user!,"OWNER")) throw Error("Select a body token you own.");
    const options=await promptInterfaceRoll(body.actor,"Jack In (Stealth)");
    if (!options) return false as const;
    command.rollOptions=options;
  }
  if (action !== "backdoor") return sendCommand(command);
  if (run && mapFor(scene) && !passwordInfo(scene)) {
    const room=avatarRoom(scene,run);
    const available=room ? floorPasswords(scene,room.id,run.session?.unlocked ?? []).filter(({doc})=>!doc.hidden) : [];
    if (available.length!==1) throw Error("Right-click the Password you want to Backdoor on the NET map.");
    return runActivity(scene,{id:"backdoor",target:available[0]!.doc.id!},run.id);
  }
  if (rolling) throw Error("Finish the current Backdoor roll first.");
  const runner = bodyFor(scene, run?.bodyUuid ?? null);
  const password = passwordInfo(scene);
  if (!run || !canActForRunner(run,game.user,runId===run.id) || !runner?.actor || run.opened || !password) throw Error("No available Password for this runner.");
  verifyPasswordFloor(scene,run,password.tileId);
  if (remainingActions(scene,run.id) <= 0) throw Error("Wait for a turn with an available NET Action.");
  rolling = true;
  try {
    command.total = await rollInterfaceAbility(runner.actor, runner, "backdoor", event, password.dv);
    if (command.total === null) return;
    await sendCommand(command);
    if (typeof window!=="undefined") window.dispatchEvent(new CustomEvent("pneumaNetBackdoor",{
      detail:{scene:scene.id,source:run.avatarId,kind:"backdoor",success:command.total>password.dv}
    }));
    ui.notifications?.info(command.total > password.dv ? "Backdoor succeeded. The File is revealed." : "Backdoor failed. The Password holds.");
  } finally { rolling = false; }
}

function verifyPasswordFloor(scene:Scene,run:NetRun,tileId:string) {
  if (!mapFor(scene)) return;
  const room=avatarRoom(scene,run);
  const tile=scene.tiles.get(tileId);
  if (!room || !tile || tile.hidden || tileFloor(scene,tile)!==room.id)
    throw Error("Choose a visible Password on the runner's floor.");
}

function releaseDemon(token:TokenDocument){
  const scene=token.parent;
  if(!game.user?.isActiveGM || !scene || !mapFor(scene))return;
  void onGMQueue(async()=>{
    const run=demonRun(scene,token,game.user!);
    const state=run.session!;
    const controls=state.nodeControls;
    const changes:Record<string,unknown>={};
    if(controls.some(node=>node.owner===run.id)){
      const shared=partyFor(scene) ? runPath+".shared" : dormantPath;
      changes[shared+".nodeControls"]=controls.map(node=>node.owner===run.id ? {id:node.id,lastTurn:node.lastTurn} : node);
    }
    if(foundry.utils.getProperty(scene,path+".demonSessions."+token.id))
      changes[path+".demonSessions.-="+token.id]=null;
    if(Object.keys(changes).length)await scene.update(changes);
    if(state.exchange)await finishExchange(state.exchange,"cancelled");
  },sceneResources(scene)).catch(console.error);
}

function disconnectDisabledDeck(item?:Item) {
  if(!game.user?.isActiveGM)return;
  if(item && (!item.actor || currentDeck(item.actor)?.id!==item.id || !deckDisabled(item.actor)))return;
  for(const scene of activeScenes())for(const run of runnersFor(scene)){
    if(run.exiting)continue;
    const actor=bodyFor(scene,run.bodyUuid)?.actor;
    if(!actor || (item ? actor.uuid!==item.actor?.uuid : !deckDisabled(actor)))continue;
    // Capture the affected run now. A deck swap or expiry during an unresolved
    // attack cannot turn an already forced disconnect into a safe one.
    void onGMQueue(async()=>{
      const current=runnersFor(scene).find(member=>member.id===run.id);
      if(current && !current.exiting)
        await startUnsafeExit(scene,{...current,empExit:true},"EMP disabled the connected cyberdeck.");
    },sceneResources(scene)).catch(console.error);
  }
}

export function registerRun() {
  Hooks.on("updateCombat",(combat,changes)=>{
    if (!game.user?.isActiveGM || changes.round===undefined && changes.turn===undefined) return;
    for (const scene of combatScenes(combat.id)) {
      const run=runnersFor(scene).find(member=>member.combatantId===combat.combatant?.id && member.combatId===combat.id);
      if (!run?.session?.swarms?.some(link=>link.victim===run.id && !link.cleaned)) continue;
      void onGMQueue(async()=>{
        if (combat.combatant?.id!==run.combatantId) return;
        const current=runnersFor(scene).find(member=>member.id===run.id);
        if (current) await expireSwarm(scene,current,combat);
      },sceneResources(scene)).catch(console.error);
    }
  });
  const registerResidents=(scene:Scene)=>{
    if (!game.user?.isActiveGM || !linksFor(scene) || !ownerActorIds(scene).length) return;
    void onGMQueue(()=>attachResidents(scene),sceneResources(scene)).catch(console.error);
  };
  Hooks.once("ready",()=>{
    disconnectDisabledDeck();
    for (const scene of game.scenes ?? []) registerResidents(scene);
  });
  Hooks.on("canvasReady",readyCanvas=>{if (readyCanvas.scene) registerResidents(readyCanvas.scene);});
  Hooks.on("updateScene",(scene,changes)=>{
    if (changesSeatFields(changes,[path+".ownerActorIds",path+".builtLayout",path+".links"])) registerResidents(scene);
  });
  Hooks.on("updateItem",(item,changes)=>{
    if(String(item.type)==="cyberdeck" && changesSeatFields(changes,[
      "flags.pneuma-combattools.empCombats","flags.pneuma-combattools.timedDisables"
    ]))disconnectDisabledDeck(item);
  });
  Hooks.on("updateActor",actor=>{
    if(String(actor.type)==="demon" && actor.token && Number(foundry.utils.getProperty(actor,"system.stats.rez.value"))<=0)
      releaseDemon(actor.token);
  });
  Hooks.on("preCreateToken",token=>{
    if (token.parent && game.user?.isGM && isResidentToken(token.parent,token)) token.updateSource({actorLink:true});
  });
  Hooks.on("createToken",token=>{
    if (!game.user?.isActiveGM || !token.parent || !isResidentToken(token.parent,token)) return;
    void onGMQueue(()=>attachResident(token),sceneResources(token.parent)).catch(console.error);
  });
  Hooks.on("deleteToken",token=>{
    const scene=token.parent;
    if (game.user?.isActiveGM) for (const net of new Set([...tokenScenes(token.uuid),...(scene ? [scene] : [])])) {
      for (const member of runnersFor(net)) {
        if (!member.exiting && member.accessPointUuid===token.uuid)
          void onGMQueue(async()=>{
            const current=runFor(net,member.id);
            if (current && !current.exiting && current.accessPointUuid===token.uuid)
              await startUnsafeExit(net,current,"The connected access point was removed.");
          },sceneResources(net)).catch(console.error);
      }
      const exiting=runnersFor(net).find(member=>member.exiting && !member.resident &&
        (member.bodyUuid===token.uuid || net===scene && member.avatarId===token.id));
      if (!exiting) continue;
      void onGMQueue(async()=>{
        const current=runFor(net,exiting.id);
        if (current?.exiting && (!runAvatar(net,current) || !bodyFor(net,current.bodyUuid)?.actor)) await leaveRun(net,current);
      },sceneResources(net)).catch(console.error);
    }
    if (scene && game.user?.isActiveGM && runnersFor(scene).some(r=>r.resident && r.avatarId===token.id)) {
      void onGMQueue(async()=>{
        const owner=runnersFor(scene).find(member=>member.resident && member.avatarId===token.id);
        if (owner) await leaveRun(scene,owner);
      },sceneResources(scene)).catch(console.error);
    }
    if(String(token.actor?.type)==="demon" || foundry.utils.getProperty(token,path+".generatedDemon"))releaseDemon(token);
  });
  registerVirusTurns();
  registerCommands(async(command,user)=>{
    const result=await processCommand(command,user);
    if (command.action!=="defend" && command.action!=="cancelExchange") return result;
    const scene=game.scenes?.get(command.sceneId);
    const run=scene && runnersFor(scene).find(member=>member.id===command.runId);
    if (scene && run?.exiting) await startUnsafeExit(scene,run,"");
  });
  Hooks.on("updateToken",(token,changes)=>{
    if (!game.user?.isActiveGM || !token.parent ||
      changes.x===undefined && changes.y===undefined && changes.elevation===undefined) return;
    const avatarRun=runnersFor(token.parent).find(r=>r.avatarId===token.id);
    if(avatarRun)void onGMQueue(()=>expireEntry(token.parent!,avatarRun),sceneResources(token.parent)).catch(console.error);
    else if (isResidentToken(token.parent,token))
      void onGMQueue(()=>attachResident(token),sceneResources(token.parent)).catch(console.error);
    for (const scene of tokenScenes(token.uuid)) {
      if (linksFor(scene)?.meatspaceSceneUuid!==token.parent.uuid) continue;
      for (const run of runnersFor(scene)) {
        if(token.uuid===run.bodyUuid)void onGMQueue(()=>expireEntry(scene,run),sceneResources(scene)).catch(console.error);
        if (run.exiting || !run.accessPointUuid || token.uuid!==run.bodyUuid && token.uuid!==run.accessPointUuid) continue;
        const body=bodyFor(scene,run.bodyUuid);
        const point=token.parent.tokens.get(run.accessPointUuid.split(".").at(-1)!);
        if (!body || point && !outsideAccessRange(body,point)) continue;
        void onGMQueue(async()=>{
          const current=runnersFor(scene).find(member=>member.id===run.id);
          if (current && !current.exiting) await startUnsafeExit(scene,current,"The runner moved out of access point range.");
        },sceneResources(scene)).catch(console.error);
      }
    }
  });
}

function restrictedFloorPath(scene:Scene,run:NetRun,rooms:ReturnType<typeof tokenRoom>[]) {
  const advances=rooms.some((room,index)=>{
    const previous=rooms[index-1];
    return previous && room && (room.parentId===previous.id ||
      room.depth!==undefined && previous.depth!==undefined && room.depth>previous.depth);
  });
  const actor=advances && bodyFor(scene,run.bodyUuid)?.actor;
  if (actor && netRestricted(actor,"restrictMovement")) return "An active NET effect blocks movement deeper into the NET.";
}

// Foundry tests dragged tokens against the shared wall before the movement hooks.
// Owners and Demons bypass Passwalls for movement without unlocking them for others.
function netPassageEdge(
  this:{config?:{type?:string;source?:{object?:{document?:TokenDocument}}}},
  wrapped:(edge:unknown,...args:unknown[])=>boolean,
  edge:{id?:string;type?:string;object?:{document?:WallDocument}},...args:unknown[]
) {
  if (this.config?.type==="move") {
    const token=this.config.source?.object?.document;
    const scene=token?.parent;
    const wall=edge.object?.document ?? (edge.type==="wall" && edge.id ? scene?.walls.get(edge.id) : undefined);
    const passage=wall && netPassage(wall);
    if (scene && token.id && wall && wall.parent===scene &&
      (passage || (wall.id && foundry.utils.getProperty(scene,path+".obstacle.doorId")===wall.id)) &&
      (String(token.actor?.type)==="demon" || isResidentToken(scene,token) || partyFor(scene)?.members.some(m=>m.netOwner && m.avatarId===token.id)))
      return false;
    if (scene && token.id && passage && wall?.parent===scene) {
      const virtual=runnersFor(scene).find(member=>member.avatarId===token.id);
      if (virtual && (virtual.session?.portals ?? []).some(portal=>portal.floor===passage.source) &&
          portalPassage(scene,virtual,passage.source)) return false;
      if (!virtual && runnersFor(scene).some(member=>(member.session?.portals ?? [])
        .some(portal=>portal.floor===passage.source && portalOpen(scene,portal,token.id!)))) return false;
    }
  }
  return wrapped(edge,...args);
}

// Actor ownership may cover other placements. Only restrict the linked
// Meatspace token for the player who currently holds the node.
function deviceMovementBlocked(token:TokenDocument,rotationOnly=false) {
  const user=game.user;
  if (!user || user.isGM || !token.parent) return false;
  for (const scene of activeScenes()) {
    if (linksFor(scene)?.meatspaceSceneUuid!==token.parent.uuid) continue;
    const party=partyFor(scene);
    if (party?.shared?.nodeControls?.some(claim=>
      claim.deviceUuid===token.uuid && (claim.playerMovement==="fixed" || (!rotationOnly && claim.playerMovement==="rotate")) &&
      party.members.some(member=>member.id===claim.owner && member.userId===user.id))) return true;
  }
  return false;
}

export function registerNetMovementRestriction() {
  if (typeof globalThis.libWrapper?.register==="function" &&
      "_testEdgeInclusion" in CONFIG.Canvas.polygonBackends.move.prototype)
    libWrapper.register(MODULE_ID,"CONFIG.Canvas.polygonBackends.move.prototype._testEdgeInclusion",netPassageEdge,"MIXED");
  Hooks.on("preMoveToken",(token,movement)=>{
    if (deviceMovementBlocked(token)) return false;
    const scene=token.parent;
    const run=scene && runnersFor(scene).find(member=>member.avatarId===token.id);
    if (!scene || !run) return;
    const origin=tokenRoom(scene,token,movement.origin);
    const rooms=[...movement.pending.waypoints,movement.destination].map(point=>tokenRoom(scene,token,point));
    const crossing=rooms.some(room=>room?.id!==origin?.id);
    if (origin?.parentId && rooms.some(room=>room?.id===origin.parentId) && trappedByPortal(scene,run,origin.parentId)) {
      ui.notifications?.warn("The Portal closed. This NET obstruction blocks your return.");
      return false;
    }
    const blocked=crossing && (floorChangeBlock(scene,run,origin?.id) ?? restrictedFloorPath(scene,run,[origin,...rooms]));
    if (blocked) {
      ui.notifications?.warn(blocked);
      return false;
    }
  });
  Hooks.on("preUpdateToken", (token, changes) => {
    const moving=(changes.x!=null && changes.x!==token.x) || (changes.y!=null && changes.y!==token.y) ||
      (changes.elevation!=null && changes.elevation!==token.elevation);
    const rotating=changes.rotation!=null && changes.rotation!==token.rotation;
    if ((moving || rotating) && deviceMovementBlocked(token,!moving)) return false;
    if (changes.x===undefined && changes.y===undefined && changes.elevation===undefined) return;
    const scene = token.parent;
    const run = scene && runnersFor(scene).find(member=>member.avatarId===token.id);
    if (!scene || !run) return;
    const origin = avatarRoom(scene, run);
    const destination = tokenRoom(scene,token,{
      ...(changes.x!=null ? {x:changes.x} : {}),
      ...(changes.y!=null ? {y:changes.y} : {}),
      ...(changes.elevation!=null ? {elevation:changes.elevation} : {}),
    });
    const crossing=destination?.id!==origin?.id ? floorChangeBlock(scene,run,origin?.id) ?? restrictedFloorPath(scene,run,[origin,destination]) : undefined;
    if (crossing) {
      ui.notifications?.warn(crossing);
      return false;
    }
    if (destination && destination.id===origin?.parentId && trappedByPortal(scene,run,destination.id)) {
      ui.notifications?.warn("The Portal closed. This NET obstruction blocks your return.");
      return false;
    }
    if (game.user?.isGM || (changes.x===undefined && changes.y===undefined)) return;
    const actor = bodyFor(scene, run.bodyUuid)?.actor;
    if (!actor) return;
    if (destination && (destination.id === origin?.id || destination.id === origin?.parentId)) return;
    let blocked: string | undefined;
    if (hasNetPassages(scene)) {
      if (!origin || !destination || !adjacentRooms(scene,origin).some(room=>room.id===destination.id))
        blocked="Move into a connected floor first.";
      else blocked=netMoveBlock(scene,run,actor,origin,destination);
    } else if (netRestricted(actor,"restrictMovement")) blocked="An active NET effect blocks movement deeper into the NET.";
    if (blocked) {
      ui.notifications?.warn(blocked);
      return false;
    }
  });
}
