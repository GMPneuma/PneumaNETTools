export const entranceSides = ["left","top","right","bottom"] as const;
export type EntranceSide = typeof entranceSides[number];
export const DEFAULT_FLOOR_COLOR = "#71efff";

export interface SceneBackground {
  id:string;
  name:string;
  src:string;
  entranceSide?:EntranceSide | null;
  gridColor?:string | null;
  floorColor?:string | null;
  edgeMargin?:number | null;
}

export const archiveBackground: SceneBackground = {
  id:"archive-static", name:"The Net - Archive (default)", src:"modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-4k.webp",
};
// Keep the original preset ID so saved animated maps retain their selection and layout.
export const archiveBackgrounds: SceneBackground[] = [
  archiveBackground,
  {id:"archive", name:"The Net - Archive (Animated)", src:"modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-VTT4K.webm"},
];
export const meatspaceBackground: SceneBackground = {
  id:"meatspace", name:"Use Meatspace Background", src:archiveBackground.src,
};
export const meatspaceBackgroundFlag = "flags.pneuma-nettools.meatspaceBackgroundSource";
export const systemBackgrounds: SceneBackground[] = [
  {id:"blank-static", name:"Blank NET map (static)", src:"systems/cyberpunk-red-core/tiles/netarch/S0L-BlankNetMap-4k.jpg"},
  {id:"blank-animated", name:"Blank NET map (animated)", src:"systems/cyberpunk-red-core/tiles/netarch/S0L-BlankNetMap-VTT.webm"},
];

declare global {
  interface SettingConfig { "pneuma-nettools.sceneBackgrounds": SceneBackground[] }
}

export function backgroundChoices(): SceneBackground[] {
  const entries = game.settings?.get("pneuma-nettools","sceneBackgrounds");
  const saved = Array.isArray(entries) ? entries : systemBackgrounds;
  const bundled = archiveBackgrounds.map(preset=>({...saved.find(entry=>entry.id===preset.id),...preset}));
  return structuredClone([...bundled,...saved.filter(entry=>!bundled.some(preset=>preset.id===entry.id))]);
}

export function resolveBackground(saved: SceneBackground): SceneBackground {
  if (saved.id===meatspaceBackground.id) return meatspaceBackground;
  return backgroundChoices().find(choice=>choice.id===saved.id) ?? saved;
}

export function meatspaceBackgroundSource(choice: SceneBackground | undefined, meatspace: Scene | undefined) {
  return choice?.id===meatspaceBackground.id ? meatspace?.background?.src || null : null;
}

export function renderBackgroundPreview(preview: HTMLElement, path: string | null | undefined, fullSize=false) {
  const src = path?.trim();
  if (!src) { preview.replaceChildren(); return; }
  const archive = !fullSize && archiveBackgrounds.some(preset=>preset.src===src);
  if (!archive && /\.(webm|mp4|m4v|ogg|ogv|mov)(?:[?#]|$)/i.test(src)) {
    const video = document.createElement("video");
    video.muted = true;
    video.controls = fullSize;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = src.includes("#") ? src : src+"#t=0.1";
    preview.replaceChildren(video);
  } else {
    const image = document.createElement("img");
    image.alt = "";
    image.src = archive ? "modules/pneuma-nettools/assets/archive-background-preview.webp" : src;
    preview.replaceChildren(image);
  }
}
