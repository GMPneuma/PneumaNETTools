import type { ArchDraft, ArchFloor } from "./architecture-model.js";
import { CUSTOM_ART, objectCatalog, rootArtwork } from "./architecture-catalog.js";

type Edge = [number, number, number, number];

/** Coordinates are grid intersections until the scene's final padded origin is known. */
export function floorPlan(draft: ArchDraft) {
  const rooms: {floor: ArchFloor; x: number; y: number}[] = [];
  const cells = new Map<string, {x: number; y: number; area: string}>();
  const passages: {edge: Edge; source: string; destination: string}[] = [];
  // Lay out both sides in the same local coordinates; reflect the second
  // side across the center of the three-cell-wide main aisle.
  let reflected = false;
  const cellY = (y:number) => reflected ? 6-y : y;
  function cell(x: number, y: number, area: string) {
    y = cellY(y);
    const key = [x,y].join();
    if (cells.has(key)) throw Error("Overlapping NET floors at " + key);
    cells.set(key, {x,y,area});
  }
  function passage(edge: Edge, source: string, destination: string) {
    if (reflected) edge = [edge[0],7-edge[3],edge[2],7-edge[1]];
    passages.push({edge, source, destination});
  }

  const roots = draft.floors.filter(f=>!f.parentId);
  const main = roots.find(f=>f.branch==="a") ?? roots[0];
  const upperForks = new Set<string>();
  let forkIndex = 0;
  for (let floor = main; floor;) {
    const children = draft.floors.filter(other=>other.parentId===floor!.id);
    const next = children.find(other=>other.branch===floor!.branch);
    for (const child of children) if (child !== next && forkIndex++ % 2) upperForks.add(child.id);
    floor = next;
  }

  function place(floor: ArchFloor, x: number, y: number, trunk = false): number {
    if (floor.objects.length > 3) throw Error("Move the excess objects on floor " + floor.depth + floor.branch + " before generating its room.");
    if (!trunk || !reflected) {
      rooms.push({floor,x,y:reflected ? cellY(y+2) : y});
      for (let dx=0; dx<2; dx++) for (let dy=0; dy<3; dy++) cell(x+dx,y+dy,floor.id);
    }
    const children = draft.floors.filter(other => other.parentId === floor.id);
    const next = children.find(other => other.branch === floor.branch);
    let bottom = y+3;
    if (next) {
      if (!trunk || !reflected) passage([x+2,y,x+2,y+3], floor.id, next.id);
      bottom = place(next,x+2,y,trunk);
    }
    const forks = children.filter(other => other !== next && (!trunk || upperForks.has(other.id) === reflected));
    if (!forks.length) return bottom;
    let extensionEnd = y+3;
    for (const branch of forks) {
      extensionEnd = bottom+3;
      passage([x+2,bottom,x+2,extensionEnd],floor.id,branch.id);
      bottom = place(branch,x+2,bottom);
    }
    for (let row=y+3; row<extensionEnd; row++) {
      cell(x,row,floor.id);
      cell(x+1,row,floor.id);
    }
    return bottom;
  }

  let row = 2;
  if (main) {
    row = place(main,2,row,true)+1;
    reflected = true;
    place(main,2,2,true);
    reflected = false;
  }
  for (const floor of roots) if (floor !== main) row = place(floor,2,row)+1;
  const side = draft.entranceSide ?? "left";
  const vertical = side === "top" || side === "bottom";
  const root = rooms.find(({floor})=>floor.id===draft.rootId);
  const length = Math.max(4,...rooms.map(r=>r.x+4));
  const reach = Math.max(0,...rooms.map(r=>Math.abs(r.y-2)));
  const breadth = 7+reach*2;
  return {rooms,cells,passages,side,vertical,mainId:main?.id,root,rootArt:draft.rootArt,
    width:vertical ? breadth : length,height:vertical ? length : breadth};
}

function wallsAround(cells: ReturnType<typeof floorPlan>["cells"], openings: Edge[]) {
  const edges = new Map<string, Edge>();
  for (const {x,y,area} of cells.values()) {
    const boundary = (neighborX: number, neighborY: number, edge: Edge) => {
      if (cells.get([neighborX,neighborY].join())?.area !== area) edges.set(edge.join(),edge);
    };
    boundary(x-1,y,[x,y,x,y+1]);
    boundary(x+1,y,[x+1,y,x+1,y+1]);
    boundary(x,y-1,[x,y,x+1,y]);
    boundary(x,y+1,[x,y+1,x+1,y+1]);
  }
  for (const [x1,y1,x2,y2] of openings) {
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    for (let x=x1,y=y1; x!==x2 || y!==y2; x+=dx,y+=dy) {
      edges.delete([x,y,x+dx,y+dy].join());
    }
  }
  return edges;
}

export function roomDocuments(plan: ReturnType<typeof floorPlan>, grid: number, ox: number, oy: number, width=plan.width*grid, height=plan.height*grid) {
  const objects: {x:number; y:number; art:string; kind:string; floorId:string; objectId:string; slot:number; name:string; customName?:string; customArt?:string}[] = [];
  const walls: WallDocument.CreateData[] = [];
  const catalog = objectCatalog();
  const columns = Math.floor(width/grid), rows = Math.floor(height/grid);
  const cross = Math.round(((plan.vertical ? columns : rows)-7)/2);
  const point = (x:number,y:number):[number,number] => {
    y += cross;
    switch (plan.side) {
      case "top": return [columns-y,x];
      case "right": return [columns-x,rows-y];
      case "bottom": return [y,rows-x];
      default: return [x,y];
    }
  };
  const rowBounds = new Map<string,{top:number; bottom:number}>();
  for (const {y,area} of plan.cells.values()) {
    const rows = rowBounds.get(area);
    if (rows) {
      rows.top = Math.min(rows.top,y);
      rows.bottom = Math.max(rows.bottom,y+1);
    } else rowBounds.set(area,{top:y,bottom:y+1});
  }
  function room(id:string,parentId:string|null,depth:number,branch:string,x:number,y:number) {
    const [cx,cy]=point(x+0.5,y+1.5);
    const {top,bottom} = rowBounds.get(id)!;
    const corners=[point(x,top),point(x+2,bottom)];
    const bounds: [number,number,number,number] = [
      ox+Math.min(...corners.map(c=>c[0]))*grid,oy+Math.min(...corners.map(c=>c[1]))*grid,
      ox+Math.max(...corners.map(c=>c[0]))*grid,oy+Math.max(...corners.map(c=>c[1]))*grid,
    ];
    return {id,parentId,depth,branch,x:ox+(cx-0.5)*grid,y:oy+(cy-0.5)*grid,bounds};
  }
  const rooms = plan.rooms.map(({floor,x,y})=>room(floor.id,floor.parentId,floor.depth,floor.branch,x,y));
  const rootId = plan.root?.floor.id;
  const rootRoom = rooms.find(room=>room.id===rootId);
  const root = rootRoom && {
    x:rootRoom.bounds[2]-grid, y:rootRoom.bounds[3]-grid,
    art:plan.rootArt || rootArtwork(), floorId:rootRoom.id,
  };
  for (const {floor,x,y} of plan.rooms) {
    floor.objects.forEach((object,slot) => {
      const {id:objectId,kind} = object;
      const entry = catalog.find(entry=>entry.id===kind);
      const customArt = typeof object.properties.artwork === "string" ? object.properties.artwork : undefined;
      const art = customArt || entry?.art || CUSTOM_ART;
      const customName = typeof object.properties.name === "string" ? object.properties.name.trim() : undefined;
      let [cx,cy] = point(x+1.5,y+slot+0.5);
      if (root?.floorId===floor.id && root.x===ox+(cx-0.5)*grid && root.y===oy+(cy-0.5)*grid) {
        // Only a corner slot can collide, so the opposite square keeps the center arrival clear.
        [cx,cy] = point(x+0.5,y+slot+0.5);
      }
      objects.push({x:ox+(cx-0.5)*grid,y:oy+(cy-0.5)*grid,art,kind,floorId:floor.id,objectId,slot,name:customName || entry?.label || kind,
        ...(customName ? {customName} : {}),...(customArt ? {customArt} : {})});
    });
  }
  const passwordFloors = new Set(plan.rooms.filter(({floor}) => floor.objects.some(object =>
    (catalog.find(entry => entry.id === object.kind)?.template ?? object.kind) === "password")).map(({floor}) => floor.id));
  function wall([x1,y1,x2,y2]: Edge, passage?: {source: string; destination: string}) {
    const [ax,ay]=point(x1,y1), [bx,by]=point(x2,y2);
    walls.push({c:[ox+ax*grid,oy+ay*grid,ox+bx*grid,oy+by*grid],
      move:passage && !passwordFloors.has(passage.source) ? CONST.WALL_MOVEMENT_TYPES.NONE : CONST.WALL_MOVEMENT_TYPES.NORMAL,
      sight:CONST.WALL_SENSE_TYPES.NORMAL, light:passage ? CONST.WALL_SENSE_TYPES.NONE : CONST.WALL_SENSE_TYPES.NORMAL,
      flags:{"pneuma-nettools":{generated:passage ? {kind:"passage",source:passage.source,destination:passage.destination} : {kind:"wall"}}},
    } as WallDocument.CreateData);
  }
  for (const edge of wallsAround(plan.cells,plan.passages.map(passage=>passage.edge)).values()) wall(edge);
  for (const passage of plan.passages) wall(passage.edge,passage);
  return {objects,walls,rooms,root,entryId:plan.mainId};
}
