export interface Network {
  publicName:string;
  logo:string;
  welcome:string;
  typewriter?:boolean;
  playlistId:string;
  keepPlaying:boolean;
}

export function networkFor(scene:Scene):Network|undefined {
  const flags=scene.flags?.["pneuma-nettools"] as {links?:{architectureUuid:string};sourceArchitecture?:string}|undefined;
  const uuid=flags?.links?.architectureUuid ?? flags?.sourceArchitecture;
  if (!uuid || typeof fromUuidSync!=="function") return;
  const item=fromUuidSync(uuid);
  if (!item) return;
  return foundry.utils.getProperty(item,"flags.pneuma-nettools.architecture.network") as Network|undefined;
}

export function networkName(scene:Scene) {
  return networkFor(scene)?.publicName || scene.name;
}
