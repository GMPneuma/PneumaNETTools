import type { SessionState } from "./net-session.js";

export interface NetRun {
  netOwner?:boolean;
  resident?:boolean;
  demon?:boolean;
  id: string;
  userId: string;
  bodyUuid: string;
  accessPointUuid?: string | null;
  exiting?: boolean;
  empExit?: boolean;
  virus?: import("./virus.js").VirusTask;
  avatarId: string;
  combatId: string | null;
  combatantId: string | null;
  opened: boolean;
  session?: SessionState;
  watchers: string[];
  grants: {userId: string; previous: number | null}[];
}

type SharedState = Pick<SessionState,"unlocked"|"identified"|"nodeControls"|"iceRez"|"portals"|"swarms"|"possessions">;
type Member = Omit<NetRun,"session"|"opened"|"watchers"|"grants"> & {session?:Omit<SessionState,keyof SharedState>};
type Party = Pick<NetRun,"opened"|"watchers"|"grants"> & {members:Member[]; shared?:SharedState};
const path="flags.pneuma-nettools.run";
export function ownerActorIds(scene:Scene):string[] {
  const ids=foundry.utils.getProperty(scene,"flags.pneuma-nettools.ownerActorIds");
  const legacy=foundry.utils.getProperty(scene,"flags.pneuma-nettools.ownerTokenId");
  const actorId=typeof legacy==="string" && scene.tokens.get(legacy)?.actorId;
  return [...new Set([...(Array.isArray(ids) ? ids : []),...(actorId ? [actorId] : [])])];
}

export function isResidentToken(scene:Scene,token:TokenDocument) {
  return !!token.actorId && ownerActorIds(scene).includes(token.actorId) &&
    !["runId","generatedIce","generatedDemon","generatedRoot","generatedObject"].some(key=>
      foundry.utils.getProperty(token,"flags.pneuma-nettools."+key));
}

export function residentTokens(scene:Scene) {
  if (!ownerActorIds(scene).length) return [];
  return Array.from(scene.tokens.values()).filter(token=>isResidentToken(scene,token));
}

// A spectator can borrow sight only from connected intruders, even when the
// spectator has independent Observer permission on a defender's world actor.
export function spectatorSight(token:TokenDocument,user:User) {
  if (user.isGM || !token.parent) return;
  const party=partyFor(token.parent);
  if (!party?.watchers.includes(user.id!)) return;
  return party.members.some(member=>!member.netOwner && member.avatarId===token.id) && !token.hidden && token.sight.enabled;
}

export function runnerBody(scene:Scene,run:NetRun,physical:Scene|undefined) {
  if (!run.resident) return physical?.tokens.find(token=>token.uuid===run.bodyUuid);
  const token=scene.tokens.get(run.avatarId);
  return token?.uuid===run.bodyUuid ? token : undefined;
}
const demonPath="flags.pneuma-nettools.demonSessions";
export const dormantPath="flags.pneuma-nettools.demonShared";
export const dormantShared=(scene:Scene)=>foundry.utils.getProperty(scene,dormantPath) as SharedState|undefined;
export const demonId=(token:TokenDocument)=>"demon-"+token.id;

// Use the same shared claims and personal exchange format without adding a
// Demon to the player list or giving it an avatar, visibility or a body.
export function demonRun(scene:Scene,token:TokenDocument,user:User,combat?:Combat):NetRun {
  const personal=foundry.utils.getProperty(scene,demonPath+"."+token.id) as Member["session"];
  const shared=partyFor(scene)?.shared ?? dormantShared(scene);
  return {id:demonId(token),demon:true,avatarId:token.id!,bodyUuid:token.uuid,userId:user.id!,
    opened:false,watchers:[],grants:[],combatId:combat?.id ?? null,combatantId:null,
    session:{unlocked:[],identified:[],nodeControls:[],programs:[],used:{},turnUses:{},...personal,...shared}};
}

function split(session:SessionState) {
  const {unlocked,identified,nodeControls,iceRez,portals,swarms,possessions,...personal}=session;
  return {shared:{unlocked,identified,nodeControls,...(iceRez ? {iceRez} : {}),
    ...(portals ? {portals} : {}),...(swarms ? {swarms} : {}),...(possessions ? {possessions} : {})},personal};
}

export function memberOf(run:NetRun):Member {
  const {watchers,grants,opened,session,...member}=run;
  return {...member,...(session ? {session:split(session).personal} : {})};
}

export function partyFor(scene:Scene):Party | undefined {
  const stored=foundry.utils.getProperty(scene,path) as Party|NetRun|undefined;
  if (!stored || "members" in stored) return stored;
  return {members:[memberOf(stored)],opened:stored.opened,watchers:stored.watchers,grants:stored.grants,
    shared:stored.session && split(stored.session).shared};
}

export function runnersFor(scene:Scene):NetRun[] {
  const party=partyFor(scene);
  if (!party) return [];
  return party.members.map(({session,...member})=>({...member,
    ...(member.netOwner && member.resident===undefined ? {resident:true} : {}),
    opened:party.opened,watchers:party.watchers,grants:party.grants,
    session:session || party.shared ? {unlocked:[],identified:[],nodeControls:[],programs:[],used:{},turnUses:{},...session,...party.shared} : undefined}));
}

export function sessionUpdate(scene:Scene,run:NetRun,session:SessionState) {
  const party=partyFor(scene);
  const {shared,personal}=split(session);
  if(run.demon)return {[party ? path+".shared" : dormantPath]:shared,[demonPath+"."+run.avatarId]:personal};
  if (!party?.members.some(member=>member.id===run.id)) throw Error("This runner is no longer connected.");
  return {[path+".shared"]:shared,[path+".members"]:party.members.map(member=>member.id===run.id ? {...member,session:personal} : member)};
}

export function nodeTurn(turn:string) {
  return turn || "world/"+Math.floor((game.time?.worldTime ?? 0)/3);
}
