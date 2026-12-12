declare global {
  interface FlagConfig {
    FogExploration: {"pneuma-nettools": {maskSize: string}};
  }
}

export const exploredFog = {exploration:true, colors:{explored:"#888888"}};

// Foundry v13 stores exploration per scene and user, including offline users.
export async function seedNetExploration(scene: Scene, users: User[]) {
  if (!users.length) return;
  const width = scene.dimensions?.sceneWidth ?? scene.width!;
  const height = scene.dimensions?.sceneHeight ?? scene.height!;
  const resolution = Math.min(1, 4096 / Math.max(width, height));
  const w = Math.ceil(width * resolution), h = Math.ceil(height * resolution);
  const size = w + "x" + h;
  const Fog = CONFIG.FogExploration.documentClass;
  // The v13.351 runtime takes documents here. The v13 type package declares IDs.
  const load = Fog.load as unknown as (query: {scene: Scene; user: User}) => Promise<FogExploration | null>;
  const records = await Promise.all(users.map(user => load.call(Fog, {scene, user})));
  let explored: string | undefined;
  const create: FogExploration.CreateData[] = [];
  const update: FogExploration.UpdateData[] = [];
  for (const [i,user] of users.entries()) {
    const record = records[i];
    if (record?.explored && foundry.utils.getProperty(record, "flags.pneuma-nettools.maskSize") === size) continue;
    if (!explored) {
      const mask = document.createElement("canvas");
      mask.width = w;
      mask.height = h;
      const brush = mask.getContext("2d");
      if (!brush) throw Error("Cannot prepare the NET scene fog texture.");
      brush.fillStyle = "white";
      brush.fillRect(0, 0, w, h);
      explored = mask.toDataURL("image/png");
      if (!explored.startsWith("data:image/png;base64,")) throw Error("Cannot encode the NET scene fog texture.");
    }
    const data = {explored, timestamp:Date.now(), flags:{"pneuma-nettools":{maskSize:size}}};
    if (record) {
      // Fog.load caches only the current user's record. The v13 update backend
      // looks up every document by ID in the initiating client's collection.
      const collection = game.collections!.get("FogExploration") as unknown as Map<string, FogExploration>;
      collection.set(record.id!, record);
      update.push({_id:record.id!, ...data});
    } else create.push({scene:scene.id!, user:user.id!, ...data});
  }
  if (create.length && (await Fog.createDocuments(create)).length !== create.length) throw Error("Could not create every NET fog record.");
  if (update.length && (await Fog.updateDocuments(update)).length !== update.length) throw Error("Could not update every NET fog record.");
}
