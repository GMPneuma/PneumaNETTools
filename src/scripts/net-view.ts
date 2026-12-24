import {isResidentToken,residentTokens,runnersFor} from "./run-party.js";
import {enteredNetFloors,mapFor,revealedNetFloors,tokenRoom} from "./net-session.js";
import { netIceKind } from "./deck-ice.js";

let artworkFilter:PIXI.Filter|undefined;
export function netArtworkFilter() { return artworkFilter ??= new PIXI.Filter(); }

export function selectedRunner(scene:Scene,runs?:ReturnType<typeof runnersFor>) {
  if (!game.user?.isGM || canvas?.scene!==scene) return;
  const selected=canvas.tokens?.controlled;
  if (selected?.length!==1) return;
  const token=selected[0]?.document;
  if (token && (runs ?? runnersFor(scene)).some(run=>!run.netOwner && run.avatarId===token.id)) return token;
}

export function netView(scene:Scene) {
  const runs=runnersFor(scene);
  const user=game.user;
  const selected=selectedRunner(scene,runs);
  const mine=runs.filter(run=>!run.resident && run.userId===user?.id);
  const controlled=canvas?.scene===scene && canvas.tokens?.controlled?.length===1 ? canvas.tokens.controlled[0]?.document : undefined;
  const personal=mine.find(run=>run.avatarId===controlled?.id) ?? mine[0];
  const full=user?.isGM ? !selected : !!personal?.netOwner;
  const authorized=!!(user?.isGM || personal || (user && runs[0]?.watchers.includes(user.id!)));
  const defender=full && controlled && (isResidentToken(scene,controlled) || runs.some(run=>run.netOwner && run.avatarId===controlled.id));
  const avatar=selected ?? (defender ? controlled : personal && scene.tokens.get(personal.avatarId)) ??
    (full ? residentTokens(scene)[0] : undefined);
  const current=avatar && tokenRoom(scene,avatar)?.id;
  const known=full ? new Set(mapFor(scene)?.rooms.map(room=>room.id)) :
    authorized ? revealedNetFloors(scene,runs) : new Set<string>();
  if (current) known.add(current);
  const entered=full ? known : authorized ? enteredNetFloors(scene,runs) : new Set<string>();
  return {runs,full,authorized,current,known,entered,selected};
}

// Foundry checks visibility for every token in a perception pass. Share the
// floor lookup within that pass only, including clients without a vision source.
let pass:{scene:Scene;user:typeof game.user;view:ReturnType<typeof netView>}|undefined;
export function clearNetView() { pass=undefined; }

export function perceptionView(scene:Scene) {
  if (!pass || pass.scene!==scene || pass.user!==game.user) {
    pass={scene,user:game.user,view:netView(scene)};
    queueMicrotask(clearNetView);
  }
  return pass.view;
}

export function shadeDetected(token:TokenDocument,view:ReturnType<typeof netView>,floorId?:string) {
  if (view.full || String(token.actor?.type).toLowerCase()!=="blackice" || netIceKind(token)!=="shade") return true;
  const floor=floorId ?? (token.parent && tokenRoom(token.parent,token)?.id) ??
    String(foundry.utils.getProperty(token,"flags.pneuma-nettools.generatedIce.floorId") ?? "");
  const id=token.id;
  return view.entered.has(floor) || !!id && view.runs.some(run=>!run.netOwner && run.session?.detectedShades?.includes(id));
}

export function netTokenVisibility(token:TokenDocument):boolean|undefined {
  const scene=token.parent;
  if (!scene || !mapFor(scene)?.rooms?.length) return;
  const view=perceptionView(scene);
  const {full,authorized,known,runs,selected}=view;
  const flags=token.flags?.["pneuma-nettools"];
  const generated=["generatedIce","generatedDemon","generatedObject","generatedRoot"].some(key=>
    foundry.utils.getProperty(flags ?? {},key));
  const participant=runs.find(run=>run.avatarId===token.id);
  const deployed=foundry.utils.getProperty(token,"flags."+(game.system?.id ?? "cyberpunk-red-core")+".netrunnerTokenId");
  if (!generated && !participant && !deployed && !isResidentToken(scene,token)) {
    if (selected && (token.hidden || !known.has(tokenRoom(scene,token)?.id ?? ""))) return false;
    return;
  }
  if (full) return token.hidden ? undefined : true;
  if (!authorized || token.hidden) return false;
  if (selected && token!==selected && foundry.utils.getProperty(flags ?? {},"stealthUserId")) return false;
  if (participant && !participant.netOwner) return true;
  const floor=tokenRoom(scene,token);
  return !!floor && known.has(floor.id) && shadeDetected(token,view,floor.id);
}
