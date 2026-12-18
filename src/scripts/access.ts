import { MODULE_ID } from "./run-channel.js";
import { tokenCenter } from "./netarch/token-geometry.js";
import {connectionRange,deckDisabled} from "./deck-gear.js";

declare global {
  interface SettingConfig {
    "pneuma-nettools.allowStealthNetrunning": boolean;
  }
}

export interface SceneLinks { architectureUuid: string; meatspaceSceneUuid: string }

export function linksFor(scene: Scene): SceneLinks | null {
  const links = foundry.utils.getProperty(scene, "flags." + MODULE_ID + ".links") as SceneLinks | undefined;
  return links?.architectureUuid && links.meatspaceSceneUuid ? links : null;
}

export function physicalScene(scene: Scene) {
  const uuid = linksFor(scene)?.meatspaceSceneUuid;
  if (!uuid) return;
  const host=game.scenes?.get?.(uuid.split(".")[1]!);
  return host?.uuid===uuid ? host : game.scenes?.find(candidate=>candidate.uuid===uuid);
}

export function combatMatchesMeatspace(combat:Combat,physical:Scene) {
  return combat.scene ? combat.scene.uuid===physical.uuid : combat.combatants.some(row=>
    row.sceneId===physical.id || row.token?.parent?.uuid===physical.uuid);
}

export function meatspaceCombat(scene:Scene,includeUnstarted=false) {
  const physical=physicalScene(scene);
  if (!physical) return;
  const matches=(game.combats?.contents ?? []).filter(combat=>combat.active && combatMatchesMeatspace(combat,physical));
  const started=matches.filter(combat=>combat.started);
  const candidates=started.length || !includeUnstarted ? started : matches;
  if (candidates.length>1) throw Error("Select a single active encounter on the meatspace scene.");
  return candidates[0];
}

export const NO_AP_SIGHT = "No Line of Sight";
export const AP_OUT_OF_RANGE = "Out of Range";
export const ALLOW_STEALTH_NETRUNNING = "allowStealthNetrunning";

export function stealthNetrunningAllowed() {
  return game.settings?.get(MODULE_ID, ALLOW_STEALTH_NETRUNNING) !== false;
}

export function outsideAccessRange(body:TokenDocument,point:TokenDocument) {
  const grid=body.parent?.grid;
  if (!grid || grid.size<=0 || grid.distance<=0) return false;
  const units=String(grid.units ?? "").trim().toLowerCase();
  const limit=connectionRange(body.actor) *
    (["ft","ft.","feet","foot"].includes(units) ? 3 : 1);
  // Prepared token coordinates may still be animating toward the saved destination.
  const center=(doc:TokenDocument)=>doc._source ? doc.getCenterPoint({
    x:doc._source.x,y:doc._source.y,elevation:doc._source.elevation,
  }) : tokenCenter(doc);
  const horizontal=grid.measurePath([center(body),center(point)],{}).distance;
  return Math.hypot(horizontal,(body._source?.elevation ?? body.elevation)-(point._source?.elevation ?? point.elevation))>limit+1e-6;
}

function entryStatus(body: TokenDocument, point: TokenDocument) {
  const scene = body.parent;
  if (!scene || point.parent?.id !== scene.id) return "unreachable";
  const grid = scene.grid;
  if (grid.size <= 0 || grid.distance <= 0) return "unreachable";
  const start = tokenCenter(body), end = tokenCenter(point);
  if (outsideAccessRange(body,point)) return "outOfRange";

  const crosses = (wall: WallDocument) => {
    if (wall.door && wall.ds === CONST.WALL_DOOR_STATES.OPEN) return false;
    const [x1,y1,x2,y2] = wall.c;
    return foundry.utils.lineSegmentIntersects(start,end,{x:x1,y:y1},{x:x2,y:y2});
  };
  const blocksDirection=(wall:WallDocument)=>{
    if (!wall.dir) return true;
    const [ax,ay,bx,by]=wall.c;
    const edge=new foundry.canvas.geometry.edges.Edge({x:ax!,y:ay!},{x:bx!,y:by!});
    return edge.orientPoint(start)===wall.dir;
  };
  function blocksSight(wall:WallDocument) {
    if (!wall.sight || !crosses(wall) || !blocksDirection(wall)) return false;
    const types=CONST.WALL_SENSE_TYPES;
    if (wall.sight===types.PROXIMITY || wall.sight===types.DISTANCE) {
      const [ax,ay,bx,by]=wall.c;
      const nearest=foundry.utils.closestPointToSegment(start,{x:ax!,y:ay!},{x:bx!,y:by!});
      const distance=Math.hypot(start.x-nearest.x,start.y-nearest.y)*grid.distance/grid.size;
      const threshold=wall.threshold?.sight ?? 0;
      if (threshold>0 && (wall.sight===types.PROXIMITY ? distance<threshold : distance>=threshold)) return false;
    }
    return wall.sight!==types.LIMITED || ++limited>1;
  }
  // Scene walls are current even while the client's perception edges are being rebuilt.
  if (scene.walls.some(wall=>wall.sight === CONST.WALL_SENSE_TYPES.NORMAL && !wall.dir && crosses(wall))) return "blockedSight";
  const sight = typeof canvas !== "undefined" && canvas.ready && canvas.scene === scene
    ? CONFIG.Canvas.polygonBackends.sight : undefined;
  let limited = 0;
  const blocked = sight
    ? sight.testCollision({...start,elevation:body.elevation},{...end,elevation:point.elevation},{type:"sight",mode:"any",useThreshold:true})
    // The active GM may be viewing a different scene, so use that scene's wall documents off canvas.
    : scene.walls.some(blocksSight);
  if (blocked) return "blockedSight";

  if (scene.walls.some(wall=>!!wall.move && crosses(wall) && blocksDirection(wall))) return "unreachable";
  return "ready";
}

export function interfaceActions(actor: Actor | null | undefined) {
  if (!actor) return 0;
  const roleId = foundry.utils.getProperty(actor, "system.roleInfo.activeNetRole");
  const role = typeof roleId === "string" ? actor.items.get(roleId) : undefined;
  const rank = Number(foundry.utils.getProperty(role ?? {}, "system.rank"));
  if (!role || String(role.type) !== "role" || !Number.isInteger(rank) || rank < 1) return 0;
  return 2 + Math.floor((Math.min(rank, 10) - 1) / 3);
}

type AccessPointData = {
  accessPoint?: boolean; netarch?: string; showName?: boolean;
  discovery?: {revealed?: boolean; public?: boolean; users?: string[]};
};

export function accessPointData(point:TokenDocument) {
  return foundry.utils.getProperty(point,"flags.pneuma-nettools") as AccessPointData | undefined;
}

// Share the architecture shortcut without granting sight of a private Access Point.
export function revealedArchitectures(physical:Scene) {
  const ids=new Set<string>();
  for (const token of physical.tokens) {
    const ap=accessPointData(token);
    if (ap?.accessPoint && ap.netarch && ap.discovery?.revealed) ids.add(ap.netarch);
  }
  return ids;
}

export function canSeeAccessPoint(point:TokenDocument,user:User) {
  const ap=accessPointData(point);
  const seen=ap?.discovery;
  return ap?.accessPoint===true && !!(user.isGM || seen?.revealed && (seen.public || seen.users?.includes(user.id!)));
}

export function entryBlockReason(body: TokenDocument, user: User) {
  const actor=body.actor;
  if (!actor?.testUserPermission(user,"OWNER")) return "Select a runner you control.";
  if (!interfaceActions(actor)) return "Select an active NET role on the runner's sheet.";
  if (deckDisabled(actor)) return "The runner's cyberdeck is disabled.";
  if (!actor.items.some(item=>String(item.type)==="cyberdeck" && foundry.utils.getProperty(item,"system.equipped")==="equipped"))
    return "Equip a cyberdeck on the runner's sheet.";
  return undefined;
}

export function eligibleBody(body: TokenDocument, user: User) {
  return !entryBlockReason(body,user);
}

export function entryAllowed(scene:Scene) {
  return foundry.utils.getProperty(scene,"flags.pneuma-nettools.allowJackIn") !== false;
}

export function requiresAccessPoint(scene: Scene) {
  return foundry.utils.getProperty(scene,"flags.pneuma-nettools.requireAccessPoint") !== false;
}

export function architectureDiscovered(scene: Scene, user: User) {
  if (user.isGM || !requiresAccessPoint(scene)) return true;
  const uuid = linksFor(scene)?.architectureUuid;
  return !!uuid && !!physicalScene(scene)?.tokens.some(point =>
    accessPointData(point)?.netarch === uuid && canSeeAccessPoint(point,user));
}

function linkedArchitectures(physical: Scene) {
  const unique=new Map<string,Scene|null>();
  const direct:Scene[]=[];
  for (const scene of game.scenes?.contents ?? []) {
    const link=linksFor(scene);
    if (link?.meatspaceSceneUuid!==physical.uuid) continue;
    unique.set(link.architectureUuid,unique.has(link.architectureUuid) ? null : scene);
    if (!requiresAccessPoint(scene)) direct.push(scene);
  }
  return {direct,unique};
}

export function accessPointOptions(body: TokenDocument, user: User) {
  if (!body.parent || !eligibleBody(body,user)) return [];
  return pointOptions(body,body.parent,user,linkedArchitectures(body.parent).unique);
}

function pointOptions(body:TokenDocument,physical:Scene,user:User,links:Map<string,Scene|null>) {
  const options: {accessPoint: TokenDocument; netScene: Scene; blockedSight: boolean; outOfRange?: boolean}[] = [];
  for (const point of physical.tokens) {
    const ap=accessPointData(point);
    if (!ap?.netarch || !canSeeAccessPoint(point,user)) continue;
    const netScene=links.get(ap.netarch);
    if (!netScene) continue;
    const status = entryStatus(body,point);
    if (status !== "unreachable") options.push({
      accessPoint: point, netScene, blockedSight: status === "blockedSight",
      ...(status === "outOfRange" ? {outOfRange: true} : {}),
    });
  }
  return options;
}

export function availableAccessPoints(body: TokenDocument, user: User) {
  return accessPointOptions(body,user).filter(option=>!option.blockedSight && !option.outOfRange);
}

export function entryOptions(body: TokenDocument, user: User): {netScene: Scene; accessPoint?: TokenDocument; blockedSight?: boolean; outOfRange?: boolean}[] {
  const physical = body.parent;
  if (!physical || !eligibleBody(body,user)) return [];
  const links=linkedArchitectures(physical);
  const direct = links.direct.map(netScene => ({netScene}));
  const points = pointOptions(body,physical,user,links.unique).filter(({netScene}) => requiresAccessPoint(netScene));
  return [...direct,...points];
}
