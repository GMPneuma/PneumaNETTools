import {tokenCenter} from "./token-geometry.js";
import { MODULE_ID, iconPath } from "./constants.js";
import { apData, canSeeAP, canSeePulse, isAP, pulseProgress } from "./model.js";
import { colorFor, serverNow } from "./actions.js";
import { setting } from "./settings.js";
import { changesSeatFields,commandOnly } from "./changed-fields.js";
import { NETWORK_COLOR_PATH } from "../network.js";

interface APDisplay {
  group: PIXI.Container; pulse: PIXI.Graphics; sprite: PIXI.Sprite; label: PIXI.Text;
  token: Token; texturePath: string | null | undefined; size: number; color: number;
}
/** Client-only presentation. No shared lights, player-owned APs, or global fog changes. */
export class APPresentation {
  container: PIXI.Container | null;
  entries: Map<string, APDisplay>;
  lights: Map<string, InstanceType<typeof CONFIG.Canvas.lightSourceClass>>;
  pending: boolean;
  pulsing = new Set<APDisplay>();
  lightSignature = "";
  private labelResolution = 0;
  private points?:Map<string,Token>;
  private markers() {
    if (!this.points) return canvas!.tokens!.placeables;
    return this.points.values();
  }

  constructor() {
    this.container = null;
    this.entries = new Map();
    this.lights = new Map();
    this.pending = false;
    this.tick = this.tick.bind(this);
  }

  queueRefresh() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (!canvas!.ready) return;
      this.refresh().catch((error) => console.error(`${MODULE_ID} | AP display`, error));
      const signature = this.lightingSignature();
      if (signature !== this.lightSignature) {
        this.lightSignature = signature;
        canvas!.perception.update({ initializeLightSources: true });
      }
    });
  }

  async refresh() {
    if (!canvas!.ready || !canvas!.interface) return;
    if (!this.container || this.container.destroyed) {
      this.container = canvas!.interface.addChild(new PIXI.Container());
      this.container.name = MODULE_ID;
      this.container.eventMode = "none";
      this.container.interactiveChildren = false;
      this.container.zIndex = 1000;
    }
    this.updateLabelResolution();
    const wanted = new Set<string>();
    for (const token of this.markers()) {
      const doc = token.document;
      if (!canvas!.scene!.tokens.has(doc.id!) || !canSeeAP(doc, game.user)) continue;
      wanted.add(doc.id!);
      let entry = this.entries.get(doc.id!);
      if (!entry) {
        const group = this.container.addChild(new PIXI.Container());
        const pulse = group.addChild(new PIXI.Graphics());
        const sprite = group.addChild(new PIXI.Sprite(PIXI.Texture.EMPTY));
        const label = group.addChild(new PIXI.Text("", { fontFamily: "Signika, sans-serif", fontSize: 14, fill: "#ffffff", stroke: "#111820", strokeThickness: 4, align: "center" }));
        sprite.anchor.set(0.5);
        label.anchor.set(0.5, 0);
        label.resolution = this.labelResolution;
        entry = { group, pulse, sprite, label, token, texturePath: null, size: 0, color: 0 };
        this.entries.set(doc.id!, entry);
      }
      entry.token = token;
      const data = apData(doc);
      const generic = iconPath("generic");
      const path = (game.user!.isGM || data.showName ? doc.texture.src : generic) || generic;
      const overlay = !game.user!.isGM || data.discovery?.revealed === true;
      if (!overlay) entry.texturePath = null;
      else if (entry.texturePath !== path) {
        entry.texturePath = path;
        entry.sprite.texture = PIXI.Texture.EMPTY;
        // Resolve textures without blocking concealment/removal of other APs.
        const textureRequest = foundry.canvas.loadTexture(path, path === generic ? undefined : {fallback: generic});
        textureRequest.then((texture) => {
          if (this.entries.get(doc.id!) !== entry || entry.sprite.destroyed || entry.texturePath !== path) return;
          entry.sprite.texture = (texture as PIXI.Texture | null) ?? PIXI.Texture.EMPTY;
          this.layout(entry);
        }).catch((error) => {
          if (entry.texturePath !== path) return;
          entry.texturePath = null;
          console.warn(`${MODULE_ID} | Could not load AP artwork`, error);
        });
      }
      this.layout(entry);
    }
    for (const [id, entry] of this.entries) {
      if (wanted.has(id)) continue;
      if (game.user!.isGM && entry.token.mesh) entry.token.mesh.alpha = 1;
      entry.group.destroy({ children: true });
      this.entries.delete(id);
    }
    this.pulsing.clear();
    for (const entry of this.entries.values()) {
      entry.pulse.clear();
      const pulse = apData(entry.token.document).pulse;
      if (pulse && (pulse.started > serverNow() || canSeePulse(entry.token.document, game.user, serverNow()))) this.pulsing.add(entry);
    }
    canvas!.app!.ticker.remove(this.tick);
    if (this.pulsing.size) canvas!.app!.ticker.add(this.tick);
    this.tick();
  }

  private updateLabelResolution() {
    const zoom = canvas!.stage?.scale.x ?? 1;
    const rendererResolution = canvas!.app?.renderer?.resolution ?? 1;
    // Keep text sharp as the stage scales. Round to whole steps to limit texture redraws.
    const resolution = Math.max(2, Math.min(8, Math.ceil(zoom * rendererResolution)));
    if (resolution === this.labelResolution) return;
    this.labelResolution = resolution;
    for (const { label } of this.entries.values()) label.resolution = resolution;
  }

  lightingSignature(): string {
    if (setting("revealStyle") !== "vision") return "off";
    return JSON.stringify([canvas!.scene?.id, setting("visionRadius"), canvas!.grid?.size, canvas!.scene?.grid.distance,
      [...this.entries.values()].filter(entry => apData(entry.token.document).discovery?.revealed).map(({token}) => {
        const doc = token.document;
        return [doc.id, doc.x, doc.y, doc.width, doc.height, doc.elevation];
      })]);
  }

  layout(entry: APDisplay) {
    const { token, sprite, label } = entry;
    const doc = token.document;
    const color = Number.parseInt(colorFor(apData(doc).netarch, doc.parent).slice(1), 16);
    const width = token.w || (doc.width ?? 1) * canvas!.grid!.size;
    const height = token.h || (doc.height ?? 1) * canvas!.grid!.size;
    entry.size = Math.max(width, height);
    entry.group.position.set(token.center.x, token.center.y);
    entry.color = color;
    sprite.visible = !game.user!.isGM || apData(doc).discovery?.revealed === true;
    // Keep the native token interactive under the revealed overlay.
    sprite.width = width * Math.abs(doc.texture.scaleX ?? 1);
    sprite.height = height * Math.abs(doc.texture.scaleY ?? 1);
    sprite.rotation = (doc.rotation ?? 0) * Math.PI / 180;
    sprite.tint = color;
    if (game.user!.isGM && token.mesh) {
      token.mesh.tint = color;
      // The overlay owns the revealed artwork. Undiscovered APs still use the native mesh.
      token.mesh.alpha = sprite.visible && sprite.texture !== PIXI.Texture.EMPTY ? 0 : 1;
    }
    // The overlay owns the name, including when Foundry shows its nameplate on hover.
    if (token.nameplate) token.nameplate.visible = false;
    label.text = doc.name;
    label.style.fontSize = Math.max(10, Math.min(20, canvas!.grid!.size * 0.13));
    label.position.set(0, height / 2 + 6);
    label.visible = game.user!.isGM || Boolean(apData(doc).showName);
  }

  tick() {
    const now = serverNow();
    for (const entry of this.pulsing) {
      const doc = entry.token.document;
      if (!canvas!.scene?.tokens.has(doc.id!) || !canSeeAP(doc, game.user)) { entry.group.visible = false; this.pulsing.delete(entry); continue; }
      entry.group.visible = true;
      entry.group.position.set(entry.token.center.x, entry.token.center.y);
      entry.pulse.clear();
      if (!canSeePulse(doc, game.user, now)) {
        if (!(Number(apData(doc).pulse?.started) > now)) this.pulsing.delete(entry);
        continue;
      }
      const progress = pulseProgress(apData(doc).pulse, now);
      if (progress === null) continue;
      const radius = entry.size * (0.55 + progress * 0.9);
      entry.pulse.lineStyle(3, entry.color, 0.85 * (1 - progress)).drawCircle(0, 0, radius);
    }
    if (!this.pulsing.size) canvas!.app?.ticker.remove(this.tick);
  }

  initializeLights() {
    if (!canvas!.scene || !canvas!.effects) return;
    const wanted = new Set<string>();
    if (setting("revealStyle") === "vision") {
      const radiusUnits = Number(setting("visionRadius"));
      if (Number.isFinite(radiusUnits) && radiusUnits > 0 && canvas!.scene.grid.distance > 0) {
        const radius = radiusUnits * canvas!.grid!.size / canvas!.scene.grid.distance;
        for (const token of this.markers()) {
          const doc = token.document;
          if (!canvas!.scene.tokens.has(doc.id!) || !apData(doc).discovery?.revealed || !canSeeAP(doc, game.user)) continue;
          const id = `${MODULE_ID}.${doc.id}`;
          wanted.add(id);
          let source = this.lights.get(id);
          if (!source) {
            source = new CONFIG.Canvas.lightSourceClass({ sourceId: id });
            this.lights.set(id, source);
          }
          source.initialize({
            ...tokenCenter(doc), elevation: doc.elevation ?? 0,
            bright: radius, dim: radius, radius,
            vision: true, walls: true, angle: 360,
            attenuation: 0, alpha: 0, luminosity: 0.5, disabled: false,
          });
          source.add();
        }
      }
    }
    for (const [id, source] of this.lights) {
      if (wanted.has(id)) continue;
      source.destroy();
      this.lights.delete(id);
    }
  }

  destroy() {
    canvas!.app?.ticker.remove(this.tick);
    for (const source of this.lights.values()) source.destroy();
    this.lights.clear();
    if (game.user?.isGM) for (const {token} of this.entries.values()) if (token.mesh) token.mesh.alpha = 1;
    this.entries.clear();
    this.pulsing.clear();
    this.lightSignature = "";
    if (this.container && !this.container.destroyed) this.container.destroy({ children: true });
    this.container = null;
  }

  registerHooks() {
    Hooks.on("canvasReady", () => {
      this.points=new Map(canvas!.tokens!.placeables.filter(token=>isAP(token.document)).map(token=>[token.id!,token]));
      this.queueRefresh();
    });
    Hooks.on("canvasPan", () => this.updateLabelResolution());
    Hooks.on("canvasTearDown", () => {this.points=undefined;this.destroy();});
    Hooks.on("initializeLightSources", () => this.initializeLights());
    for (const hook of ["createToken", "updateToken", "deleteToken"] as const) {
      Hooks.on(hook, (doc:TokenDocument)=>{
        if (!doc.id || doc.parent?.id!==canvas?.scene?.id) return;
        const point=isAP(doc);
        if (!point && !this.points?.has(doc.id)) return;
        if (hook==="deleteToken" || !point) this.points?.delete(doc.id);
        else if (doc.object) this.points?.set(doc.id,doc.object);
        this.queueRefresh();
      });
    }
    Hooks.on("drawToken",token=>{
      if (token.id && !token.isPreview && this.points && isAP(token.document)) {
        this.points.set(token.id,token);
        this.queueRefresh();
      }
    });
    Hooks.on("refreshToken", (token: Token) => {
      const entry = this.entries.get(token.id!);
      if (entry) this.layout(entry);
    });
    Hooks.on("updateUser", (_user,changes) => { if (!commandOnly(changes)) this.queueRefresh(); });
    Hooks.on("updateItem", (item,changes) => {
      if (changesSeatFields(changes,[NETWORK_COLOR_PATH]) && this.points &&
          Array.from(this.points.values()).some(token=>apData(token.document).netarch===item.uuid)) this.queueRefresh();
    });
    Hooks.on("updateScene", (scene: Scene, changes: object) => {
      if (scene.id === canvas!.scene?.id && changesSeatFields(changes, ["grid", "width", "height", "padding", "tokens", `flags.${MODULE_ID}.unassignedColor`])) this.queueRefresh();
    });
  }
}
