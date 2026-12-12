import { catalogActor, catalogEntryForToken, CUSTOM_ART, isIceEntry, objectCatalog, rootArtwork } from "./architecture-catalog.js";
import { archiveBackground, archiveBackgrounds, backgroundChoices, meatspaceBackgroundFlag, meatspaceBackgroundSource, systemBackgrounds } from "./architecture-backgrounds.js";
import { physicalScene } from "./access.js";
import { exploredFog, seedNetExploration } from "./architecture-fog.js";
import { floorPlan, roomDocuments } from "./architecture-rooms.js";
import { validateDemons, inPlaceArchitectureUpdate, newFloorObject, readArchitecture, saveArchitecture } from "./architecture-model.js";
import { passageMovementUpdates, tokenRoom } from "./net-session.js";
import { closeRun, linksFor, runFor } from "./run.js";
import { prepareObstacle, releaseObstacle } from "./obstacle.js";
import { onGMQueue, sceneResources } from "./run-channel.js";
import { findNETToolsFolder } from "./netarch/world-folders.js";

declare global {
  interface FlagConfig {
    Region: {"pneuma-nettools":{floorId?:string}};
    Scene: {"pneuma-nettools": {sourceArchitecture?: string; unassignedColor?:string; allowJackIn?:boolean}};
  }
}

const scope = "flags.pneuma-nettools.";
const revisionPath = scope + "rebuildRevision";
const MAX_NET_GRID_SIZE = 110;
const DEFAULT_NET_WIDTH = 1320;
const DEFAULT_NET_HEIGHT = 880;
export const NET_BACKGROUND = archiveBackground.src;
const nativeBackgrounds = new Set(systemBackgrounds.map(entry=>entry.src));
const templateThumb = "systems/cyberpunk-red-core/assets/scenes/Netarch_Template_thumb.webp";
const stockTile = /(?:^|\/)systems\/cyberpunk-red-core\/tiles\/netarch\/(?:WebP|WebM)\/+(Arrow|Root|Password(?:DV\d+)?|File(?:DV\d+)?|ControlNode(?:DV\d+)?|BlackIce|Asp|Dragon|Giant|Hellhound|Killer|Kraken|Liche|Raven|Sabertooth|Scorpion|Skunk|Wisp|Demon|Balron|Efreet|Imp)\.(?:webp|webm)$/i;
const get = (document: object, path: string) => foundry.utils.getProperty(document, path);
type RebuildProgress = (message: string) => void;

function nativeTile(tile: TileDocument, grid: number) {
  const src = String(tile.texture.src ?? "").split(/[?#]/)[0]!;
  const match = stockTile.exec(src);
  if (!match) return false;
  // RED's stock generator emits three-cell floor tiles and one-cell connectors.
  if (match[1]!.toLowerCase() === "arrow") return tile.height === grid && tile.width > 0 && tile.width < 2*grid;
  return tile.width === 3*grid && tile.height === 3*grid &&
    Number.isInteger((tile.x/grid - 2)/4) && Number.isInteger((tile.y/grid - 2)/4);
}

export function architectureScenes(item: Item): Scene[] {
  const scenes = game.scenes?.contents ?? [];
  const native = (item as Item & {scene?: Scene}).scene;
  return scenes.filter(scene => {
    const assigned = linksFor(scene)?.architectureUuid ?? get(scene, scope+"sourceArchitecture");
    if (typeof assigned === "string") return assigned === item.uuid;
    if (scenes.some(net => linksFor(net)?.meatspaceSceneUuid === scene.uuid)) return false;
    if (native?.id === scene.id) return true;
    // Recover stock-generated world-item scenes from before a persistent source link existed.
    return !item.parent && !item.pack && (scene.name === item.name || scene.name === item.name+" (animated)") &&
      game.items?.filter(i => String(i.type) === "netarch" && i.name === item.name).length === 1 &&
      (archiveBackgrounds.some(preset=>preset.src===scene.background.src) || nativeBackgrounds.has(scene.background.src ?? "")) &&
      scene.tiles.some(t => nativeTile(t, scene.grid.size));
  });
}

function sceneLayout(draft:ReturnType<typeof readArchitecture>,src:string | null | undefined,width:number,height:number) {
  const preset = draft.background ?? backgroundChoices().find(choice=>choice.src===src);
  const plan = floorPlan({...draft,entranceSide:preset?.entranceSide ?? draft.entranceSide});
  const edgeMargin = preset?.edgeMargin ?? 0;
  const reserved = 2*edgeMargin;
  const grid = Math.max(CONST.GRID_MIN_SIZE,Math.min(MAX_NET_GRID_SIZE,
    Math.floor((width-reserved)/plan.width),Math.floor((height-reserved)/plan.height)));
  // Use whole cells for placement. The plan already adds two empty cells at its edges.
  const inset = Math.floor(edgeMargin/grid)*grid;
  return {plan,grid,inset,width:Math.max(width,plan.width*grid+reserved),height:Math.max(height,plan.height*grid+reserved),
    gridColor:preset?.gridColor ?? draft.gridColor ?? (preset ? "#000000" : undefined),floorColor:preset?.floorColor ?? null};
}

export async function createArchitectureScene(item: Item, meatspace: Scene): Promise<Scene> {
  const draft = readArchitecture(item);
  const background = meatspaceBackgroundSource(draft.background,meatspace) ?? draft.background?.src ?? NET_BACKGROUND;
  const {grid:size,gridColor,width,height} = sceneLayout(draft,background,DEFAULT_NET_WIDTH,DEFAULT_NET_HEIGHT);
  const [net] = await Scene.createDocuments([{name:item.name, folder:meatspace.folder?.id ?? null, active:false, navigation:false,
    ownership:{default:CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE}, tokenVision:true, padding:0,
    grid:{type:CONST.GRID_TYPES.SQUARE,size,distance:2,units:"m",...(gridColor ? {color:gridColor} : {})},
    width,height,background:{src:background},
    flags:{"pneuma-nettools":{sourceArchitecture:item.uuid,allowJackIn:false}},
  }]);
  if (!net) throw Error("The NET scene could not be created.");
  try {
    await rebuildScene(net,item,String(get(item,revisionPath) ?? foundry.utils.randomID()),undefined,meatspace);
  } catch (error) {
    await net.delete();
    throw error;
  }
  return net;
}

export function hasExistingBackground(item: Item) {
  return architectureScenes(item).some(scene=>scene.background.src !== NET_BACKGROUND);
}

const creatingTemplates = new Map<string,Promise<Actor>>();

async function netObjectActor(template: "rootTemplate" | "objectTemplate"): Promise<Actor> {
  const existing = game.actors?.find(actor => get(actor,scope+template) === true);
  if (existing) return existing;
  const pending = creatingTemplates.get(template);
  if (pending) return pending;
  const root = template==="rootTemplate";
  const work = (async () => {
    const [actor] = await Actor.createDocuments([{
      name:root ? "NET Root" : "NET Object", type:"container", img:root ? rootArtwork() : CUSTOM_ART,
      folder:findNETToolsFolder("Actor")?.id ?? null,
      flags:{"pneuma-nettools":{[template]:true},"cyberpunk-red-core":{"container-type":"custom"}},
      system:{}, items:[], ownership:{default:CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE},
    }] as unknown as Actor.CreateData[]);
    if (!actor) throw Error("Foundry could not create the NET object actor.");
    return actor;
  })().finally(()=>{ creatingTemplates.delete(template); });
  creatingTemplates.set(template,work);
  return work;
}

interface RebuildCleanup {
  revision:string;
  Region:string[];
  Token:string[];
  Wall:string[];
  Tile:string[];
}

async function finishRebuildCleanup(scene:Scene,item:Item,cleanup:RebuildCleanup) {
  for (const [type,collection] of [["Region","regions"],["Token","tokens"],["Wall","walls"],["Tile","tiles"]] as const) {
    const ids=cleanup[type].filter(id=>scene[collection].has(id));
    if (!ids.length) continue;
    await scene.deleteEmbeddedDocuments(type,ids);
    if (ids.some(id=>scene[collection].has(id))) throw Error("Foundry did not remove every old NET "+type+".");
  }
  if (linksFor(scene)) await prepareObstacle(scene,item);
  await scene.update({[scope+"-=rebuildCleanup"]:null});
}

export async function rebuildScene(scene: Scene, item: Item, revision: string, progress?: RebuildProgress,
  meatspace: Scene | undefined = physicalScene(scene)) {
  progress?.(`Preparing ${scene.name}…`);
  const pending=get(scene,scope+"rebuildCleanup") as RebuildCleanup|undefined;
  if (pending) {
    await finishRebuildCleanup(scene,item,pending);
    if (pending.revision===revision) return;
  }
  const draft = readArchitecture(item);
  const demons=validateDemons(draft);
  const source = meatspaceBackgroundSource(draft.background,meatspace);
  const background = source ?? draft.background?.src;
  const previousSource = get(scene,meatspaceBackgroundFlag) ?? null;
  const previousGrid = scene.grid.size;
  const sceneWidth = scene.width ?? DEFAULT_NET_WIDTH;
  const sceneHeight = scene.height ?? DEFAULT_NET_HEIGHT;
  const {plan,grid,gridColor,floorColor,inset,width,height} = sceneLayout(draft,scene.background.src,sceneWidth,sceneHeight);
  const adoptNative = !get(scene, scope+"builtRevision") || (
    !scene.tiles.some(tile=>!!get(tile,scope+"generated")) &&
    !scene.tokens.some(token=>!!get(token,scope+"generatedObject")));
  const old = scene.tiles.filter(t => !!get(t, scope+"generated") || (adoptNative && nativeTile(t, previousGrid)));
  const oldIds = old.map(t => t.id!);
  const oldWallIds = scene.walls.filter(wall => !!get(wall, scope+"generated")).map(wall=>wall.id!);
  const iceActors = new Map<string,Actor>();
  for (const entry of objectCatalog().filter(isIceEntry)) {
    if (!draft.floors.some(floor => floor.objects.some(object => object.kind === entry.id))) continue;
    const actor = catalogActor(entry);
    if (!actor && entry.id==="blackice") throw Error("Replace generic Black ICE with a named or custom Black ICE in the NetArch editor before building this scene.");
    if (!actor) throw Error("Choose a Black ICE actor for " + entry.label + " in the Object Catalog before building this scene.");
    iceActors.set(entry.id,actor);
  }
  const run = runFor(scene);
  if (run) await closeRun(scene, run);
  // Closing a run can restore defeated defenders from its baseline.
  const oldTokens = scene.tokens.filter(token =>
    !!get(token,scope+"generatedDemon") || !!get(token,scope+"generatedIce") || !!get(token,scope+"generatedRoot") || !!get(token,scope+"generatedObject")).map(token=>token.id!);
  const hadObstacle=!!get(scene,scope+"obstacle");
  await releaseObstacle(scene);
  const previousLayout={width:sceneWidth,height:sceneHeight,tokenVision:scene.tokenVision,
    "grid.size":previousGrid,"grid.color":scene._source?.grid.color,background:{src:scene.background.src},
    ...(previousSource!==source ? {[meatspaceBackgroundFlag]:previousSource} : {}),
    fog:scene._source?.fog && foundry.utils.deepClone(scene._source.fog)};
  try {
    await scene.update({width, height, tokenVision:true, fog:exploredFog,
      ...(grid !== previousGrid ? {"grid.size":grid} : {}),
      ...(gridColor ? {"grid.color":gridColor} : {}),
      ...(background && background !== scene.background.src ? {background:{src:background}} : {}),
      ...(source!==previousSource ? {[meatspaceBackgroundFlag]:source} : {})}, {autoReposition:false});
    const {objects,walls,rooms,root,entryId} = roomDocuments(plan,grid,
      (scene.dimensions?.sceneX ?? 0)+inset,(scene.dimensions?.sceneY ?? 0)+inset,width-2*inset,height-2*inset);
    // The v13 type declarations resolve Scene's Region operations to Note documents.
    const regionDocuments = scene as unknown as {
      createEmbeddedDocuments(name:"Region",data:RegionDocument.CreateData[]):Promise<RegionDocument[]>;
      updateEmbeddedDocuments(name:"Region",data:RegionDocument.UpdateData[]):Promise<RegionDocument[]>;
    };
    const floorRegions = scene.regions.filter(region=>typeof get(region,scope+"floorId") === "string");
    const regionsByFloor = new Map(floorRegions.map(region=>[get(region,scope+"floorId") as string,region]));
    const missingRegions: RegionDocument.CreateData[] = [];
    const updatedRegions: RegionDocument.UpdateData[] = [];
    const previousRegionShapes: RegionDocument.UpdateData[] = [];
    for (const {id,depth,branch,bounds:[left,top,right,bottom]} of rooms) {
      const shape = {type:"rectangle" as const,x:left,y:top,width:right-left,height:bottom-top,rotation:0,hole:false};
      const region = regionsByFloor.get(id);
      if (!region) {
        missingRegions.push({name:`NET Floor ${depth}${branch.toUpperCase()}`,
          shapes:[shape],flags:{"pneuma-nettools":{floorId:id}}});
        continue;
      }
      const shapes = region.toObject().shapes;
      if (shapes.length !== 1 || Object.entries(shape).some(([key,value])=>foundry.utils.getProperty(shapes[0]!,key) !== value)) {
        updatedRegions.push({_id:region.id!,shapes:[shape]});
        previousRegionShapes.push({_id:region.id!,shapes});
      }
    }
    const tokenData: TokenDocument.CreateData[] = [];
    const occupied=new Set([...objects,...rooms,...(root ? [root] : [])].map(p=>p.x+","+p.y));
    for(const {actor,floorId} of demons){
      const room=rooms.find(r=>r.id===floorId)!;
      const [left,top,right,bottom]=room.bounds;
      const free:{x:number;y:number}[]=[];
      for(let y=top;y<bottom;y+=grid)for(let x=left;x<right;x+=grid){
        if(!occupied.has(x+","+y))free.push({x,y});
      }
      // Keep the arrival square clear and prefer a vacant cell near it.
      const distance=(p:{x:number;y:number})=>Math.abs(p.x-room.x)+Math.abs(p.y-room.y);
      const {x,y}=free.sort((a,b)=>distance(a)-distance(b))[0] ?? room;
      occupied.add(x+","+y);
      const token=await actor.getTokenDocument({actorLink:false,width:1,height:1,x,y,hidden:false,
        flags:{"pneuma-nettools":{generatedDemon:{floorId}}}} as TokenDocument.CreateData);
      tokenData.push(token.toObject());
    }
    for (const {x,y,art,name,customName,customArt,...placement} of objects) {
      const ice = iceActors.get(placement.kind);
      const actor = ice ?? await netObjectActor("objectTemplate");
      const token = await actor.getTokenDocument({actorLink:false,width:1,height:1,x,y,
        ...(ice ? {} : {name,texture:{src:art},hidden:false,disposition:CONST.TOKEN_DISPOSITIONS.NEUTRAL,sight:{enabled:false},light:{bright:0,dim:0}}),
        ...(ice && (customName || placement.kind.startsWith("custom-")) ? {name:customName || name} : {}),
        ...(ice && customArt ? {texture:{src:customArt}} : {}),
        flags:{"pneuma-nettools":{[ice ? "generatedIce" : "generatedObject"]:placement}}} as TokenDocument.CreateData);
      const data = token.toObject();
      if (ice) {
        const {scaleX,scaleY} = data.texture;
        const scale = Math.min(1,0.9 / Math.max(Math.abs(scaleX),Math.abs(scaleY)));
        data.texture.scaleX = scaleX * scale;
        data.texture.scaleY = scaleY * scale;
      }
      tokenData.push(data);
    }
    progress?.(`Rebuilding floors, walls, and tokens for ${scene.name}…`);
    const createdWalls = await scene.createEmbeddedDocuments("Wall", walls);
    let createdTokens: TokenDocument[] = [];
    let createdRegions: RegionDocument[] = [];
    let regionUpdatesStarted = false;
    try {
      if (createdWalls.length !== walls.length) throw Error("Foundry did not create every NET wall.");
      if (root) {
        const actor = await netObjectActor("rootTemplate");
        const token = await actor.getTokenDocument({name:"Root",actorLink:false,width:1,height:1,x:root.x,y:root.y,
          texture:{src:root.art},hidden:false,disposition:CONST.TOKEN_DISPOSITIONS.NEUTRAL,sight:{enabled:false},light:{bright:0,dim:0},
          flags:{"pneuma-nettools":{generatedRoot:{kind:"root",floorId:root.floorId}}}} as TokenDocument.CreateData);
        tokenData.push(token.toObject());
      }
      if (tokenData.length) createdTokens = await scene.createEmbeddedDocuments("Token",tokenData);
      if (createdTokens.length !== tokenData.length) throw Error("Foundry did not create every NET token.");
      if (missingRegions.length) createdRegions = await regionDocuments.createEmbeddedDocuments("Region",missingRegions);
      if (createdRegions.length !== missingRegions.length) throw Error("Foundry did not create every NET floor region.");
      for (const region of createdRegions) regionsByFloor.set(get(region,scope+"floorId") as string,region);
      if (rooms.some(room=>!regionsByFloor.get(room.id)?.id)) throw Error("A NET floor region could not be identified.");
      if (updatedRegions.length) {
        regionUpdatesStarted = true;
        const updated = await regionDocuments.updateEmbeddedDocuments("Region",updatedRegions);
        if (updated.length !== updatedRegions.length) throw Error("Foundry did not update every NET floor region.");
      }
      progress?.(`Finalizing ${scene.name}…`);
      const mappedRooms = rooms.map(({bounds: _bounds,...room})=>({...room,regionId:regionsByFloor.get(room.id)!.id!}));
      const usedRegions = new Set(mappedRooms.map(room=>room.regionId));
      const staleRegions = floorRegions.flatMap(region=>usedRegions.has(region.id!) ? [] : [region.id!]);
      for (const token of createdTokens) {
        const actor = token.actor;
        if (!actor || token.actorLink || !(get(token,scope+"generatedDemon") || get(token,scope+"generatedIce") || get(token,scope+"generatedObject"))) continue;
        const rez = get(actor, "system.stats.rez") as {max?:number;value?:number} | undefined;
        if (typeof rez?.max === "number" && Number.isFinite(rez.max) && rez.value !== rez.max) {
          const updated = await actor.update({"system.stats.rez.value":rez.max} as Record<string,unknown>);
          if (!updated) throw Error("Could not restore REZ for "+actor.name+".");
        }
      }
      await seedNetExploration(scene,Array.from(game.users ?? []));
      const cleanup:RebuildCleanup={revision,Region:staleRegions,Token:oldTokens,Wall:oldWallIds,Tile:oldIds};
      await scene.update({[scope+"-=demonShared"]:null,[scope+"-=demonSessions"]:null,
        [scope+"sourceArchitecture"]:item.uuid,[scope+"builtRevision"]:revision,[scope+"fullyExplored"]:true,
        [scope+"runMap"]:{rooms:mappedRooms,entryId,rootFloorId:root?.floorId,floorColor},[scope+"rebuildCleanup"]:cleanup});
    } catch (error) {
      if (regionUpdatesStarted) await regionDocuments.updateEmbeddedDocuments("Region",previousRegionShapes);
      if (createdRegions.length) await scene.deleteEmbeddedDocuments("Region",createdRegions.map(region=>region.id!));
      if (createdTokens.length) await scene.deleteEmbeddedDocuments("Token",createdTokens.map(token=>token.id!));
      if (createdWalls.length) await scene.deleteEmbeddedDocuments("Wall", createdWalls.map(w=>w.id!));
      throw error;
    }
  } catch (error) {
    await scene.update(previousLayout,{autoReposition:false});
    if (hadObstacle) await prepareObstacle(scene,item);
    throw error;
  }
  // Publish the replacement map before retiring the previous generation. Each deletion can be retried.
  await finishRebuildCleanup(scene,item,get(scene,scope+"rebuildCleanup") as RebuildCleanup);
}

export function addTokenToNetFloor(token: TokenDocument): Promise<void> {
  return onGMQueue(async()=>{
    const scene = token.parent;
    if (!scene || scene.tokens.get(token.id!)!==token ||
      ["runId","generatedDemon","generatedIce","generatedObject","generatedRoot"].some(flag=>get(token,scope+flag))) {
      throw Error("Choose a manually placed NET object token.");
    }
    const floor = tokenRoom(scene,token);
    if (!floor?.regionId) throw Error("Place the token inside a generated NET floor first.");
    const source = linksFor(scene)?.architectureUuid ?? get(scene,scope+"sourceArchitecture");
    const item = typeof source==="string" && await fromUuid(source);
    if (!(item instanceof Item) || String(item.type)!=="netarch") throw Error("The linked NET Architecture is unavailable.");
    const entry = catalogEntryForToken(token);
    if (!entry) throw Error("Match this token to an entry in the NET Object Catalog first.");
    const draft = readArchitecture(item);
    const savedFloor = draft.floors.find(candidate=>candidate.id===floor.id);
    if (!savedFloor) throw Error("The floor is missing from the saved architecture.");
    if (savedFloor.objects.length>=3) throw Error(`Floor ${savedFloor.depth}${savedFloor.branch.toUpperCase()} already has three objects.`);

    const object = newFloorObject(entry);
    if (token.name!==entry.label) object.properties.name = token.name;
    if (token.texture.src && token.texture.src!==entry.art) object.properties.artwork = token.texture.src;
    const ice = isIceEntry(entry);
    const marker = ice ? "generatedIce" : "generatedObject";
    const placement = {kind:object.kind,floorId:floor.id,objectId:object.id,slot:savedFloor.objects.length};
    savedFloor.objects.push(object);
    const previousLink = token.actorLink;
    const hadSight = token.sight.enabled;
    const run = runFor(scene);
    const baselinePath = scope+"run.baseline";
    const baseline = get(scene,baselinePath) as TokenDocument.CreateData[] | undefined;
    const originalWalls: {_id:string;move:WallDocument["move"]}[] = [];
    let baselineChanged = false;
    try {
      await token.update({[scope+marker]:placement,actorLink:false,...(ice ? {} : {"sight.enabled":false})});
      if (get(token,scope+marker+".objectId")!==object.id) throw Error("The token could not be added to the NET floor.");
      if (ice && run) {
        baselineChanged = true;
        await scene.update({[baselinePath]:[...(baseline ?? []),token.toObject()]});
      }
      if ((entry.template ?? entry.id)==="password") {
        const walls = passageMovementUpdates(scene,run?.session?.unlocked ?? []);
        originalWalls.push(...walls.map(({_id})=>({_id,move:scene.walls.get(_id)!.move})));
        if (walls.length) await scene.updateEmbeddedDocuments("Wall",walls);
      }
      await saveArchitecture(item,draft,{inPlace:true});
    } catch (error) {
      const rollback = await Promise.allSettled([
        originalWalls.length ? scene.updateEmbeddedDocuments("Wall",originalWalls) : undefined,
        baselineChanged ? scene.update(baseline ? {[baselinePath]:baseline} : {[scope+"run.-=baseline"]:null}) : undefined,
        token.update({[scope+"-="+marker]:null,actorLink:previousLink,...(ice ? {} : {"sight.enabled":hadSight})})
      ]);
      const failures = rollback.filter(result=>result.status==="rejected").map(result=>result.reason);
      if (failures.length) throw new AggregateError([error,...failures],"Adding the token failed and its previous state could not be fully restored.");
      throw error;
    }
  },token.parent ? sceneResources(token.parent) : undefined);
}

export function rebuildNetSpaceScene(scene: Scene, item: Item, progress?: RebuildProgress): Promise<void> {
  progress?.(`Waiting to rebuild ${scene.name}…`);
  return onGMQueue(async () => {
    if (!architectureScenes(item).includes(scene)) throw Error("The scene is no longer linked to this architecture.");
    const revision = get(item, revisionPath) ?? get(scene,scope+"rebuildCleanup.revision");
    await rebuildScene(scene, item, typeof revision === "string" ? revision : foundry.utils.randomID(), progress);
  },[item.uuid,...sceneResources(scene)]);
}

const rebuilds = new WeakMap<Item, {
  revision: string;
  work: Promise<void>;
  message: string;
  listeners: Set<RebuildProgress>;
}>();
export function rebuildAfterSave(item: Item, progress?: RebuildProgress): Promise<void> {
  const revision = get(item, revisionPath);
  if (!game.user?.isActiveGM || typeof revision !== "string") return Promise.resolve();
  let pending = rebuilds.get(item);
  if (pending?.revision !== revision) {
    const job = {revision, message: "Waiting to rebuild linked scenes…", listeners: new Set<RebuildProgress>(),
      work: onGMQueue(async () => {
        if (revision !== get(item, revisionPath)) return;
        const errors: string[] = [];
        for (const scene of architectureScenes(item)) {
          if (!get(scene,scope+"rebuildCleanup") && get(scene, scope+"builtRevision") === revision && get(scene, scope+"sourceArchitecture") === item.uuid) continue;
          try {
            await rebuildScene(scene, item, revision, message => {
              job.message = message;
              for (const listener of job.listeners) listener(message);
            });
          } catch (error) { errors.push(scene.name+" ("+String(error)+")"); }
        }
        if (errors.length) throw Error("NetArch saved. Could not rebuild "+errors.join(", ")+". Save again to retry.");
      },[item.uuid,...architectureScenes(item).flatMap(sceneResources)]),
    };
    void job.work.catch(()=>{if (rebuilds.get(item)===job) rebuilds.delete(item);});
    rebuilds.set(item,job);
    pending = job;
  }
  if (!progress) return pending.work;
  const {listeners, work, message} = pending;
  listeners.add(progress);
  progress(message);
  return work.finally(() => { listeners.delete(progress); });
}

function schedule(item: Item) {
  void rebuildAfterSave(item).catch(error => ui.notifications?.error(String(error)));
}

export function registerSceneRebuilds() {
  Hooks.once("setup", () => {
    // RED dispatches both Generate Map buttons through the NetArch item subclass.
    const sample = new CONFIG.Item.documentClass({name:"NET Architecture", type:"netarch"} as unknown as Item.CreateData);
    const prototype = Object.getPrototypeOf(sample);
    if (typeof prototype._addTilesToScene !== "function" || typeof prototype._removeAllTiles !== "function") return;
    // The replacement pass removes only generated documents and preserves GM decorations.
    prototype._removeAllTiles = async function() {};
    prototype._addTilesToScene = async function(this: Item & {scene:Scene}) {
      const revision = String(get(this,revisionPath) ?? get(this.scene,scope+"rebuildCleanup.revision") ?? foundry.utils.randomID());
      const build = () => rebuildScene(this.scene,this,revision);
      if (game.user?.isActiveGM) await onGMQueue(build,[this.uuid,...sceneResources(this.scene)]);
      else await build();
    };
  });
  Hooks.on("preCreateScene", (scene, data) => {
    // RED clones its static or animated template when generating a new architecture scene.
    if (!scene.pack && data.thumb === templateThumb && nativeBackgrounds.has(scene.background.src ?? "")) {
      scene.updateSource({background: {src: NET_BACKGROUND}}, {});
    }
  });
  Hooks.on("updateScene", (scene, changes) => {
    // Foundry does not broadcast another user's fog document updates.
    if (canvas?.ready && canvas.scene === scene &&
        (get(changes, scope+"fullyExplored") || get(changes, scope+"builtRevision")) && get(scene, scope+"fullyExplored")) {
      void canvas.fog.load().catch(error => ui.notifications?.error(String(error)));
    }
  });
  Hooks.on("createUser", user => {
    if (!game.user?.isActiveGM) return;
    for (const scene of game.scenes ?? []) if (get(scene,scope+"fullyExplored"))
      void onGMQueue(()=>seedNetExploration(scene,[user]),sceneResources(scene)).catch(error=>ui.notifications?.error(String(error)));
  });
  Hooks.on("preUpdateItem", (item, changes, options) => {
    if (String(item.type) !== "netarch" || get(options,inPlaceArchitectureUpdate) || get(changes, revisionPath)) return;
    // A portrait update refreshes the native sheet without resetting an active NET run.
    if ("img" in changes && Object.keys(changes).every(key=>["img","_id","_stats"].includes(key))) return;
    foundry.utils.setProperty(changes, revisionPath, foundry.utils.randomID());
  });
  Hooks.on("updateItem", (item, changes) => {
    if (String(item.type) === "netarch" && get(changes, revisionPath)) schedule(item);
  });
  async function pending() {
    if (!game.user?.isActiveGM) return;
    const uuids = new Set<string>();
    for (const scene of game.scenes ?? []) {
      const source = linksFor(scene)?.architectureUuid ?? get(scene, scope+"sourceArchitecture");
      if (typeof source !== "string" || !source) continue;
      uuids.add(source);
      if (get(scene,scope+"rebuildCleanup")) {
        const item=await fromUuid(source);
        if (item instanceof Item) await onGMQueue(async()=>{
          const cleanup=get(scene,scope+"rebuildCleanup") as RebuildCleanup|undefined;
          if (cleanup) await finishRebuildCleanup(scene,item,cleanup);
        },sceneResources(scene)).catch(error=>ui.notifications?.error(String(error)));
      }
      if (!get(scene, scope+"fullyExplored")) {
        await onGMQueue(async () => {
          if (get(scene, scope+"fullyExplored")) return;
          await seedNetExploration(scene, Array.from(game.users ?? []));
          await scene.update({tokenVision:true, fog:exploredFog, [scope+"fullyExplored"]:true});
        },sceneResources(scene));
      }
    }
    for (const uuid of uuids) {
      const item = await fromUuid(uuid);
      if (item instanceof Item && get(item, revisionPath)) schedule(item);
    }
  }
  const recover = () => pending().catch(error => ui.notifications?.error(String(error)));
  Hooks.once("ready", recover);
  Hooks.on("userConnected", recover);
}
