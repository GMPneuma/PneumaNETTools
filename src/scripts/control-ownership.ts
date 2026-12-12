import { linksFor, physicalScene } from "./access.js";
import type { NetRun } from "./run-party.js";

type Grant = {actorId:string; userId:string; previous:number|null};
export type NodeControl = {id:string; owner?:string; total?:number; lastTurn?:string; grant?:Grant};

// A runner can only be connected once. Keep the original permission on every
// claim for the same actor so the last node released restores it after reload.
export async function controlGrant(scene:Scene,run:NetRun,uuid:string|undefined,controls:NodeControl[]) {
  const user=game.users?.get(run.userId);
  if (!uuid || run.demon || !user || user.isGM) return;
  const token=physicalScene(scene)?.tokens.find(candidate=>candidate.uuid===uuid);
  const actor=token?.baseActor ?? (token?.actorLink ? token.actor : undefined);
  if (!actor?.id) return;
  const existing=controls.find(node=>node.grant?.userId===run.userId && node.grant.actorId===actor.id);
  if (existing) return existing.grant;
  if (actor.testUserPermission(user,"OWNER")) return;
  // Never let a player redirect a GM permission grant by editing the source item.
  const architecture=linksFor(scene)?.architectureUuid;
  const item=architecture && await fromUuid(architecture);
  if (!(item instanceof Item) || game.users?.some(player=>!player.isGM && item.canUserModify?.(player,"update"))) {
    ui.notifications?.warn("Automatic Control Node ownership requires a GM-managed NET Architecture.");
    return;
  }
  return {actorId:actor.id,userId:run.userId,previous:actor.ownership[run.userId] ?? null};
}

// Apply a takeover in one update per actor. If the scene write fails, restore
// the permissions that were in effect while the previous claims were active.
export async function saveControls(before:NodeControl[],after:NodeControl[],save:()=>Promise<unknown>) {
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
  plan(before,after,false);
  plan(after,before,true);
  const applied:Actor[]=[];
  try {
    for (const [actor,change] of changes) {
      await actor.update(change.apply);
      applied.push(actor);
    }
    await save();
  } catch (error) {
    for (const actor of applied.reverse()) await actor.update(changes.get(actor)!.undo).catch(console.error);
    throw error;
  }
}
