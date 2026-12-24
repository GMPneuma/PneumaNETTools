import { enteredNetFloors, invalidateRooms, mapFor, netObjectOnRevealedFloor, netPassage, netRevealUpdate, revealedNetFloors, roomBounds, tileFloor, tileObject, tokenObject, tokenRoom, visitedNetFloors } from "./net-session.js";
import { MODULE_ID, onGMQueue, sceneResources } from "./run-channel.js";
import { isResidentToken, residentTokens, runnersFor, type NetRun } from "./run-party.js";
import { changesSeatFields } from "./netarch/changed-fields.js";
import { DEFAULT_FLOOR_COLOR } from "./architecture-backgrounds.js";
import { passwordInfo } from "./obstacle.js";
import {clearNetView,netArtworkFilter,netView,perceptionView,selectedRunner,shadeDetected} from "./net-view.js";

const scope = "flags." + MODULE_ID;
const visitedPath = scope + ".visitedFloors";
const detectionId = MODULE_ID + ".revealedObjects";
const get = (doc:object, path:string) => foundry.utils.getProperty(doc,path);
const defaultFloorTint = Number.parseInt(DEFAULT_FLOOR_COLOR.slice(1),16);

// Owner knowledge is local to the GM. Never write it to shared exploration.
function ownerView(scene:Scene,token:TokenDocument) {
  return !!game.user?.isGM && isResidentToken(scene,token);
}

function prepareNetObjectDetection(token: TokenDocument) {
  const scene = token.parent;
  if (!scene || (typeof get(token,scope+".runId")!=="string" && !ownerView(scene,token)) ||
      token.detectionModes.some(mode=>mode.id===detectionId)) return;
  const range = Math.ceil(Math.hypot(scene.width ?? 0,scene.height ?? 0)/scene.grid.size) * (scene.grid.distance || 1);
  token.detectionModes.push({id:detectionId,enabled:true,range});
}

export function registerNetObjectDetection() {
  const {DetectionMode} = foundry.canvas.perception;
  class NetObjectDetection extends DetectionMode {
    static override getDetectionFilter() {
      // Use Foundry's detection rendering pass with the original token colors.
      return netArtworkFilter();
    }

    protected override _canDetect(...args: Parameters<InstanceType<typeof DetectionMode>["_canDetect"]>) {
      const [source,target] = args;
      const origin = source.object;
      if (!(origin instanceof CONFIG.Token.objectClass) || !(target instanceof CONFIG.Token.objectClass)) return false;
      const scene = origin.document.parent;
      const user = game.user;
      if (!scene || !user || target.document.parent!==scene || target.document.hidden || !super._canDetect(...args)) return false;
      const view=perceptionView(scene);
      const {full,runs,authorized,known}=view;
      if (full && (ownerView(scene,origin.document) || runs.some(run=>run.netOwner && run.avatarId===origin.document.id)))
        return netObjectOnRevealedFloor(scene,target.document,"all");
      if (!runs.some(run=>!run.netOwner && run.avatarId===origin.document.id)) return false;
      return authorized && shadeDetected(target.document,view) && netObjectOnRevealedFloor(scene,target.document,known);
    }
  }
  const mode = new NetObjectDetection({
    id:detectionId,label:"Revealed NET objects",type:DetectionMode.DETECTION_TYPES.OTHER,
    walls:false,angle:false,tokenConfig:false,
  });
  Object.assign(CONFIG.Canvas.detectionModes,{[detectionId]:mode});
  const documents = CONFIG.Token.documentClass.prototype as unknown as {_prepareDetectionModes(this:TokenDocument):void};
  const prepare = documents._prepareDetectionModes;
  documents._prepareDetectionModes = function() {
    prepare.call(this);
    prepareNetObjectDetection(this);
  };
}

function drawFloor(border:foundry.canvas.primary.PrimaryGraphics, labels:PIXI.Container, label:string, bounds:[number,number,number,number], grid:number, current:boolean, root:boolean, tint?:number) {
  const inset = 2;
  const [left,top,right,bottom] = bounds;
  const x = left + inset, y = top + inset;
  const width = right - left - 2 * inset, height = bottom - top - 2 * inset;
  if (width <= 0 || height <= 0) return;
  const color = tint ?? (root ? 0xffca80 : defaultFloorTint);
  const custom = tint !== undefined;
  border.lineStyle((current ? 2 : 1) + Number(custom), color, custom ? (current ? 0.95 : 0.8) : (current ? 0.68 : 0.33));
  if (current || custom) border.beginFill(color,custom ? (current ? 0.16 : 0.08) : 0.045);
  border.drawRoundedRect(x,y,width,height,3);
  if (current || custom) border.endFill();
  if (current) {
    const corner = Math.min(grid * 0.21,width/4,height/4);
    border.lineStyle(3,color,0.95);
    for (const [cx,cy,dx,dy] of [[x,y,1,1],[x+width,y,-1,1],[x,y+height,1,-1],[x+width,y+height,-1,-1]] as const) {
      border.moveTo(cx,cy+dy*corner).lineTo(cx,cy).lineTo(cx+dx*corner,cy);
    }
  }
  const text = new PIXI.Text(label,{
    fontFamily:"monospace",fontSize:Math.min(16,grid*0.18),fontWeight:"bold",letterSpacing:1,
    fill:current || custom ? 0xf1fcff : color,
  });
  text.resolution = 2;
  text.alpha = current ? 1 : 0.82;
  const textPad = Math.min(5,grid * 0.07), offset = Math.min(8,grid * 0.10);
  border.lineStyle(0);
  border.beginFill(0x06141e,current ? 0.95 : 0.82);
  border.drawRoundedRect(x+offset,y+offset,text.width+2*textPad,text.height+2*textPad,3);
  border.endFill();
  labels.addChild(text);
  text.position.set(x+offset+textPad,y+offset+textPad);
}

function drawPassageMarker(labels:PIXI.Container, x:number, y:number, rotation:number, grid:number) {
  const size = Math.min(10,grid*0.12);
  const graphics = labels.addChild(new PIXI.Graphics());
  graphics.x = x;
  graphics.y = y;
  graphics.rotation = rotation;
  const strokes = [[0.85,0xea1237,0.18],[0.55,0xff174b,0.4],[0.28,0xff4266,1],[0.1,0xffc4ce,0.9]] as const;
  for (const [width,color,alpha] of strokes) {
    graphics.lineStyle(width*size,color,alpha);
    for (const tip of [0,size*0.94]) {
      graphics.moveTo(tip-size*0.86,-size*0.69).lineTo(tip,0).lineTo(tip-size*0.86,size*0.69);
    }
  }
}

function brokenPasswordBadge() {
  const badge = new PIXI.Graphics();
  badge.name = "pneuma-nettools-broken-password";
  badge.eventMode = "none";
  badge.lineStyle(0.07,0xe2edf4,0.95);
  badge.beginFill(0x101820,0.82);
  badge.drawCircle(0,0,0.5);
  badge.endFill();
  badge.moveTo(-0.35,0.35).lineTo(0.35,-0.35);
  return badge;
}

function defenderDefeated(token:TokenDocument) {
  const actor=token.actor;
  return !!actor && ["blackice","demon"].includes(String(actor.type).toLowerCase()) &&
    get(actor,"system.stats.rez.value")===0;
}

export function registerNetFloorDisplay() {
  let outlines:foundry.canvas.primary.PrimaryGraphics | undefined;
  let labels:PIXI.Container | undefined;
  let signature = "";
  let visionState = "";
  let pending = false;
  const concealed = new WeakMap<NonNullable<Tile["mesh"]>, boolean>();
  const passwordBadges = new Map<Token | Tile, PIXI.Graphics>();
  type Mesh = NonNullable<Token["mesh"] | Tile["mesh"]>;
  const dimmed = new Map<Mesh,{base:number;applied:number}>();

  function refreshDefeatedArt(scene?:Scene, run?:NetRun) {
    const meshes=new Set<Mesh>();
    if (scene) {
      const ids=new Set(run?.session?.unlocked);
      const legacy=run?.opened ? passwordInfo(scene) : null;
      if (legacy) ids.add(legacy.tileId);
      for (const [id,rez] of Object.entries(run?.session?.iceRez ?? {})) if (rez===0) ids.add(id);
      for (const id of ids) {
        const mesh=scene.tokens.get(id)?.object?.mesh ?? scene.tiles?.get(id)?.object?.mesh;
        if (mesh) meshes.add(mesh);
      }
      for (const token of scene.tokens.contents ?? scene.tokens.values()) {
        if (defenderDefeated(token) && token.object?.mesh) meshes.add(token.object.mesh);
      }
    }
    for (const mesh of meshes) {
      if (mesh.destroyed) continue;
      const prior=dimmed.get(mesh);
      const base=prior && mesh.alpha===prior.applied ? prior.base : mesh.alpha;
      mesh.alpha=base*0.52;
      dimmed.set(mesh,{base,applied:mesh.alpha});
    }
    for (const [mesh,{base,applied}] of dimmed) {
      if (!mesh.destroyed && meshes.has(mesh)) continue;
      if (!mesh.destroyed && mesh.alpha===applied) mesh.alpha=base;
      dimmed.delete(mesh);
    }
  }

  function refreshPasswords(scene?: Scene, run?: NetRun) {
    const visible = new Set<Token | Tile>();
    const ids = new Set(run?.session?.unlocked);
    const legacy = scene && run?.opened ? passwordInfo(scene) : null;
    if (legacy) ids.add(legacy.tileId);
    for (const id of ids) {
      if (!scene) break;
      const token = scene.tokens.get(id);
      const tile = scene.tiles?.get(id);
      const tokenPlaceable = token && tokenObject(token) && token.object;
      const tilePlaceable = tile && (tileObject(tile) || id===legacy?.tileId) && tile.object;
      const placeable = tokenPlaceable || tilePlaceable;
      const document = tokenPlaceable ? token : tile;
      if (!placeable || placeable.destroyed || !document || (document.hidden && !game.user?.isGM)) continue;
      if (tilePlaceable && tilePlaceable.mesh?.renderable === false) continue;
      const width = tokenPlaceable?.w ?? tile?.width ?? 0;
      const height = tokenPlaceable?.h ?? tile?.height ?? 0;
      const scale = Math.min(width,height)*0.58;
      visible.add(placeable);
      let badge = passwordBadges.get(placeable);
      if (!badge || badge.destroyed) {
        badge = placeable.addChild(brokenPasswordBadge());
        passwordBadges.set(placeable,badge);
      }
      badge.position.set(width/2,height/2);
      badge.scale.set(scale);
    }
    for (const [placeable,badge] of passwordBadges) {
      if (visible.has(placeable)) continue;
      if (!badge.destroyed) badge.destroy();
      passwordBadges.delete(placeable);
    }
  }

  function clear() {
    if (outlines && !outlines.destroyed) outlines.destroy();
    if (labels && !labels.destroyed) labels.destroy({children:true});
    outlines = undefined;
    labels = undefined;
    signature = "";
  }

  function refresh() {
    const scene = canvas?.ready && canvas.scene;
    if (!scene || !canvas?.primary || !canvas.interface || (!mapFor(scene) && !get(scene,scope+".links") && !get(scene,scope+".run"))) {
      refreshPasswords();
      refreshDefeatedArt();
      return clear();
    }
    const {runs:runners,full,authorized:canViewReveals,known,entered,current}=netView(scene);
    const map = mapFor(scene);
    if (map) {
      const hideUnknown = !full;
      // The seeded exploration mask covers the map, including any tiles drawn under the fog.
      for (const tile of scene.tiles ?? []) {
        if (!tileObject(tile)) continue;
        const floor = tileFloor(scene,tile);
        const mesh = tile.object?.mesh;
        if (!floor || !mesh) continue;
        if (hideUnknown && !known.has(floor)) {
          if (!concealed.has(mesh)) concealed.set(mesh,mesh.renderable);
          mesh.renderable = false;
        } else if (concealed.has(mesh)) {
          mesh.renderable = concealed.get(mesh)!;
          concealed.delete(mesh);
        }
      }
    }
    refreshPasswords(scene,canViewReveals ? runners[0] : undefined);
    const netScene=map || get(scene,scope+".links") || get(scene,scope+".sourceArchitecture") || get(scene,scope+".obstacle");
    refreshDefeatedArt(netScene && canViewReveals ? scene : undefined,runners[0]);
    const rooms = map?.rooms ?? [];
    const floors = rooms.flatMap(room=>{
      if (!room.regionId || !known.has(room.id)) return [];
      const bounds = roomBounds(scene,room);
      if (!bounds) return [];
      const legacyRoot = !map?.rootFloorId && room.id==="root";
      const root = legacyRoot || room.id===map?.rootFloorId;
      const address = "FLOOR\n" + room.depth + (room.branch?.toUpperCase() ?? "");
      const label = legacyRoot ? "ROOT" : address + (root ? " / ROOT" : "");
      return [{label,bounds,root,current:room.id===current}];
    });
    const roomsById = new Map(rooms.map(room=>[room.id,room]));
    const markers = Array.from(scene.walls ?? []).flatMap(wall=>{
      const passage = netPassage(wall);
      if (!passage || (!entered.has(passage.source) && !entered.has(passage.destination))) return [];
      const retreat = current===passage.destination || (!entered.has(passage.source) && entered.has(passage.destination));
      const toward = roomsById.get(retreat ? passage.source : passage.destination);
      if (!toward) return [];
      const [x1,y1,x2,y2] = wall.c;
      const x = (x1!+x2!)/2;
      const y = (y1!+y2!)/2;
      const rotation = x1===x2 ? (toward.x<x ? Math.PI : 0) : (toward.y<y ? -Math.PI/2 : Math.PI/2);
      return [{x,y,rotation}];
    });
    if (!floors.length && !markers.length) return clear();
    const grid = scene.grid.size;
    const color = map?.floorColor;
    const tint = typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? Number.parseInt(color.slice(1),16) : undefined;
    const next = JSON.stringify([scene.id,grid,tint,floors,markers]);
    if (outlines && !outlines.destroyed && labels && !labels.destroyed && signature===next) return;
    clear();
    const { PrimaryCanvasGroup } = foundry.canvas.groups;
    outlines = new foundry.canvas.primary.PrimaryGraphics({name:"pneuma-nettools-floors"});
    outlines.elevation = PrimaryCanvasGroup.BACKGROUND_ELEVATION;
    outlines.sortLayer = PrimaryCanvasGroup.SORT_LAYERS.DRAWINGS;
    outlines.eventMode = "none";
    canvas.primary.addChild(outlines);
    labels = canvas.interface.addChild(new PIXI.Container());
    labels.name = "pneuma-nettools-floor-labels";
    labels.zIndex = 1000;
    labels.eventMode = "none";
    labels.interactiveChildren = false;
    signature = next;
    for (const floor of floors) drawFloor(outlines,labels,floor.label,floor.bounds,grid,floor.current,floor.root,tint);
    for (const marker of markers) drawPassageMarker(labels,marker.x,marker.y,marker.rotation,grid);
  }

  function schedule() {
    if (pending) return;
    pending = true;
    queueMicrotask(()=>{
      pending = false;
      refresh();
    });
  }

  function recordFloorEntry(token: TokenDocument) {
    const scene = token.parent;
    if (!scene || !game.user?.isActiveGM || typeof get(token,scope+".runId")!=="string") return;
    const run = runnersFor(scene).find(member=>member.avatarId===token.id);
    const floor = run && tokenRoom(scene,token);
    if (!run || run.netOwner || !floor?.regionId || visitedNetFloors(token).includes(floor.id)) return;
    void onGMQueue(async()=>{
      if (scene.tokens.get(run.avatarId)!==token || !runnersFor(scene).some(member=>member.id===run.id)) return;
      const visited = visitedNetFloors(token);
      if (!visited.includes(floor.id)) {
        await scene.update(netRevealUpdate(scene,[floor.id],true));
        await token.update({[visitedPath]:[...visited,floor.id]});
      }
    },sceneResources(scene)).catch(error=>console.error(MODULE_ID,"Could not record a visited NET floor",error));
  }

  function updateVision(scene:Scene, force=false) {
    if (!canvas?.ready || canvas.scene!==scene) return;
    clearNetView();
    const owners=game.user?.isGM ? residentTokens(scene) : [];
    for (const owner of owners) prepareNetObjectDetection(owner);
    const runs=runnersFor(scene);
    const focus=game.user?.isGM ? selectedRunner(scene,runs)?.id :
      canvas.tokens?.controlled?.find(t=>runs.some(run=>run.netOwner && run.avatarId===t.document.id))?.document.id;
    const state=JSON.stringify([scene.id,owners.map(o=>o.id),focus,get(scene,scope+".links"),get(scene,scope+".playerListed"),
      !!get(scene,scope+".visibility"),runs.map(run=>[run.avatarId,run.userId,run.session?.detectedShades]),runs[0]?.watchers,
      [...revealedNetFloors(scene,runs)].sort(),[...enteredNetFloors(scene,runs)].sort()]);
    if (force || state!==visionState) canvas.perception.update({initializeVision:true});
    visionState=state;
  }

  Hooks.on("controlToken",token=>{
    const scene=token.document.parent;
    if (!scene || scene!==canvas?.scene || !mapFor(scene)) return;
    clearNetView();
    schedule();
    queueMicrotask(()=>updateVision(scene));
  });
  Hooks.on("canvasReady",()=>{
    const scene = canvas?.scene;
    if (scene && (mapFor(scene) || get(scene,scope+".links"))) {
      for (const run of runnersFor(scene)) {
        const avatar = scene.tokens.get(run.avatarId);
        if (avatar) prepareNetObjectDetection(avatar);
      }
      updateVision(scene,true);
    }
    schedule();
  });
  Hooks.on("canvasTearDown",()=>{visionState="";refreshPasswords();refreshDefeatedArt();clear();});
  Hooks.on("drawTile",tile=>{
    const {document} = tile;
    if (tileObject(document) || (document.parent && get(document.parent,scope+".obstacle.password")===document.id)) schedule();
  });
  Hooks.on("drawToken",token=>{ if (tokenObject(token.document) || defenderDefeated(token.document)) schedule(); });
  Hooks.on("refreshTile",tile=>{ if (passwordBadges.has(tile) || tile.mesh && dimmed.has(tile.mesh)) schedule(); });
  Hooks.on("refreshToken",token=>{ if (passwordBadges.has(token) || token.mesh && dimmed.has(token.mesh) || defenderDefeated(token.document)) schedule(); });
  Hooks.on("updateActor",(actor,changes)=>{
    if (["blackice","demon"].includes(String(actor.type).toLowerCase()) &&
      changesSeatFields(changes,["system.stats.rez.value"])) schedule();
  });
  for (const hook of ["createWall","updateWall","deleteWall"] as const) Hooks.on(hook,(wall:WallDocument)=>{
    if (wall.parent===canvas?.scene && netPassage(wall)) schedule();
  });
  Hooks.on("updateScene",(scene,changes)=>{
    const layout=changesSeatFields(changes,[scope+".runMap","grid.size"]);
    if (layout) invalidateRooms(scene);
    if (scene!==canvas?.scene) return;
    if (changesSeatFields(changes,["obstacle","run.opened","run.shared.unlocked","run.session.unlocked","run.shared.iceRez","run.session.iceRez"]
      .map(key=>scope+"."+key))) schedule();
    if (!layout && !changesSeatFields(changes,["links","visibility","playerListed","ownerActorIds","ownerTokenId","run.avatarId","run.userId","run.watchers","run.members",
      "run.revealedFloors","run.enteredFloors","run.session.scoutedFloors","run.session.detectedShades"].map(key=>scope+"."+key))) return;
    if (!visionState && !mapFor(scene) && !get(scene,scope+".links")) return;
    schedule();
    updateVision(scene,layout);
  });
  for (const hook of ["createRegion","updateRegion","deleteRegion"] as const) Hooks.on(hook,(region:RegionDocument)=>{
    if (region.parent) invalidateRooms(region.parent);
    if (region.parent===canvas?.scene) schedule();
  });
  Hooks.on("deleteToken",token=>{
    if (token.parent===canvas?.scene && (dimmed.size || tokenObject(token) || typeof get(token,scope+".runId")==="string")) schedule();
  });
  Hooks.on("deleteTile",tile=>{ if (tile.parent===canvas?.scene && passwordBadges.size) schedule(); });
  Hooks.on("updateTile",(tile,changes)=>{
    const scene = tile.parent;
    if (scene && scene===canvas?.scene && changes.hidden!==undefined &&
      (tileObject(tile) || get(scene,scope+".obstacle.password")===tile.id)) schedule();
  });
  // Foundry 13.351 emits this hook, but the pinned v13 types omit it.
  (Hooks.on as (name: "moveToken", callback: (token: TokenDocument)=>void)=>number)("moveToken",recordFloorEntry);
  Hooks.on("updateToken",(token,changes)=>{
    const scene = token.parent;
    if (scene===canvas?.scene && changesSeatFields(changes,["delta.system.stats.rez.value","actorId","actorLink"])) schedule();
    if (scene===canvas?.scene && changes.hidden!==undefined && tokenObject(token)) schedule();
    if (!scene) return;
    const moved = changes.x!==undefined || changes.y!==undefined || changes.elevation!==undefined;
    if (typeof get(token,scope+".runId")!=="string") {
      if (moved && scene===canvas?.scene && ownerView(scene,token)) schedule();
      return;
    }
    const changedVisits = changesSeatFields(changes,[visitedPath]);
    if (scene===canvas?.scene && (moved || changedVisits)) {
      schedule();
      if (changedVisits && mapFor(scene)) updateVision(scene);
    }
    if (moved) recordFloorEntry(token);
  });
}
