import { meatspaceBackgroundFlag } from "./architecture-backgrounds.js";
import { changesSeatFields } from "./netarch/changed-fields.js";

const fallbackTint = 0x85cbe8;
const maxTextureSize = 2048;

function stylePixels(pixels: ImageData) {
  const {data,width,height} = pixels;
  const light = new Uint8Array(width*height);
  for (let i=0; i<light.length; i++) {
    const offset = i*4;
    light[i] = (77*data[offset]! + 150*data[offset+1]! + 29*data[offset+2]!) >> 8;
  }
  for (let y=0; y<height; y++) {
    const scanline = y%4===0 ? .88 : 1;
    for (let x=0; x<width; x++) {
      const i = y*width+x;
      const offset = i*4;
      const dx = light[y*width+Math.min(x+1,width-1)]! - light[y*width+Math.max(x-1,0)]!;
      const dy = light[Math.min(y+1,height-1)*width+x]! - light[Math.max(y-1,0)*width+x]!;
      const edge = Math.min(1,Math.max(0,(Math.sqrt(dx*dx+dy*dy)-20)/82));
      const value = light[i]!;
      data[offset] = (5 + .135*value + .1*data[offset]! + 13*edge)*scanline;
      data[offset+1] = (12 + .3*value + .1*data[offset+1]! + 82*edge)*scanline;
      data[offset+2] = (20 + .34*value + .1*data[offset+2]! + 98*edge)*scanline;
    }
  }
}

function styledTexture(source: PIXI.ImageSource | null, original: PIXI.Texture) {
  if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement || source instanceof ImageBitmap)) return;
  const {realWidth,realHeight} = original.baseTexture;
  if (!realWidth || !realHeight) return;
  const scale = Math.min(1,maxTextureSize/Math.max(realWidth,realHeight));
  const image = document.createElement("canvas");
  image.width = Math.max(1,Math.round(realWidth*scale));
  image.height = Math.max(1,Math.round(realHeight*scale));
  const context = image.getContext("2d",{willReadFrequently:true});
  if (!context) return;
  try {
    context.drawImage(source,0,0,image.width,image.height);
    const pixels = context.getImageData(0,0,image.width,image.height);
    stylePixels(pixels);
    context.putImageData(pixels,0,0);
    const base = PIXI.BaseTexture.from(image);
    return new PIXI.Texture(base,new PIXI.Rectangle(0,0,image.width,image.height),original.orig.clone());
  } catch {
    // Keep the native texture if the source is unavailable or the browser restricts pixel access.
    return;
  }
}

export function registerMeatspaceBackgroundEffect() {
  type Group = NonNullable<Canvas["primary"]>;
  type Mesh = NonNullable<Group["background"]>;
  let applied: {group:Group; mesh:Mesh; original:PIXI.Texture; texture?:PIXI.Texture; tint:number} | undefined;

  const clear = () => {
    if (!applied) return;
    const {group,mesh,original,texture,tint} = applied;
    applied = undefined;
    if (!mesh.destroyed) {
      if (texture && mesh.texture===texture) mesh.texture = original;
      if (!texture && mesh.tint===fallbackTint) mesh.tint = tint;
      group.renderDirty = true;
    }
    texture?.destroy(true);
  };

  function refresh() {
    const group = canvas?.primary;
    const mesh = group?.background;
    const scene = canvas?.scene;
    const source = scene && foundry.utils.getProperty(scene,meatspaceBackgroundFlag);
    if (!group || !mesh || !source || source!==scene?.background.src) { clear(); return; }
    if (applied?.mesh===mesh && mesh.texture===(applied.texture ?? applied.original)) return;
    clear();
    const original = mesh.texture;
    if (!original?.valid) return;
    const texture = styledTexture(mesh.sourceElement,original);
    applied = {group,mesh,original,texture,tint:mesh.tint};
    if (texture) mesh.texture = texture;
    else mesh.tint = fallbackTint;
    group.renderDirty = true;
  }

  Hooks.on("canvasReady",refresh);
  Hooks.on("canvasTearDown",clear);
  Hooks.on("updateScene",(scene,changes)=>{
    if (canvas?.ready && canvas.scene===scene && changesSeatFields(changes,[meatspaceBackgroundFlag,"background.src"])) refresh();
  });
}
