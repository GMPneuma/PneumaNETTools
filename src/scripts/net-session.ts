import {saveChecked} from "./persistence.js";
import { networkName } from "./network.js";
import {brainMultiplier,gear} from "./deck-gear.js";
import {offerDamage, type PendingDamage} from "./net-damage.js";
import { nodeTurn, runnersFor, runnerBody, sessionUpdate } from "./run-party.js";
import {preparePlayerControl,saveControls,type NodeControl} from "./control-ownership.js";
import { activeDefender, activeProgram, activeReflector, brainDamageReduction, runnerHpPath, changeProgram, derezBoosters, installedPrograms, isSuperballs, nativeNetRoll, nativeProgramClass, nativeRezDamage, rezzedBoosters } from "./native-net.js";
import { netIceKind } from "./deck-ice.js";
import { finishExchange, netActionContent, openExchange, type NetExchange } from "./net-exchange.js";
import { passwordInfo } from "./obstacle.js";
import { linksFor, meatspaceCombat, physicalScene } from "./access.js";
import { builtLayout, readArchitecture } from "./architecture-model.js";
import { objectCatalog,passwordKinds } from "./architecture-catalog.js";
import { netDefinitions } from "./reference-settings.js";
import { stockMechanics, type Mechanics, type Outcome, type targets } from "./reference-mechanics.js";
import type { Command } from "./run-channel.js";
import {discoverJournal,discoveryPage,type PathfinderCard} from "./pathfinder.js";
import {grantPageAccess,linkedPage} from "./journal-pages.js";
import { netCheck, netRollOptions, withNetLuck, type NetDamageRoll, type NetRoll, type NetRollOptions } from "./net-roll.js";
import { applyProgramEffect, iceCheckModifier, igniteRunner, pursuingIce, slidePastIce } from "./black-ice.js";
import { breakNetStealth, programCheckAdjustment } from "./net-stealth.js";
import type { NetRun } from "./run.js";
import { netRestricted, planNetEffects } from "./net-effects.js";
import { isAP } from "./netarch/model.js";
import {activePossessions,borrowedPrograms,effectivePrograms,isMary,maryDetonation,netRunnerActor,portalOnRoute,portalOpen,programOwner,programPossessed,swarmLocked,type Portal,type Possession,type Swarm} from "./progmas.js";
import {deployedBy} from "./deck-ice.js";

const scope = "flags.pneuma-nettools.";
const revealedFloorsPath = scope+"run.revealedFloors";
const enteredFloorsPath = scope+"run.enteredFloors";
const get = (document:object, path:string) => foundry.utils.getProperty(document,path);
type TargetKind = keyof typeof targets;
type Room = {id:string; parentId:string|null; depth?:number; branch?:string; x:number; y:number; regionId?:string; bounds?:[number,number,number,number]};
type RunMap = {entryId:string; rootFloorId?:string; rooms:Room[]; floorColor?:string|null};
type Activity = NonNullable<Command["activity"]>;
type ProgramState = {id:string; rez?:number};
export interface SessionState {
  unlocked:string[];
  identified:string[];
  files?:{id:string;title:string;journalPageUuid?:string}[];
  discoveryPageUuid?:string;
  nodeControls:NodeControl[];
  programs:ProgramState[];
  used:Record<string,number>;
  turnUses:Record<string,{turn:string;count:number}>;
  iceRez?:Record<string,number>;
  status?:string;
  cloak?:number;
  scoutedFloors?:string[];
  pendingScouts?:{key:string;messageId?:string;originId:string;raw:string[];total?:number}[];
  detectedShades?:string[];
  multishot?:{turn:string;remaining:number};
  scrambled?:{turn:string;programId:string};
  portals?:Portal[];
  possessions?:Possession[];
  swarms?:Swarm[];
  exchange?:NetExchange | null;
}
export const freshState = ():SessionState => ({
  unlocked:[],identified:[],nodeControls:[],programs:[],used:{},turnUses:{},
});

export function mapFor(scene:Scene) {
  return get(scene,scope+"runMap") as RunMap | undefined;
}

// Long architectures are laid out horizontally. Keep candidates in original
// floor order and let Foundry test exact shapes and elevation for each match.
const columns=new WeakMap<Scene,{rooms:Room[];width:number;cells:Map<number,Room[]>|null}>();
export function invalidateRooms(scene:Scene) { columns.delete(scene); }

function roomsAtX(scene:Scene,rooms:Room[],x:number) {
  if (rooms.length<8) return rooms;
  let index=columns.get(scene);
  if (index?.rooms!==rooms) {
    const width=Math.max(1,scene.grid.size*8);
    if (!Number.isFinite(width)) return rooms;
    const cells=new Map<number,Room[]>();
    index={rooms,width,cells};
    columns.set(scene,index);
    for (const room of rooms) {
      const bounds=roomBounds(scene,room);
      // Legacy or unusually wide regions use the original exact search.
      if (!bounds || !Number.isSafeInteger(Math.floor(bounds[0]/width)) || !Number.isSafeInteger(Math.floor(bounds[2]/width)) || bounds[2]-bounds[0]>64*width) {
        index.cells=null;
        break;
      }
      for (let n=Math.floor(bounds[0]/width);n<=Math.floor(bounds[2]/width);n++) {
        const group=cells.get(n) ?? [];
        group.push(room);
        cells.set(n,group);
      }
    }
  }
  return index.cells ? index.cells.get(Math.floor(x/index.width)) ?? [] : rooms;
}

export function roomAt(scene:Scene,x:number,y:number,elevation=0) {
  const rooms=mapFor(scene)?.rooms;
  return rooms && roomsAtX(scene,rooms,x).find(room=>{
    if (room.regionId) return scene.regions.get(room.regionId)?.testPoint({x,y,elevation});
    if (!room.bounds) return false;
    const [left,top,right,bottom] = room.bounds;
    return x>=left && x<right && y>=top && y<bottom;
  });
}

export function roomBounds(scene:Scene,room:Room): Room["bounds"] {
  const bounds = room.regionId ? scene.regions.get(room.regionId)?.bounds : undefined;
  return bounds ? [bounds.left,bounds.top,bounds.right,bounds.bottom] : room.bounds;
}

export function tokenRoom(scene:Scene,token:TokenDocument,position?:TokenDocument.Dimensions3D) {
  // Foundry animates prepared coordinates after the destination is already in the source.
  const {x: left,y: top,elevation: baseElevation,width,height,shape} = token._source;
  const {x,y,elevation} = token.getCenterPoint({x:left,y:top,elevation:baseElevation,width,height,shape:shape as TokenDocument.Dimensions3D["shape"],...position});
  return roomAt(scene,x,y,elevation);
}

export const avatarRoom = (scene:Scene,run:NetRun) => {
  const token=scene.tokens.get(run.avatarId);
  return token && tokenRoom(scene,token);
};

export function adjacentRooms(scene:Scene, origin:Room) {
  return mapFor(scene)?.rooms.filter(room=>room.id===origin.parentId || room.parentId===origin.id) ?? [];
}

export { activeProgram, installedPrograms, nativeProgramClass } from "./native-net.js";

type FloorObject = {kind:string; floorId:string; objectId?:string; slot?:number};

export function tileObject(tile:TileDocument) {
  return get(tile,scope+"generated") as FloorObject | undefined;
}

export function tokenObject(token:TokenDocument) {
  return get(token,scope+"generatedObject") as FloorObject | undefined;
}

function objectTokenFloor(scene:Scene,token:TokenDocument) {
  if (!mapFor(scene)?.rooms.some(room=>room.regionId)) return tokenObject(token)?.floorId;
  return tokenRoom(scene,token)?.id;
}

export function netFloorObjects(scene:Scene,include?:(marker:FloorObject,id:string)=>boolean) {
  return [
    ...Array.from(scene.tokens).flatMap(doc=>{
      const marker=tokenObject(doc);
      return marker && (!include || include(marker,doc.id!)) ? [{doc,marker,floorId:objectTokenFloor(scene,doc)}] : [];
    }),
    ...Array.from(scene.tiles).flatMap(doc=>{
      const marker=tileObject(doc);
      return marker && (!include || include(marker,doc.id!)) ? [{doc,marker,floorId:tileFloor(scene,doc)}] : [];
    }),
  ];
}

export function tileFloor(scene:Scene,tile:TileDocument) {
  if (!mapFor(scene)?.rooms.some(room=>room.regionId)) return tileObject(tile)?.floorId;
  return roomAt(scene,tile.x+tile.width/2,tile.y+tile.height/2,tile.elevation)?.id;
}

export function netPassage(wall: WallDocument) {
  const data = get(wall,scope+"generated") as {kind:string; source:string; destination:string} | undefined;
  return data?.kind === "passage" ? data : undefined;
}

export function hasNetPassages(scene: Scene) {
  return Array.from(scene.walls ?? []).some(netPassage);
}

export function visitedNetFloors(token: TokenDocument): string[] {
  const visited = get(token,scope+"visitedFloors");
  return Array.isArray(visited) ? visited : [];
}

export function enteredNetFloors(scene: Scene, runs = runnersFor(scene)) {
  const stored = get(scene,enteredFloorsPath);
  const floors = new Set<string>(Array.isArray(stored) ? stored : []);
  for (const run of runs) {
    if (run.netOwner) continue;
    const avatar = scene.tokens.get(run.avatarId);
    if (avatar) for (const floor of visitedNetFloors(avatar)) floors.add(floor);
  }
  return floors;
}

export function revealedNetFloors(scene: Scene, runs = runnersFor(scene)) {
  const floors = enteredNetFloors(scene,runs);
  const stored = get(scene,revealedFloorsPath);
  if (Array.isArray(stored)) for (const floor of stored) floors.add(floor);
  for (const run of runs) {
    if (run.netOwner) continue;
    for (const floor of run.session?.scoutedFloors ?? []) floors.add(floor);
  }
  return floors;
}

export function netRevealUpdate(scene: Scene, floors: string[], entered = false) {
  if (!floors.length) return {};
  return {
    [revealedFloorsPath]:Array.from(new Set([...revealedNetFloors(scene),...floors])),
    ...(entered ? {[enteredFloorsPath]:Array.from(new Set([...enteredNetFloors(scene),...floors]))} : {}),
  };
}

export function netObjectOnRevealedFloor(scene: Scene, token: TokenDocument, revealed: ReadonlySet<string> | "all") {
  const marker = tokenObject(token) ?? rootObject(token) ??
    (get(token,scope+"generatedIce") as FloorObject | undefined);
  if (!marker) return false;
  if (revealed==="all" || revealed.has(marker.floorId)) return true;
  const occupied = tokenRoom(scene,token);
  return !!occupied && revealed.has(occupied.id);
}

function passwordsByFloor(scene:Scene,unlocked:string[]) {
  const kinds=passwordKinds();
  const opened=new Set(unlocked);
  const passwords=new Map<string,ReturnType<typeof netFloorObjects>>();
  for (const object of netFloorObjects(scene,(marker,id)=>kinds.has(marker.kind) && !opened.has(id))) {
    if (!object.floorId) continue;
    const group=passwords.get(object.floorId) ?? [];
    group.push(object);
    passwords.set(object.floorId,group);
  }
  return passwords;
}

export function floorPasswords(scene:Scene,floorId:string,unlocked:string[]) {
  return passwordsByFloor(scene,unlocked).get(floorId) ?? [];
}

export function netMoveBlock(scene:Scene,run:NetRun,actor:Actor,origin:Room,destination:Room) {
  if (run.demon) return;
  if (origin.parentId===destination.id && trappedByPortal(scene,run,destination.id))
    return "The Portal closed. This NET obstruction blocks your return.";
  if (destination.parentId!==origin.id) return;
  if (netRestricted(actor,"restrictMovement")) return "An active NET effect blocks movement deeper into the NET.";
  if (!run.netOwner && !(run.opened && passwordInfo(scene)) && !portalPassage(scene,run,origin.id))
    return "Backdoor this floor's Password before advancing.";
}

export function portalPassage(scene:Scene,run:NetRun,floorId:string) {
  return floorPasswords(scene,floorId,run.session?.unlocked ?? []).every(({doc})=>
    (run.session?.portals ?? []).some(portal=>portal.obstruction===doc.id && portalOpen(scene,portal,run.avatarId)));
}

export function trappedByPortal(scene:Scene,run:NetRun,floorId?:string) {
  if (run.netOwner) return false;
  return portalOnRoute(scene,run).some(portal=>(floorId===undefined || portal.floor===floorId) &&
    !(run.session?.portals ?? []).some(other=>other.obstruction===portal.obstruction && portalOpen(scene,other,run.avatarId)));
}

export function passageMovementUpdates(scene:Scene,unlocked:string[]) {
  const changes: {_id:string; move:WallDocument["move"]}[] = [];
  const passwords=passwordsByFloor(scene,unlocked);
  for (const wall of scene.walls) {
    const passage=netPassage(wall);
    if (!passage) continue;
    const move=passwords.has(passage.source) ? CONST.WALL_MOVEMENT_TYPES.NORMAL : CONST.WALL_MOVEMENT_TYPES.NONE;
    if (wall.move!==move) changes.push({_id:wall.id!,move});
  }
  return changes;
}

export async function revealPathfinder(scene:Scene,run:NetRun,command:Command) {
  const message=command.messageId ? game.messages?.get(command.messageId) : undefined;
  const card=message && get(message,scope+"pathfinder") as PathfinderCard|undefined;
  const state=run.session;
  const pending=state?.pendingScouts?.find(row=>row.key===card?.key);
  if (!message || !message.author?.isGM || !card || card.sceneId!==scene.id || card.runId!==run.id ||
      card.resolved!==undefined || !state || !pending || run.exiting) throw Error("This Pathfinder roll is no longer pending.");
  const origin=mapFor(scene)?.rooms.find(room=>room.id===pending.originId);
  if (!origin) throw Error("The Pathfinder starting floor is missing.");
  const levels=command.levels;
  if (levels!==undefined && (!Number.isSafeInteger(levels) || levels<0)) throw Error("Enter a whole number of levels starting at zero.");
  const floors=levels===undefined ? pending.raw : pathfinderFloors(scene,origin,state,Infinity,await objectsFor(scene),levels);
  state.pendingScouts=state.pendingScouts!.filter(row=>row.key!==card.key);
  state.scoutedFloors=Array.from(new Set([...(state.scoutedFloors ?? []),...floors]));
  if ((pending.total ?? 0)>=14 && !run.netOwner) {
    const scouted=new Set(floors);
    const detected=scene.tokens.filter(token=>String(token.actor?.type).toLowerCase()==="blackice" &&
      netIceKind(token)==="shade" && scouted.has(tokenRoom(scene,token)?.id ?? ""));
    state.detectedShades=Array.from(new Set([...(state.detectedShades ?? []),...detected.flatMap(token=>token.id ? [token.id] : [])]));
  }
  await saveChecked(scene,{...sessionUpdate(scene,run,state),...netRevealUpdate(scene,run.netOwner ? [] : floors)});
  await message.update({[scope+"pathfinder.resolved"]:floors.length});
}

function pathfinderFloors(scene:Scene,origin:Room,state:SessionState,check:number,architecture: Awaited<ReturnType<typeof objectsFor>>,levels?:number) {
  const floors:string[] = [];
  const savedById=new Map(architecture.floors.map(floor=>[floor.id,floor]));
  const savedByPosition=new Map(architecture.floors.map(floor=>[floor.depth+":"+floor.branch,floor]));
  const passwords=passwordsByFloor(scene,state.unlocked);
  const children=new Map<string,Room[]>();
  for (const room of mapFor(scene)?.rooms ?? []) {
    if (!room.parentId) continue;
    const siblings=children.get(room.parentId) ?? [];
    siblings.push(room);
    children.set(room.parentId,siblings);
  }
  const visited=new Set([origin.id]);
  const search=[{room:origin,distance:0}];
  for (const {room,distance} of search) {
    if (levels!==undefined && distance>=levels) continue;
    const blocked=levels===undefined && (passwords.get(room.id) ?? []).some(({marker})=>{
      const floor=savedById.get(marker.floorId) ?? savedByPosition.get(room.depth+":"+room.branch);
      const object=placedObject(floor,marker);
      return !/^\d+$/.test(object.dv) || Number(object.dv)>check;
    });
    if (blocked) continue;
    for (const child of children.get(room.id) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      if (floors.length>=check) return floors;
      floors.push(child.id);
      search.push({room:child,distance:distance+1});
    }
  }
  return floors;
}

export function rootObject(token:TokenDocument) {
  return get(token,scope+"generatedRoot") as {kind:"root";floorId:string} | undefined;
}

async function grantFileAccess(run:NetRun,uuid:string) {
  const user=game.users?.get(run.userId);
  if (!game.user?.isActiveGM || !user || user.isGM) return;
  // Only world pages selected on the saved File can receive a grant.
  const page=linkedPage(uuid);
  if (!page) {
    ui.notifications?.warn("Eye-Dee succeeded, but the File's linked Journal Page is unavailable.");
    return;
  }
  await grantPageAccess(page,user);
}

async function objectsFor(scene:Scene) {
  const uuid=linksFor(scene)?.architectureUuid;
  const built=builtLayout(scene,uuid);
  if (built) return built;
  const item=uuid && await fromUuid(uuid);
  if (!(item instanceof Item) || String(item.type)!=="netarch") throw Error("The linked architecture is unavailable.");
  return readArchitecture(item);
}

const slug = (name:string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-");

async function interceptBrainDamage(scene:Scene,run:NetRun,defender:Actor,tokenId:string,messageId:string) {
  const combat=(run.combatId ? game.combats?.get(run.combatId) : undefined) ?? meatspaceCombat(scene,true);
  const path=scope+"shieldHits";
  const defenderRun=runnersFor(scene).find(member=>member.avatarId===tokenId);
  const key=(defender.uuid ?? defenderRun?.bodyUuid ?? tokenId).replaceAll(".","_")+"_";
  const hits=combat && get(combat,path) as Record<string,{messageId:string;name:string}>|undefined;
  const previous=Object.entries(hits ?? {}).find(([id,hit])=>id.startsWith(key) && hit.messageId===messageId);
  if (previous) return previous[1].name;
  const shield=activeDefender(defender,"shield",effectivePrograms(defender,scene));
  if (!shield || hits?.[key+shield.id]) return;
  const flag=path+"."+key+shield.id;
  if (combat) await combat.update({[flag]:{messageId,name:shield.name}});
  try { await changeProgram(programOwner(defender,shield),shield,false); }
  catch (error) { if (combat) await combat.update({[path+".-="+key+shield.id]:null}); throw error; }
  return shield.name;
}

export function programProfile(program:Item, definitions=netDefinitions("programs")) {
  const name=program.name.toLowerCase();
  return definitions.find(entry=>entry.name.toLowerCase()===name || entry.id===slug(name));
}

function profileFor(activity:Activity,program?:Item,definitions?:ReturnType<typeof netDefinitions>) {
  if (activity.id==="activate-program") {
    if (!program) throw Error("Choose a program installed on the equipped deck.");
    const definition=programProfile(program,definitions);
    const native=nativeProgramClass(program);
    if (!definition?.mechanics && !native) throw Error("Configure this installed program in NETTools Programs first.");
    const hostile=get(program,"system.class")==="antipersonnelattacker";
    const attacking=native==="Attacker" || !native && definition?.programClass==="Attacker";
    const damageTargets=hostile ? ["netrunner"] as const : ["program","ice"] as const;
    const damage=damageTargets.flatMap(target=>{
      const value=String(get(program,"system.damage."+(target==="ice" ? "blackIce" : "standard")) ?? "");
      const operation=hostile ? "brainDamage" : "rezDamage";
      return value && value!=="0" ? [{operation,target,value} as Outcome] : [];
    });
    const mechanics:Mechanics=definition?.mechanics ?? {
      actionCost:1,check:attacking ? "programAttack" : "none",
      targets:attacking ? [...damageTargets] : ["self"],outcomes:attacking ? damage : [],
    };
    return {id:definition?.id ?? slug(program.name),name:program.name,effect:definition?.effect,
      programClass:native ?? definition?.programClass,mechanics};
  }
  const definition=netDefinitions("netActions").find(entry=>entry.id===activity.id);
  if (!definition?.mechanics) throw Error("This NET Action has no configured mechanics.");
  return definition;
}

export function activityNeedsRoll(actor:Actor,activity:Activity,run:NetRun) {
  if (activity.id==="move" || activity.id==="direct-ice" || activity.id==="control" && activity.target && run.session?.nodeControls?.some(node=>node.id===activity.target && node.owner===run.id)) return false;
  const program=activity.program ? installedPrograms(actor).find(item=>item.id===activity.program) : undefined;
  const check=profileFor(activity,program).mechanics?.check;
  return !!check && check!=="none" && check!=="gm";
}

export function activityActionCost(id:string,program?:Item,definitions?:ReturnType<typeof netDefinitions>) {
  return profileFor({id},program,definitions).mechanics?.actionCost;
}

export const isBolt=(item:Item)=>/bolt/i.test(item.name);

const evaluateOutcome = async (formula:string) => {
  if (!/^[+-]?(?:\d{0,2}d\d{1,3}|\d{1,4})$/i.test(formula.trim())) throw Error("Use a signed integer or one dice term in the mechanics catalog.");
  return new Roll(formula).evaluate();
};

type ResolvedTarget = {kind:TargetKind; name:string; dv?:number; actor?:Actor; program?:Item; id?:string; demon?:boolean; tokenUuid?:string; journalPageUuid?:string; stats?:Record<string,string|number>};

function placedObject(floor:Awaited<ReturnType<typeof objectsFor>>["floors"][number]|undefined,marker:FloorObject) {
  const object=floor?.objects.find(candidate=>candidate.id===marker.objectId) ?? (marker.slot===undefined ? undefined : floor?.objects[marker.slot]);
  if (!object) throw Error("Save and rebuild this architecture to identify this object.");
  return object;
}

function objectTarget(id:string,marker:FloorObject,draft:Awaited<ReturnType<typeof objectsFor>>,room:Room):ResolvedTarget {
  const floor=draft.floors.find(candidate=>candidate.id===marker?.floorId) ??
    draft.floors.find(candidate=>candidate.depth===room.depth && candidate.branch===room.branch);
  if (marker?.kind==="root" && floor?.id===draft.rootId) return {kind:"architecture",name:"Root"};
  const object=placedObject(floor,marker);
  const entry=objectCatalog(false).find(candidate=>candidate.id===object.kind);
  const kind=entry?.template ?? object.kind;
  const targetKind=kind==="controlnode" ? "node" : kind==="password" || kind==="file" ? kind :
    entry?.group==="Black ICE" || kind==="blackice" || entry?.group==="Demon" || kind==="demon" ? "ice" : undefined;
  if (!targetKind) throw Error("This floor object has no supported NET target type.");
  const stats=Object.fromEntries(entry?.fields.filter(field=>!field.instanceOnly && field.initial!=="")
    .map(field=>[field.key,field.initial]) ?? []);
  Object.assign(stats,object.properties);
  return {kind:targetKind,name:String(object.properties.name || entry?.label || marker.kind),
    journalPageUuid:typeof object.properties.journalPageUuid==="string" ? object.properties.journalPageUuid : undefined,
    id,demon:entry?.group==="Demon" || kind==="demon",dv:/^\d+$/.test(object.dv) ? Number(object.dv) : undefined,tokenUuid:String(object.properties.tokenUuid ?? ""),stats};
}

function legacyControlDeviceUuid(scene:Scene,id:string,draft:Awaited<ReturnType<typeof objectsFor>>) {
  const token=scene.tokens.get(id), tile=scene.tiles.get(id);
  const marker=token ? tokenObject(token) : tile ? tileObject(tile) : undefined;
  if (!marker) return;
  const rooms=mapFor(scene)?.rooms;
  const floorId=token ? objectTokenFloor(scene,token) : tile ? tileFloor(scene,tile) : undefined;
  const room=rooms?.find(room=>room.id===floorId) ?? rooms?.find(room=>room.id===marker.floorId);
  if (!room) return;
  const target=objectTarget(id,marker,draft,room);
  return target.kind==="node" ? target.tokenUuid : undefined;
}

export async function controlDeviceUuid(scene:Scene,claim:NodeControl) {
  return claim.deviceUuid ?? legacyControlDeviceUuid(scene,claim.id,await objectsFor(scene));
}

export function controlDeviceUuidSync(scene:Scene,claim:NodeControl) {
  if (claim.deviceUuid!==undefined) return claim.deviceUuid;
  const source=linksFor(scene)?.architectureUuid;
  const built=builtLayout(scene,source);
  if (built) return legacyControlDeviceUuid(scene,claim.id,built);
  const item=source && typeof fromUuidSync==="function" ? fromUuidSync(source) : undefined;
  if (item && item instanceof Item && String(item.type)==="netarch") return legacyControlDeviceUuid(scene,claim.id,readArchitecture(item));
}

export async function linkedDeviceNodes(scene:Scene,claims:readonly NodeControl[],deviceUuid:string) {
  const linked=claims.filter(claim=>claim.deviceUuid===deviceUuid);
  const legacy=claims.filter(claim=>claim.deviceUuid===undefined);
  if (!legacy.length) return linked;
  if (!mapFor(scene)?.rooms.length) return linked;
  const draft=await objectsFor(scene);
  return linked.concat(legacy.filter(({id})=>legacyControlDeviceUuid(scene,id,draft)===deviceUuid));
}

export async function planActivity(scene:Scene,run:NetRun,actor:Actor,activity:Activity,turn:string, verify:()=>void, resolution?:{exchange:NetExchange;user:User;damage?:PendingDamage},rollInput?:NetRollOptions) {
  const state=foundry.utils.deepClone(run.session ?? freshState());
  if (!mapFor(scene)) throw Error("Rebuild the NetSpace scene before using these actions.");
  const origin=avatarRoom(scene,run);
  if (activity.id==="move" && state.multishot?.turn===nodeTurn(turn) && state.multishot.remaining)
    throw Error("Use a Bolt or finish Multishot first.");
  const member=activity.sourceAvatar ? runnersFor(scene).find(row=>row.avatarId===activity.sourceAvatar && !row.exiting) : undefined;
  const borrowed=member && borrowedPrograms(scene,run,turn).find(entry=>entry.owner.id===member.id && entry.item.id===activity.program);
  const possession=member && activePossessions(scene,run).find(link=>link.controller===run.id && link.victim===member.id && link.program===activity.program);
  const programActor=borrowed?.actor ?? (possession && member && netRunnerActor(scene,member)) ?? actor;
  if (activity.sourceAvatar && !borrowed && !possession) throw Error("You no longer control that program.");
  const program=installedPrograms(programActor).find(item=>item.id===activity.program);
  if (activity.program && !program) throw Error("Choose a program installed on the equipped deck.");
  if (activity.id==="move") {
    const destination=origin && adjacentRooms(scene,origin).find(room=>room.id===activity.target);
    if (!origin || !destination) throw Error("Choose a connected floor.");
    const blocked=netMoveBlock(scene,run,actor,origin,destination);
    if (blocked) throw Error(blocked);
    return {cost:0, apply:async()=>{
      const token=scene.tokens.get(run.avatarId);
      if (!token) throw Error("The NET avatar is unavailable.");
      verify();
      await token.update({x:destination.x,y:destination.y});
    }};
  }

  const activeDefinitions=activity.id==="activate-program" ? netDefinitions("programs") : undefined;
  const definition=profileFor(activity,program,activeDefinitions), mechanics=definition.mechanics!;
  const profileId=definition.id ?? activity.id;
  const portal=profileId==="portal";
  const linkedCombat=run.combatId ? game.combats?.get(run.combatId) : undefined;
  const scrambled=!resolution && activity.id==="activate-program" && netRestricted(actor,"randomizeProgram");
  if (scrambled) {
    if (state.scrambled?.turn!==nodeTurn(turn) || state.scrambled.programId!==program?.id)
      throw Error("Use the randomized activation from the runner's menu.");
    delete state.scrambled;
  }
  if (!resolution && program && !activity.sourceAvatar && (swarmLocked(run,program,linkedCombat) ||
    activity.id==="deactivate-program" && programPossessed(scene,run,program)))
    throw Error("An enemy program prevents that program change.");
  const multishot=profileId==="multishot";
  const boltCount=state.multishot?.turn===nodeTurn(turn) ? state.multishot.remaining : 0;
  const freeBolt=!resolution && activity.id==="activate-program" && !!boltCount && !!program && isBolt(program);
  if (!resolution && boltCount && !freeBolt)
    throw Error("Use a Bolt or finish Multishot first.");
  if (multishot && !installedPrograms(actor).some(isBolt)) throw Error("Install a Bolt program to use Multishot.");
  const limitsKey=activity.id==="activate-program" && program ? program.id! : profileId;
  if (mechanics.usesPerRun !== undefined && (state.used[limitsKey] ?? 0)>=mechanics.usesPerRun) throw Error("This entry has reached its use limit for the run.");
  const lastUse=state.turnUses[limitsKey];
  const turnCount=lastUse?.turn===turn ? lastUse.count : 0;
  const slidingAction=activity.id==="slide";
  if (slidingAction && netRestricted(actor,"restrictSlide")) throw Error("An active NET effect blocks Slide this turn.");
  if (program && nativeProgramClass(program)==="Black ICE" && netRestricted(actor,"restrictIcePrograms"))
    throw Error("An active NET effect blocks activating or derezzing Black ICE this turn.");
  const overTurnLimit=!!turn && mechanics.usesPerTurn !== undefined && turnCount>=mechanics.usesPerTurn;
  const superballs=overTurnLimit && slidingAction ? effectivePrograms(actor,scene).find(isSuperballs) : undefined;
  if (overTurnLimit && !superballs) throw Error("This entry has reached its use limit for this turn.");
  const active=program && activeProgram(program,state.programs);
  if (activity.id==="deactivate-program" && (!active || possession)) throw Error("Choose a program you can derez.");
  if (activity.id==="activate-program" && active && !possession) throw Error("This program is already active.");
  if (program && activity.id==="activate-program" && mechanics.activeCopies !== undefined) {
    const copies=installedPrograms(actor).filter(item=>item.name===program.name && activeProgram(item,state.programs));
    if (copies.length>=mechanics.activeCopies) throw Error("This program has reached its active-copy limit.");
  }

  let target:ResolvedTarget;
  if (activity.target) {
    const tile=scene.tiles.get(activity.target);
    const token=scene.tokens.get(activity.target);
    const root = token && rootObject(token);
    const marker = token && tokenObject(token);
    if (root) {
      if (!origin || token.hidden || tokenRoom(scene,token)?.id !== origin.id)
        throw Error("Choose the Root on the runner's floor.");
      target={kind:"architecture",name:token.name,id:token.id!};
    } else if (token && marker) {
      if (!origin || token.hidden || objectTokenFloor(scene,token)!==origin.id) throw Error("Choose a visible object on the runner's floor.");
      target=objectTarget(token.id!,marker,await objectsFor(scene),origin);
    } else if (tile) {
      if (!origin || tile.hidden || tileFloor(scene,tile)!==origin.id) throw Error("Choose a visible object on the runner's floor.");
      const marker=tileObject(tile);
      if (!marker) throw Error("Choose a visible NET object.");
      target=objectTarget(tile.id!,marker,await objectsFor(scene),origin);
    } else if (token?.actor && token.id!==run.avatarId && !token.hidden &&
        tokenRoom(scene,token)?.id===origin?.id && origin) {
      const participant=runnersFor(scene).find(member=>member.avatarId===token.id);
      const defender=participant ? runnerBody(scene,participant,physicalScene(scene))?.actor : token.actor;
      if (!defender) throw Error("The defender’s body is unavailable.");
      const isIce=String(defender.type).toLowerCase()==="blackice" || String(defender.type)==="demon";
      const programTarget=activity.targetProgram && installedPrograms(defender).find(item=>item.id===activity.targetProgram);
      if (activity.targetProgram && (!programTarget || !activeProgram(programTarget) || isIce)) throw Error("Choose an active program on the defender’s deck.");
      target=programTarget ? {kind:"program",name:programTarget.name,actor:defender,program:programTarget,id:token.id!} :
        {kind:isIce ? "ice" : "netrunner",name:token.name,actor:defender,id:token.id!,demon:String(defender.type)==="demon"};
    } else throw Error("Choose a target on the runner's floor.");
  } else if (activity.id==="deactivate-program" && program) {
    target={kind:"program",name:program.name,id:program.id!};
  } else {
    const kind=mechanics.targets.includes("self") ? "self" : "architecture";
    target={kind,name:kind==="self" ? actor.name : networkName(scene)};
  }
  if (!mechanics.targets.includes(target.kind)) throw Error("Choose a valid target for this NET action.");
  if (portal && (!target.id || state.unlocked.includes(target.id))) throw Error("Choose a closed NET obstruction.");
  const targetRun=target.id && runnersFor(scene).find(member=>member.avatarId===target.id && member.id!==run.id);
  const targetIce=target.kind==="ice" && target.id ? scene.tokens.get(target.id) : undefined;
  const deployed=targetIce && deployedBy(targetIce);
  if (profileId==="swarm" && !targetRun) throw Error("Choose a connected runner.");
  if (profileId==="possessor" && (!(targetRun && target.program || deployed) ||
    activePossessions(scene,run).some(link=>link.victim===(deployed?.run.id ?? (targetRun && targetRun.id)) &&
      link.program===(deployed?.item.id ?? target.program?.id)))) throw Error("Choose a rezzed enemy program available to possess.");
  if (activity.id==="virus" && !target.id && !activity.target) throw Error("Choose the Root on the runner's floor.");
  if (target.kind==="ice" && target.id && (target.actor ? get(target.actor,"system.stats.rez.value") : state.iceRez?.[target.id])===0) throw Error("This Black ICE or Demon is already derezzed.");
  if (activity.id==="backdoor" && state.unlocked.includes(target.id!)) throw Error("This Password is already open.");
  const control=activity.id==="control" && target.kind==="node";
  const node=control ? state.nodeControls.find(row=>row.id===target.id) : undefined;
  const isDevice=node?.owner===run.id;
  const linkedDevice=control ? physicalScene(scene)?.tokens.find(token=>token.uuid===target.tokenUuid) : undefined;
  if (isAP(linkedDevice)) throw Error("This Control Node is linked to an Access Point. Ask the GM to change the link.");
  if (isDevice && target.tokenUuid && !run.demon) throw Error("Use the linked token to operate this device.");
  const sceneTools=linkedDevice && game.modules?.get("pneuma-scenetools") as {active?:boolean;api?:{
    hazardCounter?:{hasControl?(token:TokenDocument):boolean};
  }}|undefined;
  if (linkedDevice && sceneTools?.active && sceneTools.api?.hazardCounter?.hasControl?.(linkedDevice))
    throw Error("A character is already operating this hazard from MeatSpace.");
  const device=isDevice && linkedDevice;
  if (isDevice && !device) throw Error("This Control Node has no available linked token.");
  if (isDevice && node.lastTurn===nodeTurn(turn)) throw Error("This Control Node already activated this turn.");

  if (resolution && !resolution.user.isGM && !(target.actor ?? (target.kind==="self" ? actor : undefined))?.testUserPermission(resolution.user,"OWNER"))
    throw Error("Only a GM or the defender’s owner can roll its defense.");
  const role=actor.items.get(String(get(actor,"system.roleInfo.activeNetRole")));
  const rank=Number(run.demon ? get(actor,"system.stats.interface") : get(role ?? {},"system.rank"));
  if (!Number.isInteger(rank) || rank<1) throw Error("Select a NET role with Interface.");
  const iceBonus=run.demon ? 0 : iceCheckModifier(scene,run,mechanics.check==="programAttack" ? "programAttack" : activity.id);
  const checkBonuses=run.demon ? 0 : programCheckAdjustment(actor,profileId,scene,activeDefinitions);
  const mode=isDevice ? "none" : mechanics.check;
  const cost=freeBolt || possession || scrambled ? 0 : mechanics.actionCost;
  if (cost === undefined || !Number.isSafeInteger(cost) || cost<0) throw Error("Set a NET Action cost in the catalog before using this entry.");
  if (mode==="interfaceDV" && target.dv===undefined) throw Error("Set a DV on this object in the architecture editor.");
  const contested=mode==="programAttack" || mode==="interfaceDefense" || mode==="interfacePerception" || mode==="opposedInterface";
  if (resolution && !contested && !resolution.exchange.single) throw Error("This entry’s defense rules changed. Ask the GM to cancel the pending attack.");
  const defender=target.actor;
  const defense=target.demon ? "interface" : mode==="interfacePerception" ? "per" : "def";
  const defenderRole=defender?.items.get(String(get(defender,"system.roleInfo.activeNetRole")));
  const rating=Number(target.program ? get(target.program,"system.def") :
    target.kind==="netrunner" ? get(defenderRole ?? {},"system.rank") :
      target.stats?.[defense] ?? get(defender ?? {},"system.stats."+defense));
  if (contested && !Number.isFinite(rating)) throw Error("Set the defender’s Interface, DEF, or PER before rolling.");
  const ratingLabel=target.program ? "Program DEF" : target.kind==="netrunner" || defense==="interface" ? "Interface" : defense.toUpperCase();
  const sliding=mode==="interfacePerception" && target.id ? scene.tokens.get(target.id) : undefined;
  if (mode==="interfacePerception" && (target.demon || !sliding || !pursuingIce(sliding,run) ||
    get(sliding,"flags.pneuma-nettools.iceEngagement.targetIceId"))) throw Error("Slide requires Black ICE pursuing this runner.");
  const rolling=mode!=="none" && mode!=="gm";
  const options=netRollOptions(rolling ? rollInput : undefined);
  return {cost,apply:()=>withNetLuck(resolution ? defender : actor,options.luck,async()=>{
    verify();
    const terms=[{label:"Interface",value:rank}];
    const ordinaryAttack=mode==="programAttack" && definition.programClass==="Attacker" && target.kind==="netrunner" && !!defender;
    const attackModifier=resolution?.exchange.attackModifier ?? (freeBolt ? -2 : undefined);
    const programAtk=attackModifier ?? (Number(get(program ?? {},"system.atk") ?? mechanics.attack ?? 0) || 0);
    const flak=ordinaryAttack && activeDefender(defender,"flak",effectivePrograms(defender,scene));
    if (mode==="programAttack") terms.push({label:"Program ATK",value:programAtk});
    if (flak && programAtk) terms.push({label:"Flak",value:-programAtk});
    if (checkBonuses) terms.push({label:"Program bonus",value:checkBonuses});
    if (iceBonus) terms.push({label:"Black ICE modifier",value:iceBonus});
    if (activity.id==="cloak" && !resolution && gear(actor,"swifty") && state.used.swiftyClean) throw Error("Swifty Clean allows one Cloak action per run.");
    let attack:NetRoll|undefined=resolution ? {total:resolution.exchange.attack,breakdown:resolution.exchange.attackBreakdown ?? String(resolution.exchange.attack)}
      : rolling ? await netCheck(terms,options,
        attackModifier===undefined && !activity.sourceAvatar ? await nativeNetRoll(actor,activity.id,mode==="programAttack" ? program : undefined,undefined,checkBonuses+iceBonus,options,flak ? programAtk : 0) : undefined,
        contested ? definition.name+" · Attack" : definition.name) : undefined;
    if (activity.id==="cloak" && attack && !resolution && gear(actor,"swifty")) {
      const second=await netCheck(terms,options,await nativeNetRoll(actor,activity.id,undefined,undefined,checkBonuses+iceBonus,options),"Swifty Clean");
      const best=second.total>attack.total ? second : attack;
      attack={...best,breakdown:"Swifty Clean ("+attack.total+", "+second.total+"). "+best.breakdown};
      state.used.swiftyClean=1;
    }
    const check=attack?.total;
    const automaticDefense=contested && target.kind==="ice" && !target.demon && !resolution;
    const revealAfterCommit=async (takeover=false)=>{
      if (resolution || run.demon || !(takeover || activity.id==="zap" || mode==="programAttack")) return;
      try { await breakNetStealth(scene,run); }
      catch (error) {
        console.error(error);
        ui.notifications?.warn("NET action saved. The GM must remove stealth from "+actor.name+".");
      }
    };
    const newExchange=()=>openExchange(scene,run.id,{
      attack:check ?? 0,attackBreakdown:attack?.breakdown,attackHTML:attack?.html,attackDice:attack?.diceJSON,rollerId:run.userId,
      activity,turn,title:definition.name,attacker:actor.name,target:target.name,speakerTokenId:run.avatarId,attackModifier,
      ...(contested ? {defense:{label:ratingLabel,value:rating},automaticDefense} : {single:true}),
    },defender ?? (target.kind==="self" ? actor : undefined));
    if (freeBolt) state.multishot={turn:nodeTurn(turn),remaining:boltCount-1};
    if (borrowed && program?.id) {
      const link=state.swarms?.find(link=>link.controller===run.id && link.victim===borrowed.owner.id && link.turn===nodeTurn(turn));
      if (link) link.changes[program.id]=activity.id==="activate-program";
    }
    if (contested && !resolution && !automaticDefense) {
      verify();
      const pending=await newExchange();
      try {
        verify();
        await saveChecked(scene,sessionUpdate(scene,run,{...state,exchange:pending}));
      } catch (error) {
        await finishExchange(pending,"cancelled");
        throw error;
      }
      await revealAfterCommit();
      return;
    }
    let opposed:number | undefined;
    let defenseRoll:NetRoll|undefined;
    if (mode==="interfaceDV") opposed=node?.total ?? target.dv;
    if (contested) {
      const defenseOptions=automaticDefense ? netRollOptions() : options;
      const defendingRun=target.kind==="netrunner" ? runnersFor(scene).find(member=>member.avatarId===target.id) : undefined;
      const defenseModifier=defendingRun ? iceCheckModifier(scene,defendingRun,"defense") : 0;
      const defenseTerms=[{label:ratingLabel,value:rating}];
      if (defenseModifier) defenseTerms.push({label:"Black ICE modifier",value:defenseModifier});
      defenseRoll=resolution?.damage?.defense ?? await netCheck(defenseTerms,defenseOptions,defender ? await nativeNetRoll(defender,"defense",target.program,
        target.program ? "def" : target.kind==="ice" ? defense : undefined,defenseModifier,defenseOptions) : undefined,"Defense");
      defenseRoll.rollerId ??= resolution?.user.id ?? undefined;
      opposed=defenseRoll.total;
    }
    const hit=!!resolution?.damage || opposed===undefined || !!targetIce && isMary(targetIce) || check!>opposed;
    const reflector=activity.id==="zap" && target.kind==="netrunner" && defender &&
      (!resolution?.damage || resolution.damage.targetProgram) ? activeReflector(defender,effectivePrograms(defender,scene)) : undefined;
    let damageSpecs=resolution?.damage?.specs ?? mechanics.outcomes.filter(outcome=>
      (!outcome.trigger || outcome.trigger==="success") && outcome.target===target.kind && outcome.value &&
      (outcome.operation==="brainDamage" || outcome.operation==="rezDamage")).map(outcome=>{
      const defaultFormula=stockMechanics.get(profileId)?.mechanics.outcomes.find(row=>row.operation===outcome.operation && row.target===outcome.target)?.value;
      const nativeFormula=program && (defaultFormula===undefined || outcome.value===defaultFormula) && nativeProgramClass(program)==="Attacker" &&
        typeof get(program,"system.damage."+(target.kind==="ice" ? "blackIce" : "standard"))==="string"
        ? String(get(program,"system.damage."+(target.kind==="ice" ? "blackIce" : "standard"))) : undefined;
      const formula=nativeFormula ?? outcome.value!;
      const brain=outcome.operation==="brainDamage";
      return {formula,label:brain && !reflector ? "Brain Damage" : "REZ Damage",
        reduction:0,multiplier:brain && !reflector ? brainMultiplier(defender) : 1,group:outcome.rollGroup};
    });
    let shieldName=resolution?.damage?.shieldName;
    if (hit && !resolution?.damage && damageSpecs.some(spec=>spec.label==="Brain Damage") && defender) {
      if (ordinaryAttack && resolution) {
        shieldName=await interceptBrainDamage(scene,run,defender,target.id!,resolution.exchange.messageId);
        if (shieldName) damageSpecs=damageSpecs.filter(spec=>spec.label!=="Brain Damage");
      }
      if (!shieldName) {
        const reduction=await brainDamageReduction(defender,effectivePrograms(defender,scene));
        for (const spec of damageSpecs) if (spec.label==="Brain Damage") spec.reduction=reduction;
      }
    }
    const hasSecondary=mechanics.outcomes.some(outcome=>(!outcome.trigger || outcome.trigger==="success") &&
      outcome.target===target.kind && outcome.operation!=="brainDamage" && outcome.operation!=="rezDamage");
    if (hit && !resolution?.damage && (damageSpecs.length || mode==="programAttack" && (!shieldName || hasSecondary))) {
      verify();
      const pending=resolution?.exchange ?? await newExchange();
      try {
        await offerDamage(pending,defenseRoll ?? {total:opposed ?? 0,breakdown:""},damageSpecs,run.userId,target.name,(reflector ?? target.program)?.id ?? undefined,shieldName);
        if (!resolution) await saveChecked(scene,sessionUpdate(scene,run,{...state,exchange:pending}));
      } catch (error) {
        if (!resolution) await finishExchange(pending,"cancelled");
        throw error;
      }
      await revealAfterCommit();
      return;
    }
    const messages:string[]=[];
    let identifiedPage:string|undefined;
    const update:Record<string,unknown>={};
    const original:Record<string,unknown>={};
    let programChange:boolean | undefined;
    let programDamage=0;
    let revealedFloors:string[]=[];
    let pathfinder:PathfinderCard|undefined;
    let discovery:JournalEntryPage|undefined;
    const effects: {outcome:Outcome;value:number;time:number}[]=[];
    const sharedRolls=new Map<string,{total:number|null}>();
    const outcomeRolls:string[]=[];
    const damageRolls:NetDamageRoll[]=[];
    const secondaryEffects:string[]=shieldName ? [shieldName+" stopped the brain damage and derezzed."] : [];
    resolution?.damage?.specs.forEach((spec,index)=>{
      const stored=resolution.damage?.rolls?.[index];
      if (spec.group && stored) sharedRolls.set(spec.group,stored);
    });
    const roll=async(formula:string,key?:string)=>{
      const cached=key && sharedRolls.get(key);
      if (cached) return cached;
      const dice=await evaluateOutcome(formula);
      outcomeRolls.push(formula+" = "+dice.total);
      if (key) sharedRolls.set(key,dice);
      return dice;
    };
    const afterCommit:Array<()=>Promise<string>>=[];
    const deferBacklash=(apply:()=>Promise<void>)=>afterCommit.push(async()=>{await apply();return "";});
    if (superballs) {
      state.programs=state.programs.filter(entry=>entry.id!==superballs.id);
      messages.push(superballs.name+" allowed an extra Slide and derezzed.");
    }
    if (hit) {
      if (multishot) state.multishot={turn:nodeTurn(turn),remaining:2};
      const boosters=target.actor && mechanics.outcomes.some(outcome=>outcome.operation==="derezBoosters" || outcome.condition==="noActiveBoosters")
        ? rezzedBoosters(target.actor) : [];
      if (activity.id==="activate-program" && program && !possession && (definition.programClass!=="Attacker" || profileId==="possessor")) {
        programChange=true;
        if (!borrowed) state.programs.push({id:program.id!});
        messages.push(program.name+" activated.");
      }
      if (activity.id==="deactivate-program" && program) {
        programChange=false;
        if (!borrowed) state.programs=state.programs.filter(entry=>entry.id!==program.id);
        messages.push(program.name+" derezzed.");
      }
      if (portal && program?.id && target.id && origin) {
        const allowed=Array.isArray(activity.allowed) ? activity.allowed.filter(id=>typeof id==="string" && scene.tokens.get(id)) : [];
        (state.portals ??= []).push({owner:borrowed?.owner.id ?? run.id,program:program.id,obstruction:target.id,floor:origin.id,allowed:[...new Set([run.avatarId,...allowed])]});
      }
      for (const outcome of mechanics.outcomes) {
        if (outcome.trigger && outcome.trigger!=="success") continue;
        if (outcome.condition==="noActiveBoosters" && boosters.length) continue;
        if (outcome.operation==="enableSwarm" && targetRun) {
          (state.swarms ??= []).push({controller:run.id,victim:targetRun.id,turn:nodeTurn(turn),changes:{},
            lockRound:linkedCombat ? (linkedCombat.round ?? 0)+Number(linkedCombat.turns.indexOf(linkedCombat.combatants.get(targetRun.combatantId ?? "")!)<=(linkedCombat.turn ?? 0)) : undefined});
          secondaryEffects.push("The target's deck is available for the rest of this turn.");
        } else if (outcome.operation==="possessProgram" && program?.id) {
          const victim=deployed?.run ?? targetRun;
          const item=deployed?.item ?? target.program;
          if (!victim || !item?.id) throw Error("The target program is no longer available.");
          (state.possessions ??= []).push({controller:run.id,victim:victim.id,possessor:program.id,program:item.id});
          secondaryEffects.push("Program possessed. Select its new target from the NET menu.");
        } else if (outcome.operation==="unlock" && target.id) state.unlocked.push(target.id);
        else if (outcome.operation==="identifyFile" && target.id) {
          if (activity.id==="eye-dee" && target.kind==="file") identifiedPage=target.journalPageUuid;
          if (!state.identified.includes(target.id)) state.identified.push(target.id);
          const title=scene.tokens.get(target.id)?.name || target.name;
          const files=state.files ??= [];
          if (!files.some(file=>file.id===target.id)) files.push({id:target.id,title,
            ...(target.journalPageUuid ? {journalPageUuid:target.journalPageUuid} : {})});
          messages.push("Identified "+title+".");
        }
        else if (outcome.operation==="claimNode" && control && target.id && !isDevice && check!==undefined) {
          const {grant,reveal}=await preparePlayerControl(scene,run,target.tokenUuid,state.nodeControls);
          const movement=target.stats?.playerMovement;
          const claim:NodeControl={id:target.id,name:target.name,owner:run.id,total:check,
            playerMovement:movement==="fixed" || movement==="rotate" ? movement : "unrestricted",
            deviceUuid:target.tokenUuid ?? "",...(grant ? {grant} : {})};
          if (node) {
            delete node.grant;
            Object.assign(node,claim);
          }
          else state.nodeControls.push(claim);
          messages.push("Took control of "+target.name+".");
          if (reveal) afterCommit.push(async()=>{
            const saved=runnersFor(scene).find(member=>member.id===run.id)?.session?.nodeControls.find(entry=>entry.id===claim.id);
            if (saved?.owner!==run.id || saved.deviceUuid!==reveal.uuid || !reveal.hidden) return "";
            const options={pneumaSceneToolsHazardVisibility:true,animate:false,pan:false};
            try {
              await reveal.update({hidden:false},options);
              if (!reveal.hidden) return reveal.name+" revealed in MeatSpace.";
            } catch (error) {console.error(error);}
            return "Control succeeded, but the GM needs to reveal the linked Hazard Actor.";
          });
        }
        else if (outcome.operation==="recordCloak" && check!==undefined) state.cloak=check;
        else if (outcome.operation==="revealMap" && outcome.target===target.kind && check!==undefined && origin) {
          const floors=pathfinderFloors(scene,origin,state,Math.max(0,Math.floor(check)),await objectsFor(scene));
          if (activity.id==="pathfinder") {
            const key=foundry.utils.randomID();
            pathfinder={sceneId:scene.id!,runId:run.id,key};
            const uuid=linksFor(scene)?.architectureUuid;
            if (uuid) discovery=discoveryPage(uuid,check);
            if (discovery) state.discoveryPageUuid=discovery.uuid;
            (state.pendingScouts??=[]).push({key,messageId:key,originId:origin.id,raw:floors,total:check});
            continue;
          }
          state.scoutedFloors=Array.from(new Set([...(state.scoutedFloors ?? []),...floors]));
          revealedFloors=floors;
          messages.push(floors.length ? `Scouted ${floors.length} ${floors.length===1 ? "floor" : "floors"} ahead.` : "No further floors revealed.");
        }
        else if (outcome.operation==="operateDevice" && isDevice && device) {
          node.lastTurn=nodeTurn(turn);
          messages.push(target.name+" activated. GM resolves the linked device action.");
        }
        else if ((outcome.operation==="brainDamage" || outcome.operation==="rezDamage") && outcome.target===target.kind && outcome.value) {
          if (shieldName && outcome.operation==="brainDamage") continue;
          const spec=damageSpecs[damageRolls.length]!;
          const stored=resolution?.damage?.rolls?.[damageRolls.length];
          const brain=outcome.operation==="brainDamage";
          const reduction=spec.reduction;
          if (!stored) throw Error("The recorded damage roll is unavailable.");
          const recorded=stored;
          const amount=Math.max(0,recorded.total);
          damageRolls.push(recorded);
          const recipient=outcome.operation==="rezDamage" ? target.program : reflector;
          if (recipient) {
            const previous=Number(get(recipient,"system.rez.value"));
            const before=Math.max(0,previous-programDamage);
            programDamage+=amount;
            const remaining=Math.max(0,previous-programDamage);
            if (before>0) secondaryEffects.push(recipient.name+" lost "+(before-remaining)+" REZ.");
            if (before>0 && remaining===0) secondaryEffects.push(recipient.name+" derezzed.");
            continue;
          }
          const path=outcome.operation==="brainDamage" ? runnerHpPath : "system.stats.rez.value";
          const current=Number(target.actor ? update[path] ?? get(target.actor,path) : target.kind==="ice" && target.id ? state.iceRez?.[target.id] ?? target.stats?.maxRez : NaN);
          if (target.actor && Number.isFinite(current)) {
            original[path]=get(target.actor,path);
            update[path]=Math.max(0,current-Math.max(0,amount-reduction)*(spec.multiplier ?? 1));
            secondaryEffects.push(target.name+" lost "+(current-Number(update[path]))+(brain ? " HP." : " REZ."));
            if (!brain && current>0 && update[path]===0 && targetIce && isMary(targetIce))
              afterCommit.push(()=>maryDetonation(targetIce,programActor,program,activity.id==="zap"));
          } else if (target.id && target.kind==="ice" && Number.isFinite(current)) {
            const left=Math.max(0,current-amount);
            (state.iceRez ??= {})[target.id]=left;
            secondaryEffects.push(target.name+" lost "+(current-left)+" REZ.");
          } else secondaryEffects.push("GM must apply "+spec.label+" to "+target.name+".");
        } else if (outcome.operation==="derezBoosters" && outcome.target===target.kind && target.actor) {
          afterCommit.push(()=>derezBoosters(target.actor!,boosters));
        } else if (["statModifier","actionModifier","restrictMovement","restrictExit","restrictSlide","restrictIcePrograms","randomizeProgram","unsafeExit","ignite","destroyProgram","evadeICE","installVirus"].includes(outcome.operation)) {
          if (outcome.target!==target.kind) continue;
          const value=outcome.value ? (await roll(outcome.value,outcome.rollGroup)).total! : 0;
          const time=outcome.time ? (await roll(outcome.time,outcome.rollGroup && outcome.rollGroup+"-duration")).total! : 0;
          effects.push({outcome:outcome.condition==="noActiveBoosters" ? {...outcome,condition:undefined} : outcome,value,time});
        }
      }
      // The catalog describes the rule. Resolved checks already report the actual effects.
      const stock=stockMechanics.get(profileId);
      if (definition.effect && (!rolling || definition.effect!==stock?.effect)) messages.push(definition.effect);
      if (mechanics.notes && mechanics.notes!==stock?.mechanics.notes && (mode==="gm" || mode==="interfaceResult" || isDevice)) messages.push(mechanics.notes);
    }
    if (mechanics.usesPerRun !== undefined) state.used[limitsKey]=(state.used[limitsKey] ?? 0)+1;
    if (turn && mechanics.usesPerTurn !== undefined) state.turnUses[limitsKey]={turn,count:turnCount+1};
    const effectActor=target.kind==="self" ? actor : target.program ? undefined : target.actor;
    const combat=run.combatId ? game.combats?.get(run.combatId) : undefined;
    const planned=effectActor && effects.length ? planNetEffects(effectActor,definition.name,effects,combat) : undefined;
    if (planned?.details.length) secondaryEffects.push("Applied to "+target.name+": "+planned.details.join(". ")+".");
    let ejectRun:string|undefined;
    for (const {outcome,value,time} of effects) {
      if (effectActor && outcome.operation==="destroyProgram" && outcome.condition==="randomOrdinaryProgram") {
        afterCommit.push(async()=>{
          const destroyed=await applyProgramEffect(effectActor,{kind:"program",action:"destroy",target:"installed",
            includeIce:false,count:Math.max(0,Math.floor(value))});
          return destroyed.join(" ") || "No eligible programs to destroy.";
        });
        continue;
      }
      if (effectActor && outcome.operation==="ignite") {
        afterCommit.push(()=>igniteRunner(effectActor,{kind:"ignite",severity:"mild",respectInsulation:outcome.condition==="uninsulated"}));
        continue;
      }
      if (outcome.operation==="unsafeExit" && target.kind==="netrunner" && resolution) {
        const victim=runnersFor(scene).find(member=>member.avatarId===target.id);
        if (victim) {
          if (gear(target.actor,"barrier")) secondaryEffects.push("KRASH Barrier prevented disconnection.");
          else {
            ejectRun=victim.id;
            secondaryEffects.push("Unsafe Jack Out.");
          }
          continue;
        }
      }
      if (outcome.operation==="evadeICE" && sliding) {
        secondaryEffects.push("Move to another floor to break pursuit.");
        continue;
      }
      if (planned?.handled.has(outcome)) continue;
      const operation=outcome.operation.replace(/([A-Z])/g," $1").toLowerCase();
      const subject=outcome.subject && outcome.subject!=="none" ? " ("+outcome.subject.toUpperCase()+")" : "";
      const delta=outcome.value ? " "+value : "";
      const duration=outcome.time ? " for "+time+" "+outcome.duration : "";
      secondaryEffects.push("GM resolves "+operation+subject+delta+duration+".");
    }
    state.status=[...messages,...secondaryEffects].join(" ");
    if (resolution) state.exchange=null;
    verify();
    const damagedProgram=reflector ?? target.program;
    if (resolution?.damage?.targetProgram && resolution.damage.targetProgram!==damagedProgram?.id)
      throw Error("The program that intercepted this attack is no longer active.");
    const previousRez=damagedProgram && get(damagedProgram,"system.rez.value");
    const superballsRez=superballs && get(superballs,"system.rez.value");
    if (program && programChange!==undefined)
      await changeProgram(programActor,program,programChange,scene.tokens.get(run.avatarId),{disguise:activity.disguise,deferBacklash});
    if (target.actor && damagedProgram && programDamage)
      await nativeRezDamage(programOwner(target.actor,damagedProgram),damagedProgram,programDamage,false,deferBacklash);
    if (target.actor && Object.keys(update).length) await saveChecked(target.actor,update);
    let effectIds:string[]=[];
    const wallUpdates=state.unlocked.length!==(run.session?.unlocked.length ?? 0) ? passageMovementUpdates(scene,state.unlocked) : [];
    const previousMovement=wallUpdates.map(({_id})=>({_id,move:scene.walls.get(_id)!.move}));
    try {
      if (superballs) await changeProgram(programOwner(actor,superballs),superballs,false);
      if (effectActor && planned?.data.length) {
        const created=await effectActor.createEmbeddedDocuments("ActiveEffect",planned.data);
        effectIds=created.map(effect=>effect.id!);
      }
      if (wallUpdates.length) await scene.updateEmbeddedDocuments("Wall",wallUpdates);
      const save=()=>saveChecked(scene,{...sessionUpdate(scene,run,state),...netRevealUpdate(scene,run.netOwner ? [] : revealedFloors)});
      if (control && !isDevice) await saveControls(run.session?.nodeControls ?? [],state.nodeControls,save,scene);
      else await save();
    } catch (error) {
      if (previousMovement.length) await scene.updateEmbeddedDocuments("Wall",previousMovement);
      if (effectIds.length) await effectActor!.deleteEmbeddedDocuments("ActiveEffect",effectIds);
      if (superballs && !activeProgram(superballs)) await superballs.update({"system.isRezzed":true,"system.rez.value":superballsRez} as Record<string,unknown>);
      if (target.actor && Object.keys(original).length) await target.actor.update(original);
      if (program && programChange!==undefined) await changeProgram(programActor,program,!programChange,scene.tokens.get(run.avatarId),{jackingOut:true});
      if (damagedProgram && programDamage) await damagedProgram.update({"system.rez.value":previousRez,"system.isRezzed":true} as Record<string,unknown>);
      throw error;
    }
    await revealAfterCommit(hit && activity.id==="control" && !isDevice);
    // Commit the exchange before revealing devices or applying irreversible effects.
    for (const apply of afterCommit) {
      try {
        const detail=await apply();
        if (detail) secondaryEffects.push(detail);
      }
      catch (error) {
        console.error(error);
        secondaryEffects.push("GM must check the secondary effect of "+definition.name+".");
      }
    }
    const cardDetail=(damageSpecs.length || shieldName ? secondaryEffects : [...messages,...secondaryEffects]).join(" ");
    if (identifiedPage) {
      // The successful check is already committed. A failed permission write
      // must not refund the action or undo identification.
      await grantFileAccess(run,identifiedPage).catch(error=>{
        console.error(error);
        ui.notifications?.warn("Eye-Dee succeeded, but NETTools could not grant Observer access to the linked Journal Page.");
      });
    }
    const kind=control ? (isDevice ? undefined : node ? "take-control" : "control") :
      mode==="programAttack" ? "attack" : ["zap","slide","backdoor","pathfinder","eye-dee","cloak"].includes(activity.id) ? activity.id : undefined;
    const visual=kind ? {kind,scene:scene.id!,source:run.avatarId,target:activity.target,success:hit,
      brain:Number(update[runnerHpPath])<Number(original[runnerHpPath])} : undefined;
    if (resolution || automaticDefense) {
      if (sliding && hit && origin) await slidePastIce(sliding,origin.id);
      const exchange=resolution?.exchange ?? await newExchange().catch(error=>{console.error(error);return null;});
      if (!exchange) return;
      await finishExchange(exchange,{defense:opposed ?? 0,defenseRoll,defenseBreakdown:defenseRoll?.breakdown,defenseHTML:defenseRoll?.html,
        outcomeBreakdown:outcomeRolls.join(" · "),hit,detail:cardDetail,damage:damageRolls},visual);
      return ejectRun;
    }
    if (discovery) await discoverJournal(discovery,run.userId).catch(error=>{
      console.error(error);
      ui.notifications?.warn("Pathfinder succeeded, but the discovery page could not be shared. Check the NetArch Discovery Page setting.");
    });
    const breakdown=[attack?.breakdown,...outcomeRolls].filter(Boolean).join(" · ");
    const dvCheck=mode==="interfaceDV" && opposed!==undefined ? {dv:opposed,success:hit} : undefined;
    const content=netActionContent(definition.name,cardDetail,attack,[],damageRolls,breakdown,dvCheck);
    const posted=await ChatMessage.create({...(pathfinder ? {_id:pathfinder.key} : {}),content,speaker:ChatMessage.getSpeaker({actor}),
      flags:{"pneuma-nettools":{space:"netspace",...(visual ? {visual} : {}),...(pathfinder ? {pathfinder} : {}),header:{title:definition.name,action:definition.name,attackerName:actor.name,
        ...(dvCheck ? {defenseLabel:"DV "+dvCheck.dv} : {}),
        ...(activity.target ? {defenderName:target.name,defender:scene.tokens.get(activity.target)?.uuid} : {})}}}
    },pathfinder ? {keepId:true} : {}).catch(error=>{console.error(error);return null;});
    // Only repair the saved ID if another module replaced or cancelled the card.
    if (pathfinder && posted?.id!==pathfinder.key) {
      const scout=state.pendingScouts?.find(row=>row.key===pathfinder.key);
      if (scout && posted?.id) scout.messageId=posted.id;
      else {
        state.pendingScouts=state.pendingScouts?.filter(row=>row!==scout);
        ui.notifications?.warn("Pathfinder saved without a chat card. No floors are pending.");
      }
      await saveChecked(scene,sessionUpdate(scene,run,state)).catch(error=>{
        console.error(error);
        ui.notifications?.warn("Check Pathfinder results. The card link could not be saved.");
      });
    }
  })};
}
