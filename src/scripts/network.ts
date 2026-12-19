export interface Network {
  publicName:string;
  color?:string;
  logo?:string; // Legacy override, retired when the GM selects an item icon.
  welcome:string;
  typewriter?:boolean;
  playlistId:string;
  keepPlaying:boolean;
}

export const NETWORK_COLOR_PATH = "flags.pneuma-nettools.architecture.network.color";
export const isNetworkColor = (value:unknown): value is string => typeof value==="string" && /^#[\da-f]{6}$/i.test(value);

export function withNetworkIcon(network:Network|undefined,icon:unknown):Network {
  return {publicName:"",welcome:"",playlistId:"",keepPlaying:true,...network,
    logo:network?.logo || (typeof icon==="string" ? icon : "")};
}

export function networkFor(scene:Scene):Network|undefined {
  const flags=scene.flags?.["pneuma-nettools"] as {links?:{architectureUuid:string};sourceArchitecture?:string}|undefined;
  const uuid=flags?.links?.architectureUuid ?? flags?.sourceArchitecture;
  if (!uuid || typeof fromUuidSync!=="function") return;
  const item=fromUuidSync(uuid);
  if (!item) return;
  const network=foundry.utils.getProperty(item,"flags.pneuma-nettools.architecture.network") as Network|undefined;
  return withNetworkIcon(network,foundry.utils.getProperty(item,"img"));
}

export function networkName(scene:Scene) {
  return networkFor(scene)?.publicName || scene.name;
}
