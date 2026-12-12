import test from "node:test";
import assert from "node:assert/strict";
import { APPresentation } from "../../dist/scripts/netarch/presentation.js";
import { apData } from "../../dist/scripts/netarch/model.js";
import { environment, makeScene, makeToken } from "./helpers.mjs";

function renderingEnvironment() {
  const env = environment(); makeScene();
  const tickers = new Set();
  class Display {
    constructor(texture) { this.children = []; this.position = { set: (x, y) => { this.x = x; this.y = y; } }; this.anchor = { set: () => {} }; this.texture = texture; this.visible = true; this.lines = []; }
    addChild(child) { this.children.push(child); return child; }
    clear() { this.lines = []; return this; }
    lineStyle(...args) { this.lines.push(args); return this; }
    drawCircle(...args) { this.circle = args; return this; }
    drawRoundedRect() { return this; }
    destroy() { this.destroyed = true; for (const child of this.children) child.destroy(); }
  }
  class Text extends Display { constructor(text, style) { super(); this.text = text; this.style = style; } }
  globalThis.PIXI = { Container: Display, Graphics: Display, Sprite: Display, Text, Texture: { EMPTY: {} } };
  foundry.canvas = { loadTexture: async (path) => ({ path }) };
  canvas.interface = new Display();
  canvas.effects = { lightSources: new Map() };
  canvas.app = { ticker: { add: (fn) => tickers.add(fn), remove: (fn) => tickers.delete(fn) } };
  canvas.perception = { update: () => {} };
  globalThis.CONFIG = { Canvas: { lightSourceClass: class {
    constructor({ sourceId }) { this.sourceId = sourceId; }
    initialize(data) { this.data = data; return this; }
    add() { canvas.effects.lightSources.set(this.sourceId, this); }
    destroy() { this.destroyed = true; canvas.effects.lightSources.delete(this.sourceId); }
  } } };
  return { ...env, tickers };
}

test("access point labels gain resolution with zoom without redrawing on pan", async () => {
  const { gm } = renderingEnvironment();
  game.user = gm;
  canvas.stage = { scale: { x: 1.25 } };
  canvas.app.renderer = { resolution: 2 };
  const ap = makeToken(canvas.scene);
  const presentation = new APPresentation();
  presentation.registerHooks();
  await presentation.refresh();
  const { label } = presentation.entries.get(ap.id);
  assert.equal(label.resolution, 3);

  canvas.stage.scale.x = 2.5;
  await Hooks.call("canvasPan", canvas, { x: 0, y: 0, scale: 2.5 });
  assert.equal(label.resolution, 5);

  let resolutionWrites = 0;
  Object.defineProperty(label, "resolution", { get: () => 5, set: () => resolutionWrites++ });
  await Hooks.call("canvasPan", canvas, { x: 100, y: 0, scale: 2.5 });
  assert.equal(resolutionWrites, 0);
});

test("access points show one name even when Foundry refreshes its hover nameplate", async () => {
  renderingEnvironment();
  const ap = makeToken(canvas.scene);
  const ordinary = makeToken(canvas.scene, "ordinary", { ap: false });
  const token = canvas.tokens.get(ap.id);
  const ordinaryToken = canvas.tokens.get(ordinary.id);
  token.nameplate = { visible: true };
  ordinaryToken.nameplate = { visible: true };
  const presentation = new APPresentation();
  presentation.registerHooks();
  await presentation.refresh();

  const { label } = presentation.entries.get(ap.id);
  assert.equal(label.visible, true);
  assert.equal(label.text, ap.name);
  assert.equal(token.nameplate.visible, false);

  token.nameplate.visible = true;
  await Hooks.call("refreshToken", token);
  await Hooks.call("refreshToken", ordinaryToken);
  assert.equal(token.nameplate.visible, false);
  assert.equal(ordinaryToken.nameplate.visible, true);
});

test("private circles create only local permitted light sources with the correct radius", () => {
  const { values, player, other } = renderingEnvironment(); values.set("revealStyle", "vision");
  const ap = makeToken(canvas.scene);
  apData(ap).discovery = { revealed: true, public: false, users: [player.id] };
  const display = new APPresentation();
  game.user = other; display.initializeLights(); assert.equal(canvas.effects.lightSources.size, 0);
  game.user = player; display.initializeLights(); assert.equal(canvas.effects.lightSources.size, 1);
  const source = [...display.lights.values()][0];
  assert.equal(source.data.radius, 25); // 0.5 m, 2 m grid, 100 px square.
  assert.equal(source.data.vision, true);
  assert.equal(source.data.walls, true);
  assert.equal(canvas.scene.updates.length, 0);
  game.user = other; display.initializeLights(); assert.equal(canvas.effects.lightSources.size, 0);
  assert.equal(source.destroyed, true);
});
test("switching to above-fog mode destroys circle sources", () => {
  const { values } = renderingEnvironment(); values.set("revealStyle", "vision");
  const ap = makeToken(canvas.scene); apData(ap).discovery = { revealed: true, public: true };
  const display = new APPresentation(); display.initializeLights();
  assert.equal(display.lights.size, 1);
  values.set("revealStyle", "fog"); display.initializeLights(); assert.equal(display.lights.size, 0);
});
test("unknown or invalid vision radius never produces an unbounded light", () => {
  const { values } = renderingEnvironment(); values.set("revealStyle", "vision");
  const ap = makeToken(canvas.scene); apData(ap).discovery = { revealed: true, public: true };
  const display = new APPresentation();
  for (const radius of [-1, 0, Infinity, NaN]) { values.set("visionRadius", radius); display.initializeLights(); assert.equal(display.lights.size, 0); }
});
test("private artwork never gets created for an unrelated player", async () => {
  const { player, other } = renderingEnvironment(); const ap = makeToken(canvas.scene);
  apData(ap).discovery = { revealed: true, public: false, users: [player.id] };
  const display = new APPresentation();
  game.user = other; await display.refresh(); assert.equal(display.entries.size, 0);
  game.user = player; await display.refresh(); await Promise.resolve(); assert.equal(display.entries.size, 1);
  const entry = display.entries.get(ap.id);
  assert.equal(entry.sprite.visible, true);
  assert.equal(entry.sprite.width, 50);
  assert.ok(entry.sprite.texture.path.endsWith("/generic.svg"));
});
test("hiding an AP removes both its art and vision source", async () => {
  const { player, values } = renderingEnvironment(); values.set("revealStyle", "vision");
  const ap = makeToken(canvas.scene); apData(ap).discovery = { revealed: true, public: true };
  game.user = player;
  const display = new APPresentation(); await display.refresh(); display.initializeLights();
  const entry = display.entries.get(ap.id); apData(ap).discovery.revealed = false;
  display.registerHooks();
  await Hooks.call("updateToken", ap); display.initializeLights();
  assert.equal(entry.group.destroyed, true);
  assert.equal(display.entries.size, 0); assert.equal(display.lights.size, 0);
});
test("late texture loads cannot revive a deleted or concealed AP", async () => {
  const { player } = renderingEnvironment(); const ap = makeToken(canvas.scene);
  apData(ap).discovery = { revealed: true, public: true }; game.user = player;
  let finish; foundry.canvas.loadTexture = () => new Promise((resolve) => { finish = resolve; });
  const display = new APPresentation(); await display.refresh();
  apData(ap).discovery.revealed = false; await display.refresh();
  finish({ path: "old" }); await Promise.resolve();
  assert.equal(display.entries.size, 0);
});
test("scene teardown removes ticker callbacks and all local sources", async () => {
  const { values, tickers } = renderingEnvironment(); values.set("revealStyle", "vision");
  const ap = makeToken(canvas.scene); apData(ap).discovery = { revealed: true, public: true };
  const display = new APPresentation(); await display.refresh(); display.initializeLights();
  assert.equal(tickers.size, 0, "Idle APs require no ticker");
  apData(ap).pulse = {started: game.time.serverTime, duration: 1000, count: 2, audience: {public:true}};
  await display.refresh(); assert.equal(tickers.size, 1); display.destroy();
  assert.equal(tickers.size, 0); assert.equal(display.entries.size, 0); assert.equal(display.lights.size, 0);
});

test("GM AP artwork uses full color opacity without unhiding the token", async () => {
  const {values}=renderingEnvironment();
  const ap=makeToken(canvas.scene); apData(ap).netarch="Item.red";
  values.set("netarchColors",{entries:[{uuid:"Item.red",color:"#ff0000"}]});
  const token=canvas.tokens.get(ap.id); token.mesh={alpha:0.5,tint:0xffffff};
  const display=new APPresentation(); await display.refresh();
  assert.equal(token.mesh.alpha,1); assert.equal(token.mesh.tint,0xff0000);
  assert.equal(ap.hidden,true); assert.equal(apData(ap).discovery.revealed,false);
  assert.equal(canvas.scene.updates.length,0);
  display.destroy();
});

test("a revealed AP behind a wall uses the same above-fog group for GM artwork and pulses", async () => {
  const {gm, values}=renderingEnvironment(); values.set("revealStyle","fog");
  game.user=gm;
  const ap=makeToken(canvas.scene);
  ap.texture.src="custom/camera.webp";
  apData(ap).discovery={revealed:true,public:true};
  apData(ap).pulse={started:game.time.serverTime,duration:1000,count:2,audience:{public:true}};
  const token=canvas.tokens.get(ap.id);
  token.isVisible=false;
  token.mesh={alpha:0.5,tint:0xffffff};
  const display=new APPresentation();
  await display.refresh();
  const {group,sprite,pulse}=display.entries.get(ap.id);
  assert.ok(canvas.interface.children.includes(display.container));
  assert.ok(group.children.includes(sprite) && group.children.includes(pulse));
  assert.equal(sprite.visible,true);
  assert.equal(sprite.texture.path,"custom/camera.webp");
  assert.equal(pulse.lines.length,1);
  assert.equal(token.mesh.alpha,0);
  assert.equal(ap.hidden,true);
  assert.equal(canvas.scene.updates.length,0);

  apData(ap).discovery.revealed=false;
  await display.refresh();
  assert.equal(sprite.visible,false);
  assert.equal(token.mesh.alpha,1);
});

test("hidden AP names use generic artwork and revealing names restores actual token art", async () => {
  const { player } = renderingEnvironment();
  const ap = makeToken(canvas.scene);
  ap.texture.src = "custom/turret.webp";
  apData(ap).discovery = { revealed: true, public: true };
  game.user = player;
  const display = new APPresentation();
  await display.refresh();
  const entry = display.entries.get(ap.id);
  assert.ok(entry.sprite.texture.path.endsWith("/generic.svg"));
  assert.equal(entry.label.visible, false);
  apData(ap).showName = true;
  await display.refresh();
  assert.equal(entry.sprite.texture.path, "custom/turret.webp");
  assert.equal(entry.label.visible, true);
  apData(ap).showName = false;
  await display.refresh();
  assert.ok(entry.sprite.texture.path.endsWith("/generic.svg"));
  assert.equal(ap.texture.src, "custom/turret.webp");
});


test("only pulsing APs animate; completion detaches ticker and cosmetic changes preserve lights", async () => {
  const {values,tickers}=renderingEnvironment(); values.set("revealStyle","vision");
  const a=makeToken(canvas.scene); apData(a).discovery={revealed:true,public:true};
  const display=new APPresentation(); let lighting=0; canvas.perception.update=()=>lighting++;
  display.queueRefresh(); await Promise.resolve(); assert.equal(lighting,1); assert.equal(tickers.size,0);
  a.name="Renamed"; display.queueRefresh(); await Promise.resolve(); assert.equal(lighting,1);
  apData(a).pulse={started:10000,duration:1000,count:1,audience:{public:true}};
  display.queueRefresh(); await Promise.resolve(); assert.equal(lighting,1); assert.equal(tickers.size,1);
  game.time.serverTime=11000; display.tick(); assert.equal(tickers.size,0); assert.equal(display.entries.get(a.id).pulse.lines.length,0);
  a.x+=100; display.queueRefresh(); await Promise.resolve(); assert.equal(lighting,2);
  values.set("visionRadius",1); display.queueRefresh(); await Promise.resolve(); assert.equal(lighting,3);
  display.destroy();
});

test("hazard scene flags skip AP work while color, deletion and grid changes refresh",async()=>{
  renderingEnvironment();makeToken(canvas.scene);
  const display=new APPresentation();let refreshes=0;
  display.refresh=async()=>{refreshes++;};display.registerHooks();
  for(let i=0;i<100;i++)await Hooks.call('updateScene',canvas.scene,{flags:{'pneuma-nettools':{hazards:{trap:{moveProgress:{pc:i},detected:['pc']}}}}});
  assert.equal(refreshes,0);
  for(const changes of [
    {'flags.pneuma-nettools.unassignedColor':'#ff0000'},
    {flags:{'pneuma-nettools':{'-=unassignedColor':null}}},
    {grid:{size:150}}, {'grid.distance':5},
  ])await Hooks.call('updateScene',canvas.scene,changes);
  assert.equal(refreshes,4);
  await Hooks.call('updateScene',{id:'another-scene'},{grid:{size:200}});assert.equal(refreshes,4);
  display.destroy();
});
