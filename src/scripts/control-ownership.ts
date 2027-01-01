import {activeScenes} from "./run-index.js";
import {partyFor} from "./run-party.js";
import {saveChecked} from "./persistence.js";
import { linksFor, physicalScene } from "./access.js";
import type { NetRun } from "./run-party.js";
import { isAP } from "./netarch/model.js";

type Grant = {actorId:string; userId:string; previous:number|null};
export type NodeControl = {id:string; playerMovement?:"fixed"|"rotate"|"unrestricted"; name?:string; owner?:string; total?:number; lastTurn?:string; grant?:Grant; deviceUuid?:string};

function otherGrants(scene:Scene) {
  return Array.from(activeScenes()).flatMap(other=>other===scene ? [] : partyFor(other)?.shared?.nodeControls ?? []);
}

// Different bodies can temporarily share a device actor across architectures. Keep the original permission on every
// claim for the same actor so the last node released restores it after reload.
export async function preparePlayerControl(scene:Scene,run:NetRun,uuid:string|undefined,controls:NodeControl[]):
  Promise<{grant?:Grant; reveal?:TokenDocument}> {
  const user=game.users?.get(run.userId);
  if (!uuid || run.demon || !user || user.isGM) return {};
  const token=physicalScene(scene)?.tokens.find(candidate=>candidate.uuid===uuid);
  if (isAP(token)) throw Error("Access Points cannot be linked to Control Nodes.");
  const actor=token?.baseActor ?? (token?.actorLink ? token.actor : undefined);
  if (!actor?.id) return {};
  const existing=[...controls,...otherGrants(scene)].find(node=>node.grant?.userId===run.userId && node.grant.actorId===actor.id);
  const needsGrant=!existing && !actor.testUserPermission(user,"OWNER");
  const reveal=token?.hidden && token.actor && foundry.utils.getProperty(token,"flags.pneuma-scenetools.hazardBody") ? token : undefined;
  if (!needsGrant && !reveal) return {grant:existing?.grant};
  // A player-editable source cannot direct a GM ownership or visibility change.
  const architecture=linksFor(scene)?.architectureUuid;
  const item=architecture && await fromUuid(architecture);
  if (!(item instanceof Item) || game.users?.some(player=>!player.isGM && item.canUserModify?.(player,"update"))) {
    ui.notifications?.warn("Automatic Control Node ownership and reveal require a GM-managed NET Architecture.");
    return {grant:existing?.grant};
  }
  const grant=needsGrant ? {actorId:actor.id,userId:run.userId,previous:actor.ownership[run.userId] ?? null} : existing?.grant;
  return {grant,reveal};
}

// Apply a takeover in one update per actor. If the scene write fails, restore
// the permissions that were in effect while the previous claims were active.
export async function saveControls(before:NodeControl[],after:NodeControl[],save:()=>Promise<unknown>,scene?:Scene) {
  const owner=CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
  const changes=new Map<Actor,{apply:Record<string,number|null>;undo:Record<string,number|null>}>();
  const key=(id:string,value:number|null)=>"ownership."+(value===null ? "-=" : "")+id;
  function plan(nodes:NodeControl[],other:NodeControl[],granting:boolean) {
    for (const {grant} of nodes) {
      if (!grant) continue;
      const {actorId,userId,previous}=grant;
      if (other.some(n=>n.grant?.actorId===actorId && n.grant.userId===userId)) continue;
      const actor=game.actors?.get(actorId);
      if (!actor) continue;
      const current=actor.ownership[userId] ?? null;
      if (current!==(granting ? previous : owner)) continue;
      const next=granting ? owner : previous;
      const change=changes.get(actor) ?? {apply:{},undo:{}};
      change.apply[key(userId,next)]=next;
      change.undo[key(userId,current)]=current;
      changes.set(actor,change);
    }
  }
  // The final outstanding claim for an actor/user pair owns the restoration.
  const shared=scene && before.some(node=>node.grant) ? otherGrants(scene) : [];
  plan(before,[...after,...shared],false);
  plan(after,before,true);
  const applied:Actor[]=[];
  try {
    for (const [actor,change] of changes) {
      applied.push(actor);
      await saveChecked(actor,change.apply);
    }
    await save();
  } catch (error) {
    for (const actor of applied.reverse()) {
      const {apply,undo}=changes.get(actor)!;
      const restore=Object.fromEntries(Object.entries(undo).filter(([path])=>{
        const id=path.split(".").at(-1)!.replace(/^-=/,"");
        return (actor.ownership[id] ?? null)===(apply[key(id,null)] ?? apply[key(id,owner)] ?? null);
      }));
      if (Object.keys(restore).length) await saveChecked(actor,restore).catch(console.error);
    }
    throw error;
  }
}
