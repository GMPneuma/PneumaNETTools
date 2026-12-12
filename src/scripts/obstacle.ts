const obstaclePath = "flags.pneuma-nettools.obstacle";

interface Obstacle {
  dv: number;
  name: string;
  password: string;
  file: string;
  route: { id: string; hidden: boolean }[];
  rootTokens?: { id: string; hidden: boolean }[];
  tokenVision: boolean;
  doorId?: string;
}

interface NativeFloor {
  floor: string;
  branch: string | null;
  content: string;
  dv: string;
}

function storedObstacle(scene: Scene): Obstacle | undefined {
  return foundry.utils.getProperty(scene, obstaclePath) as Obstacle | undefined;
}

function tileKind(tile: TileDocument): string | undefined {
  const kind = foundry.utils.getProperty(tile, "flags.pneuma-nettools.generated.kind");
  if (typeof kind === "string") return kind;
  const src = String(tile.texture.src ?? "").split(/[?#]/)[0]!;
  return src.match(/(?:^|\/)systems\/cyberpunk-red-core\/tiles\/netarch\/(?:WebP|WebM)\/+(Password|File|Arrow)(?:DV\d+)?\.(?:webp|webm)$/i)?.[1]?.toLowerCase();
}

function intact(scene: Scene, data: Obstacle | undefined): data is Obstacle {
  if (!data) return false;
  const password = scene.tiles.get(data.password);
  const file = scene.tiles.get(data.file);
  return !!password && tileKind(password) === "password" && !!file && tileKind(file) === "file";
}

export function passwordInfo(scene: Scene): { dv: number; name: string; tileId: string } | null {
  const data = storedObstacle(scene);
  return intact(scene, data) ? { dv: data.dv, name: data.name, tileId: data.password } : null;
}

export function obstacleEntry(scene: Scene): { x: number; y: number } | null {
  const data = storedObstacle(scene);
  if (!intact(scene, data)) return null;
  const tile = scene.tiles.get(data.password)!;
  const offset = foundry.utils.getProperty(tile,"flags.pneuma-nettools.generated.entryOffset");
  if (Array.isArray(offset) && offset.length === 2 && offset.every(Number.isFinite))
    return {x:tile.x+tile.width/2+offset[0]*scene.grid.size,y:tile.y+tile.height/2+offset[1]*scene.grid.size};
  return { x: tile.x + tile.width / 2 - (data.doorId ? scene.grid.size : 0), y: tile.y + tile.height / 2 };
}

/** The native generator places each horizontal connector flush against its destination tile. */
function findObstacle(scene: Scene, architecture: Item, previous?: Obstacle): Obstacle | null {
  const floors = foundry.utils.getProperty(architecture, "system.floors") as NativeFloor[] | undefined;
  if (!Array.isArray(floors) || floors.length !== 2) return null;
  const password = floors.find(f => f.content === "CPR.netArchitecture.floor.options.password");
  const file = floors.find(f => f.content === "CPR.netArchitecture.floor.options.file");
  if (!password || !file || (password.branch ?? "a") !== (file.branch ?? "a")
    || Number(file.floor) !== Number(password.floor) + 1 || !/^\d+$/.test(password.dv)) return null;

  const generated = scene.tiles.contents.filter(tile => foundry.utils.getProperty(tile, "flags.pneuma-nettools.generated"));
  if (generated.length && generated.filter(tile => !["arrow", "root"].includes(tileKind(tile) ?? "")).length !== 2) return null;
  const tiles = generated.length ? generated : scene.tiles.contents;
  const passwords = tiles.filter(tile => tileKind(tile) === "password");
  const files = tiles.filter(tile => tileKind(tile) === "file");
  const gate = passwords[0], destination = files[0];
  if (passwords.length !== 1 || files.length !== 1 || !gate || !destination
    || (!generated.length && (destination.x <= gate.x || gate.y !== destination.y))) return null;
  const destinationFloor = foundry.utils.getProperty(destination,"flags.pneuma-nettools.generated.floorId");
  const door = typeof destinationFloor === "string" && scene.walls.find(wall => foundry.utils.getProperty(wall,"flags.pneuma-nettools.generated.destination") === destinationFloor);
  if (typeof destinationFloor === "string" && (!door || !door.door)) return null;
  const arrows = tiles.filter(tile => tileKind(tile) === "arrow" && tile.rotation === 0
    && Math.abs(tile.x + tile.width - destination.x) <= 1
    && Math.abs(tile.y + tile.height / 2 - (destination.y + destination.height / 2)) <= 1);
  return {
    dv: Number(password.dv), name: `Floor ${password.floor} Password`, password: gate.id!, file: destination.id!,
    route: [destination, ...arrows, ...generated.filter(tile => tileKind(tile) === "root")].map(tile => ({
      id: tile.id!, hidden: previous?.route.find(row => row.id === tile.id)?.hidden ?? tile.hidden,
    })),
    rootTokens: Array.from(scene.tokens).filter(token=>foundry.utils.getProperty(token,"flags.pneuma-nettools.generatedRoot.kind") === "root")
      .map(token=>({id:token.id!,hidden:previous?.rootTokens?.find(row=>row.id===token.id)?.hidden ?? token.hidden})),
    tokenVision: previous?.tokenVision ?? scene.tokenVision,
    ...(door ? {doorId:door.id!} : {}),
  };
}

async function showRoute(scene: Scene, data: Obstacle, open: boolean): Promise<void> {
  const patches = [];
  for (const row of data.route) {
    const tile = scene.tiles.get(row.id);
    const expected = row.id === data.file ? "file" : tile && tileKind(tile) === "root" ? "root" : "arrow";
    const hidden = !open || row.hidden;
    if (tile && tileKind(tile) === expected && tile.hidden !== hidden) patches.push({ _id: row.id, hidden });
  }
  if (patches.length) await scene.updateEmbeddedDocuments("Tile", patches);
  const roots = (data.rootTokens ?? []).flatMap(row=>{
    const token = scene.tokens.get(row.id);
    const hidden = !open || row.hidden;
    return token && foundry.utils.getProperty(token,"flags.pneuma-nettools.generatedRoot.kind") === "root" && token.hidden !== hidden
      ? [{_id:row.id,hidden}] : [];
  });
  if (roots.length) await scene.updateEmbeddedDocuments("Token",roots);
}

export async function releaseObstacle(scene: Scene): Promise<void> {
  const data = storedObstacle(scene);
  if (!data) return;
  // Return to the GM's original vision policy before restoring the File and its connector.
  if (scene.tokenVision !== data.tokenVision) await scene.update({ tokenVision: data.tokenVision });
  await showRoute(scene, data, true);
  await scene.update({ "flags.pneuma-nettools.-=obstacle": null } as Record<string, unknown>);
}

export async function prepareObstacle(scene: Scene, architecture: Item): Promise<void> {
  const previous = storedObstacle(scene);
  const data = findObstacle(scene, architecture, previous);
  if (!data) {
    await releaseObstacle(scene);
    return;
  }
  if (previous && previous.file !== data.file) await releaseObstacle(scene);
  // Save original values first so setup can be repeated after a failed document operation.
  await scene.update({ [obstaclePath]: data } as Record<string, unknown>);
  await showRoute(scene, data, false);
  // The native template uses token vision; a spectator has no owned vision token here.
  if (!data.doorId && scene.tokenVision) await scene.update({ tokenVision: false });
  await setDoor(scene, data, false);
}

async function setDoor(scene: Scene, data: Obstacle, open: boolean) {
  if (!data.doorId) return;
  const wall = scene.walls.get(data.doorId);
  const ds = open ? CONST.WALL_DOOR_STATES.OPEN : CONST.WALL_DOOR_STATES.LOCKED;
  if (wall && wall.ds !== ds) await scene.updateEmbeddedDocuments("Wall", [{_id:wall.id!, ds}]);
}

export async function setObstacleOpen(scene: Scene, open: boolean): Promise<void> {
  const data = storedObstacle(scene);
  if (open && !intact(scene, data)) throw new Error("Configure the NET scene with a generated Password and File first.");
  // The runner can still Jack Out if the GM has removed a floor during play.
  if (data) {
    await setDoor(scene, data, open);
    await showRoute(scene, data, open);
  }
}

/** Route a connected runner’s relevant Fight tab controls to the active NET run. */
export function registerNetSheetActions(handler: (actor: Actor, token: TokenDocument | null, event: MouseEvent, control: HTMLElement) => boolean): void {
  const bound = new WeakSet<HTMLElement>();
  Hooks.on("renderActorSheetV2", (app: foundry.applications.sheets.ActorSheetV2, root: HTMLElement) => {
    if (bound.has(root)) return;
    bound.add(root);
    root.addEventListener("click", event => {
      if (!(event.target instanceof Element)) return;
      const control=event.target.closest<HTMLElement>(
        '[data-roll-type="interfaceAbility"]:is([data-interface-ability="backdoor"],[data-interface-ability="zap"]), ' +
        '.program-execution[data-program-id]:is([data-execution-type="rez"],[data-execution-type="derez"],[data-execution-type="atk"])',
      );
      if (!control || !handler(app.actor, app.token ?? null, event, control)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  });
}
