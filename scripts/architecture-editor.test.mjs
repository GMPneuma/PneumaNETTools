import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

test("Pathfinder gives only the GM two choices on an unresolved roll",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    const result=await page.evaluate(async()=>{
      const hooks=new Map(),sent=[];
      window.Hooks={on:(name,fn)=>hooks.set(name,fn)};
      game.user={isActiveGM:true,isGM:true};
      game.users={activeGM:game.user};
      game.scenes=new Map();
      (await import("/scripts/run-channel.js")).registerCommands(async command=>sent.push(command.levels??"raw"));
      (await import("/scripts/pathfinder.js")).registerPathfinder();
      const card={sceneId:"net",runId:"run",key:"key"};
      const message={id:"roll",author:{isGM:true},flags:{"pneuma-nettools":{pathfinder:card}}};
      const html=document.createElement("div");
      html.innerHTML='<div class="pnt-net-exchange"></div>';
      const render=()=>hooks.get("renderChatMessageHTML")(message,html);
      render();render();
      const buttons=[...html.querySelectorAll("button")];
      foundry.applications.api.DialogV2={wait:async()=>"3"};
      for (const button of buttons) await button.onclick();
      game.user.isGM=false;
      render();
      const player=html.textContent;
      card.resolved=3;
      render();
      return [buttons.map(b=>b.textContent),sent,player,html.textContent];
    });
    assert.deepEqual(result,[["RAW Reveal","Reveal X levels"],["raw",3],"","Floors scouted: 3"]);
  } finally {await browser.close();}
});

async function mountEditor(page, {open = true} = {}) {
  const dist = new URL("../dist/", import.meta.url);
  await page.route("http://nettools.test/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-4k.webp") {
      return route.fulfill({body:await readFile(new URL("assets/S0L-TheNet-Archive-192px-4k.webp",dist)),contentType:"image/webp"});
    }
    if (pathname === "/modules/pneuma-nettools/assets/archive-background-preview.webp") {
      return route.fulfill({body:await readFile(new URL("assets/archive-background-preview.webp",dist)),contentType:"image/webp"});
    }
    if (pathname === "/worlds/test/node.WEBM") {
      return route.fulfill({body:await readFile(new URL("assets/net-actors/art/BlackICE/asp.webm",dist)),contentType:"video/webm"});
    }
    if (pathname.startsWith("/scripts/") || pathname.startsWith("/styles/")) {
      return route.fulfill({
        body: await readFile(new URL(pathname.slice(1), dist)),
        contentType: pathname.endsWith(".css") ? "text/css" : "application/javascript",
      });
    }
    if (pathname.startsWith("/systems/") && process.env.PNEUMA_FOUNDRY_DATA) {
      return route.fulfill({body: await readFile(path.join(process.env.PNEUMA_FOUNDRY_DATA, pathname)), contentType: "image/webp"});
    }
    if (pathname !== "/") return route.fulfill({status: 204});
    return route.fulfill({contentType: "text/html", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/styles/architecture-editor.css"><style>
      * {box-sizing:border-box} body {margin:0;padding:12px;background:#17191b;color:#efedeb;font:15px/1.35 Arial,sans-serif;color-scheme:dark}
      .application {display:flex;flex-direction:column;background:#2c2c30;border:1px solid #666;border-radius:8px}
      header {padding:6px 13px;background:#1f2022;border-radius:8px 8px 0 0}.window-content{flex:1}
      button,input,select,textarea {font:inherit;color:inherit;border:1px solid #67666a;border-radius:4px;background:#343339}
      .fa-plus::before{content:"+"}.fa-trash::before{content:"×"}.fa-code-branch::before{content:"⑂"}
      .fa-arrow-right-arrow-left::before{content:"⇄"}
      button {cursor:pointer} input,textarea,select {padding:4px}h2 {color:#eee}
    </style></head><body></body></html>`});
  });
  await page.goto("http://nettools.test/");
  await page.evaluate(async open => {
    const settings = new Map();
    window.menus = {};
    window.game = {user: {isGM: true}, packs: new Map(), actors:[{name:"Asp",uuid:"Actor.asp",type:"blackIce",img:"asp.webp",
      system:{stats:{per:2,spd:6,atk:4,def:3,rez:{value:15,max:15}}}},{name:"Solo",type:"character",uuid:"Actor.solo"}], settings: {
      register: (_module,key,options)=>settings.set(key,structuredClone(options.default)),
      registerMenu: (_module,key,options)=>{menus[key]=options;},
      get: (_module, key) => settings.get(key),
      set: async (_module, key, value) => settings.set(key, structuredClone(value)),
    }};
    const getProperty = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
    const setProperty = (object, path, value) => {
      const parts = path.split(".");
      const last = parts.pop();
      for (const key of parts) object = object[key] ??= {};
      object[last] = structuredClone(value);
    };
    class ApplicationV2 {
      constructor({window = this.constructor.DEFAULT_OPTIONS.window} = {}) {
        this.element = document.createElement("article");
        this.element.classList.add("application", ...this.constructor.DEFAULT_OPTIONS.classes);
        const {width, height} = this.constructor.DEFAULT_OPTIONS.position;
        this.element.style.cssText = "width:" + width + "px;height:" + height + "px";
        const header = document.createElement("header");
        header.textContent = window.title;
        this.content = document.createElement("section");
        this.content.className = "window-content";
        this.element.append(header, this.content);
      }
      async render() {
        if (!this.rendered) document.body.append(this.element);
        this._replaceHTML(await this._renderHTML(), this.content);
        this.rendered = true;
        return this;
      }
      async close() { this.element.remove(); this.rendered = false; return this; }
      bringToFront() {}
    }
    const DialogV2 = {
      wait(options) {
        const element = document.createElement("dialog");
        element.classList.add(...(options.classes ?? []));
        element.style.width = (options.position?.width ?? 400) + "px";
        element.style.height = options.position ? options.position.height + "px" : "auto";
        element.style.position = "fixed";
        element.style.inset = "0";
        element.style.zIndex = "1";
        element.style.gridTemplateRows = "minmax(0, 1fr) auto";
        element.style.display = "grid";
        const content = document.createElement("div");
        content.className = "dialog-content";
        content.innerHTML = options.content;
        const footer = document.createElement("footer");
        footer.className = "form-footer";
        element.append(content, footer);
        document.body.append(element);
        if (options.modal) element.showModal();
        else element.show();
        return new Promise(resolve => {
          for (const config of options.buttons) {
            const button = document.createElement("button");
            button.dataset.action = config.action;
            button.textContent = config.label;
            button.onclick = async () => {
              const result = await config.callback?.();
              element.close();
              element.remove();
              resolve(result ?? config.action);
            };
            footer.append(button);
          }
          options.render?.(null, {element});
        });
      },
    };
    class FilePicker {
      constructor() { throw Error("Bypassed configured file picker"); }
      static implementation = class {
        constructor(options) { this.options = options; }
        async render() { window.artPicker = this.options; return this; }
      };
    }
    let nextId = 0;
    window.foundry = {applications:{api:{ApplicationV2, DialogV2}, apps:{FilePicker}}, utils:{
      randomID: () => String(++nextId).padStart(16, "0"), getProperty, setProperty,
    }};
    window.item = {
      uuid: "Item.office", type: "netarch", name: "Office Subnet", isOwner: true, flags: {}, system: {floors: []},
      update: async function(changes) { for (const [path, value] of Object.entries(changes)) setProperty(this, path, value); },
    };
    const {openArchitectureEditor} = await import("/scripts/architecture-editor.js");
    window.openEditor = async () => { window.editor = await openArchitectureEditor(window.item); };
    if (open) await window.openEditor();
  },open);
}

const switchTab=(page,name)=>page.getByRole("tab",{name,exact:true}).click();

test("NET playlist follows Foundry ordering, repeat and mode changes without world playback",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    const result=await page.evaluate(async()=>{
      const {registerNetworkMusic}=await import("/scripts/network-music.js");
      const hooks={},plays=[],sounds=[],seeds=[];
      window.Hooks={once:(_,fn)=>fn(),on:(key,fn)=>{
        const previous=hooks[key];
        hooks[key]=(...args)=>{previous?.(...args);fn(...args);};
      }};
      window.CONST={PLAYLIST_MODES:{DISABLED:-1,SEQUENTIAL:0,SHUFFLE:1,SIMULTANEOUS:2}};
      game.user={id:"runner"};
      const net={flags:{"pneuma-nettools":{links:{architectureUuid:item.uuid},run:{members:[{userId:"runner"}],watchers:[]}}}};
      game.scenes={viewed:net,contents:[net]};
      item.flags["pneuma-nettools"]={architecture:{network:{playlistId:"music"}}};
      window.fromUuidSync=()=>item;
      const a={path:"a",repeat:false,volume:0.4,fadeDuration:400};
      const b={path:"b",repeat:true,volume:0.7,fadeDuration:200};
      const list={id:"music",mode:0,sounds:new Map([["a",a],["b",b]]),playbackOrder:["b","a"],
        clone({seed},{save}){
          seeds.push([Number.isInteger(seed),save]);
          return {playbackOrder:seeds.length===1 ? ["a","b"] : ["b","a"]};
        }};
      a.parent=b.parent=list;
      game.playlists=new Map([["music",list]]);
      game.playlists[Symbol.iterator]=game.playlists.values;
      game.audio={create:({src})=>{
        const sound=Object.assign(new EventTarget(),{async load(){},async stop(){this.playing=false;},
          async play({loop,fade}){this.playing=true;this.loop=loop;plays.push([src,loop,fade]);}});
        sounds.push(sound);
        return sound;
      }};
      const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
      const end=async sound=>{sound.playing=false;sound.dispatchEvent(new Event("end"));await flush();};
      const mode=async mode=>{list.mode=mode;hooks.updatePlaylist(list,{mode});await flush();};
      registerNetworkMusic();
      await flush();
      b.repeat=false;
      hooks.updatePlaylistSound(b,{repeat:false});
      const repeat=sounds[0].loop;
      await end(sounds[0]);
      await mode(1);
      await end(sounds.at(-1));
      await end(sounds.at(-1));
      b.repeat=true;
      await mode(2);
      await end(sounds.at(-2));
      await mode(-1);
      list.sounds.delete("b");
      list.playbackOrder=["a"];
      await mode(0);
      await end(sounds.at(-1));
      hooks.updateScene(net);
      await flush();
      return {plays,repeat,seeds};
    });
    assert.deepEqual(result,{repeat:false,seeds:[[true,false],[true,false]],plays:[
      ["b",true,3000],["a",false,400],
      ["a",false,3000],["b",false,200],["b",false,200],
      ["a",false,3000],["b",true,3000],["a",false,3000]
    ]});
  } finally {await browser.close();}
});

test("GM hears the viewed NetSpace playlist only during an active run",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    const results=await page.evaluate(async()=>{
      const {selectedPlaylist}=await import("/scripts/network-music.js");
      const meat={uuid:"Scene.meat"};
      const run={members:[{userId:"owner",resident:true}],watchers:[]};
      const net={uuid:"Scene.net",flags:{"pneuma-nettools":{run,links:{architectureUuid:item.uuid,meatspaceSceneUuid:meat.uuid}}}};
      item.flags["pneuma-nettools"]={architecture:{network:{playlistId:"music",keepPlaying:true}}};
      window.fromUuidSync=()=>item;
      game.scenes={viewed:net,contents:[meat,net]};
      game.user={id:"gm",isGM:true};
      const idle=selectedPlaylist();
      run.members.push({userId:"runner"});
      const active=selectedPlaylist();
      game.scenes.viewed=meat;
      const away=selectedPlaylist();
      game.scenes.viewed=net;
      game.user={id:"other",isGM:false};
      const unrelated=selectedPlaylist();
      return [idle,active,away,unrelated];
    });
    assert.deepEqual(results,[undefined,"music",undefined,undefined]);
  } finally {await browser.close();}
});

test("Jack In starts local music from silence and recovers from a failed start",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    const results=await page.evaluate(async()=>{
      const {registerNetworkMusic,toggleMusic}=await import("/scripts/network-music.js");
      let setting,muted=false;
      game.settings.register=(_,key,config)=>{if(key==="muteNetworkMusic")setting=config;};
      game.settings.get=()=>muted;
      game.settings.set=async(_,key,value)=>{muted=value;setting.onChange(value);};
      const hooks={},events=[];
      window.Hooks={once:(_,fn)=>fn(),on:(key,fn)=>{
        const previous=hooks[key];
        hooks[key]=(...args)=>{previous?.(...args);fn(...args);};
      }};
      window.ui={notifications:{warn:message=>events.push("warning")}};
      window.CONST={PLAYLIST_MODES:{SIMULTANEOUS:2}};
      game.user={id:"runner",isGM:false};
      const meat={uuid:"Scene.meat"};
      const flags={links:{architectureUuid:item.uuid,meatspaceSceneUuid:meat.uuid}};
      const net={uuid:"Scene.net",flags:{"pneuma-nettools":flags}};
      item.flags["pneuma-nettools"]={architecture:{network:{playlistId:"music",keepPlaying:true}}};
      window.fromUuidSync=()=>item;
      game.scenes={viewed:meat,contents:[meat,net]};
      const track={path:"night.ogg",volume:0.45};
      game.playlists=new Map([["music",{id:"music",name:"Night",mode:1,playbackOrder:[],sounds:new Map([["a",track]])}]]);
      game.playlists[Symbol.iterator]=game.playlists.values;
      let unlock;
      let first=true;
      game.audio={locked:true,unlock:new Promise(resolve=>unlock=resolve),create:({src})=>({
        addEventListener(){},async load(){events.push("load");},
        async play(){if(first){first=false;throw Error("Not ready");}this.playing=true;events.push(src);},
        async fade(volume){events.push(volume);},
        async stop(){events.push("stop");}
      })};
      const flush=()=>new Promise(resolve=>setTimeout(resolve,10));
      registerNetworkMusic();
      flags.run={members:[{userId:"runner"}],watchers:[]};
      hooks.updateScene(net);
      await flush();
      const locked=events.length;
      game.audio.locked=false;
      unlock();
      await flush();
      window.canvas={ready:true,scene:net};
      hooks.canvasReady();
      await flush();
      await toggleMusic();
      await toggleMusic();
      await toggleMusic();
      hooks.updateScene(net);
      await flush();
      delete flags.run;
      hooks.updateScene(net);
      await flush();
      flags.run={members:[{userId:"runner"}],watchers:[]};
      hooks.updateScene(net);
      await flush();
      return {locked,scope:setting.scope,events:events.filter(event=>event!=="warning")};
    });
    assert.deepEqual(results,{locked:0,scope:"user",events:["load","load","night.ogg",0,0.45,0,"stop"]});
  } finally {await browser.close();}
});

test("network identity preserves ASCII art and local music follows the runner and spectators",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    await mountEditor(page,{open:false});
    await page.evaluate(async()=>{
      game.playlists=new Map([["music",{name:"Night",id:"music"}]]);
      game.playlists[Symbol.iterator]=game.playlists.values;
      item.img="world/icon.webp";
      await openEditor();
    });
    await switchTab(page,"Configuration");
    await page.getByLabel("Public Name").fill("Data Inc");
    const editor=page.locator(".pnt-composer textarea");
    const ruler=page.locator(".pnt-column-ruler");
    assert.equal((await ruler.textContent()).length,80);
    await editor.fill("A".repeat(80));
    await editor.press("End");
    await page.keyboard.insertText("B".repeat(81)+"\n  next");
    assert.equal(await editor.inputValue(),"A".repeat(80)+"\n"+"B".repeat(80)+"\nB\n  next");
    await editor.fill("\t"+"X".repeat(76));
    await editor.press("End");
    await editor.press("a");
    await editor.press("b");
    assert.equal(await editor.inputValue(),"\t"+"X".repeat(76)+"\nab");
    await page.getByRole("button",{name:"Expand editor"}).click();
    const art=Array(24).fill("X".repeat(80)).join("\n");
    await editor.fill(art);
    assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const preview=page.getByRole("button",{name:"Preview",exact:true});
    await preview.click();
    const terminal=page.locator(".pnt-terminal[open] pre");
    assert.equal(await page.locator(".pnt-terminal[open] img").getAttribute("src"),"world/icon.webp");
    assert.equal(await terminal.textContent(),art);
    const size=await terminal.evaluate(el=>[el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight]);
    assert.ok(size[1]<=size[0]+1 && size[3]<=size[2]+1,JSON.stringify(size));
    await page.keyboard.press("Escape");
    await page.getByLabel("Typewriter").check();
    const atBottom=()=>terminal.evaluate(el=>el.scrollTop>0 && Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<=1);
    await editor.fill("X\n".repeat(26)+"End");
    await preview.click();
    await page.locator(".pnt-terminal[open] pre:not([data-typing])").waitFor();
    assert.ok(await atBottom());
    await page.keyboard.press("Escape");
    await editor.fill(art+"LONGER LINE");
    assert.equal(await editor.inputValue(),art+"\nLONGER LINE");
    await preview.click();
    assert.ok(await terminal.evaluate(el=>el.hasAttribute("data-typing")));
    await terminal.click();
    assert.equal(await terminal.textContent(),art+"\nLONGER LINE");
    assert.ok(await atBottom());
    await page.getByRole("button",{name:"Close welcome"}).click();
    assert.ok(await page.locator(".pnt-expanded-welcome").isVisible());
    await page.getByRole("button",{name:"Done",exact:true}).click();
    await page.locator(".pnt-expanded-welcome").waitFor({state:"hidden"});
    assert.equal(await editor.inputValue(),art+"\nLONGER LINE");
    await page.getByLabel("Welcome Message",{exact:true}).fill("   /\\\n  <  >  ");
    assert.equal(await page.getByLabel("Choose network logo").count(),0);
    await page.getByLabel("Playlist",{exact:true}).selectOption("music");
    assert.ok(await page.getByLabel(/Keep playing/).isChecked());
    const config=page.locator(".pnt-editor-config");
    for (const width of [920,700,380]) {
      const layout=await config.evaluate((el,width)=>{
        el.closest(".application").style.width=width+"px";
        const panels=Array.from(el.children,p=>p.getBoundingClientRect());
        return {columns:new Set(panels.map(p=>p.x)).size,overflow:el.scrollWidth>el.clientWidth,
          scroll:el.scrollHeight>el.clientHeight,aligned:panels[2].y===panels[3].y};
      },width);
      assert.equal(layout.columns,width>680?2:1);
      assert.equal(layout.overflow,false);
      if (width>680) assert.ok(layout.aligned && !layout.scroll);
      if (width===920 && process.env.PNEUMA_CONFIG_SCREENSHOT)
        await config.screenshot({path:process.env.PNEUMA_CONFIG_SCREENSHOT});
    }
    await config.evaluate(el=>{el.closest(".application").style.width="920px";});
    await page.getByRole("button",{name:"Save",exact:true}).click();
    await page.getByText("Saved",{exact:true}).waitFor();
    const result=await page.evaluate(async()=>{
      const {networkName,networkFor}=await import("/scripts/network.js");
      const {registerNetworkMusic}=await import("/scripts/network-music.js");
      window.fromUuidSync=()=>item;
      const meat={uuid:"Scene.meat"};
      const run={members:[{userId:"runner"}],watchers:["watcher"]};
      const net={name:"Secret",flags:{"pneuma-nettools":{links:{architectureUuid:item.uuid,meatspaceSceneUuid:meat.uuid},run}}};
      const message=networkFor(net).welcome;
      const hooks={},events=[];
      window.Hooks={once:(_,fn)=>fn(),on:(key,fn)=>{
        const previous=hooks[key];
        hooks[key]=(...args)=>{previous?.(...args);fn(...args);};
      }};
      window.CONST={PLAYLIST_MODES:{SIMULTANEOUS:2}};
      game.scenes={viewed:net,contents:[meat,net]};
      game.user.id="runner";
      Object.assign(game.playlists.get("music"),{mode:0,playbackOrder:["song"],sounds:new Map([["song",{path:"song.ogg",volume:0.4}]])});
      const context=new OfflineAudioContext(1,7*48000,48000);
      const existing=context.createGain();
      const shared=Object.assign(new EventTarget(),{playing:true,context,effects:[existing],
        applyEffects(nodes){this.effects=nodes;}});
      game.playlists.set("world",{sounds:new Map([["world",{sound:shared}]])});
      game.audio={unlock:Promise.resolve(),create:({src})=>({addEventListener(){},async load(){},
        async play({fade}){this.playing=true;events.push([src,fade]);},async stop({fade}){events.push(["stop",fade]);}})};
      registerNetworkMusic();
      const view=async scene=>{game.scenes.viewed=scene;hooks.canvasReady();await Promise.resolve();};
      await view(net);
      await view(meat);
      events.push("meat");
      const source=context.createConstantSource();
      source.connect(shared.effects[1]).connect(context.destination);
      source.start();
      const midpoint=context.suspend(3.25);
      const audio=context.startRendering();
      await midpoint;
      const next=Object.assign(new EventTarget(),{context,effects:[],applyEffects:shared.applyEffects});
      hooks.updatePlaylistSound({sound:next});
      next.dispatchEvent(new Event("play"));
      const newTrackVolume=next.effects[0].gain.value;
      run.members=[];
      hooks.updateScene();
      await context.resume();
      const samples=(await audio).getChannelData(0);
      const volumes=[0,1.5,3.1,4.75,6.5].map(t=>Math.round(samples[t*48000]*100));
      game.user.id="watcher";
      await view(net);
      await view(meat);
      game.user.id="runner";
      run.members=[{userId:"runner"}];
      item.flags["pneuma-nettools"].architecture.network.keepPlaying=false;
      await view(net);
      await view(meat);
      const intact=shared.playing && shared.effects[0]===existing && shared.effects.length===2;
      await new Promise(resolve=>setTimeout(resolve,3100));
      return {name:networkName(net),message,events,volumes,newTrackVolume,intact,
        restored:shared.playing && shared.effects.length===1 && shared.effects[0]===existing && !next.effects.length};
    });
    assert.equal(result.name,"Data Inc");
    assert.equal(await page.getByLabel("Typewriter").isChecked(),true);
    assert.equal(result.message,"   /\\\n  <  >  ");
    assert.deepEqual(result.events,[["song.ogg",3000],"meat",["stop",3000],["song.ogg",3000],["stop",3000],["song.ogg",3000],["stop",3000]]);
    assert.deepEqual(result.volumes,[100,50,0,50,100]);
    assert.equal(result.newTrackVolume,0);
    assert.equal(result.intact,true);
    assert.equal(result.restored,true);
  } finally {await browser.close();}
});

test("Demon roster saves actors and starting floors independently of object slots",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    await mountEditor(page,{open:false});
    await page.evaluate(async()=>{
      game.actors.push({uuid:"Actor.imp",type:"demon",name:"Imp",folder:{name:"Demons",folder:{name:"Office"}}},
        {uuid:"Actor.imp2",type:"demon",name:"Imp",folder:{name:"Demons",folder:{name:"Archive"}}},
        {uuid:"Actor.balron",type:"demon",name:"Balron"},
        ...["a","b"].map(id=>({uuid:"Actor."+id,type:"demon",name:"Efreet",folder:{name:"NPCs"}})),
        ...["North","South"].map(name=>({name:"Patrol",folder:{name},type:"mook",id:name,uuid:"Actor."+name})),
        {id:"guard",uuid:"Actor.guard",type:"character",name:"Guard"},{id:"backup",uuid:"Actor.backup",type:"mook",name:"Backup"});
      await openEditor();
    });
    const button=name=>page.getByRole("button",{name,exact:true});
    const roster=page.getByRole("region",{name:"Architecture Demons"});
    const owners=page.getByRole("region",{name:"NetArch Owners"});
    assert.equal(await owners.count(),0);
    await switchTab(page,"Defenders / Watchers");
    const search=owners.getByRole("combobox",{name:"Search owner actors"});
    await search.fill("patr");
    assert.equal(await owners.getByRole("option").count(),2);
    const theme=await page.addStyleTag({content:`
      .application { --color-bg-option: #f4f4f4; color:#262626; }
      .application.dark { --color-bg-option: #242424; color:#efefef; }
      .application :is(input,select,button) {height:34px; background:var(--color-bg-option);}
    `});
    for (const dark of [false,true]) {
      const styles=await owners.evaluate((el,dark)=>{
        el.closest(".application").classList.toggle("dark",dark);
        const field=getComputedStyle(el.querySelector("input"));
        const menu=getComputedStyle(el.querySelector("[role=listbox]"));
        const add=getComputedStyle(el.querySelector("button"));
        return [field.backgroundColor,menu.backgroundColor,field.color,menu.color,field.height,add.height];
      },dark);
      assert.equal(styles[0],styles[1]);
      assert.equal(styles[2],styles[3]);
      assert.deepEqual(styles.slice(4),["34px","34px"]);
    }
    await theme.evaluate(el=>el.remove());
    await owners.getByRole("option",{name:/Patrol.*North/}).click();
    assert.ok(await button("Add Owner").isEnabled());
    await search.fill("unknown");
    assert.ok(await button("Add Owner").isDisabled());
    assert.ok(await owners.getByText("No matching actors").isVisible());
    await search.fill("UaR");
    await search.press("Enter");
    await button("Add Owner").click();
    await button("Remove owner Guard").waitFor();
    await owners.evaluate(element=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.setData("text/plain",JSON.stringify({type:"Actor",uuid:"Actor.backup"}));
      element.dispatchEvent(new DragEvent("drop",{dataTransfer,bubbles:true,cancelable:true}));
    });
    await button("Remove owner Backup").waitFor();
    const pick=roster.getByLabel("Demon actor",{exact:true});
    assert.deepEqual(await pick.locator("option").allTextContents(),["Balron — Unfiled",
      "Efreet — NPCs (Actor.a)","Efreet — NPCs (Actor.b)","Imp — Archive / Demons","Imp — Office / Demons"]);
    await pick.selectOption("Actor.imp");
    await button("Add Demon").click();
    assert.ok(await button("Add Demon").isDisabled());
    assert.equal(await page.locator(".pnt-add-slot").count(),3);
    assert.equal(await page.locator('.pnt-add-slot optgroup[label="Demon"]').count(),0);
    await switchTab(page,"Architecture");
    for(let i=1;i<6;i++)await button("Add floor").click();
    await switchTab(page,"Defenders / Watchers");
    assert.ok(await button("Add Demon").isDisabled());
    await switchTab(page,"Architecture");
    await button("Add branch").click();
    await button("Floor 1A").click();
    await switchTab(page,"Defenders / Watchers");
    await button("Add Demon").click();
    assert.equal(await roster.getByLabel("Demon 2 starting floor").locator("option:checked").textContent(),"Floor 7B");
    await roster.getByLabel("Demon 1 starting floor").selectOption({label:"Floor 2A"});
    await button("Save").click();
    await page.getByRole("status").getByText("Saved",{exact:true}).waitFor();
    await page.evaluate(async()=>{await editor.close();await openEditor();});
    await switchTab(page,"Defenders / Watchers");
    assert.equal(await roster.getByLabel("Demon 1 actor").inputValue(),"Actor.imp");
    assert.equal(await roster.getByLabel("Demon 1 actor").locator("option:checked").textContent(),"Imp — Office / Demons");
    assert.equal(await button("Remove owner Guard").count(),1);
    await button("Remove owner Backup").click();
    await search.click();
    await owners.getByRole("option",{name:"Backup"}).waitFor();
    assert.equal(await owners.getByRole("option",{name:"Guard"}).count(),0);
    await search.press("Escape");
    assert.equal(await roster.getByLabel("Demon 1 starting floor").locator("option:checked").textContent(),"Floor 2A");
    assert.equal(await roster.getByLabel("Demon 2 starting floor").locator("option:checked").textContent(),"Floor 7B");
    await button("Remove Demon 1").click();
    assert.ok(await button("Add Demon").isEnabled());
  }finally{await browser.close();}
});

test("NET Architecture editor edits real catalog objects, branches, Root and imported overflow", async () => {
  const { chromium } = await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const channel = process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined);
  const browser = await chromium.launch({channel, headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await mountEditor(page);
    const click = name => page.getByRole("button", {name, exact:true}).click();
    const slot = (index, floor, filled = false) => page.getByRole("combobox", {
      name: (filled ? "Change object in " : "Add object to ") + "slot " + index + " on Floor " + floor, exact:true,
    });
    const selectFloor = (name, root = false) => click("Floor " + name + (root ? ", Root" : ""));
    const object = index => page.getByRole("region", {name:"Object " + index, exact:true});
    const rootTag = page.locator(".pnt-root-tag");
    assert.equal(await page.locator(".pnt-add-slot select").count(), 3);
    assert.equal(await rootTag.count(), 1);
    assert.equal(await page.locator(".pnt-floor-label").first().innerText(), "1A");
    await slot(3, "1A").selectOption("password");
    assert.equal(await object(1).locator("img").getAttribute("src"), "systems/cyberpunk-red-core/tiles/netarch/WebP/Password.webp");
    await object(1).getByLabel("DV", {exact:true}).fill("12");
    assert.equal(await object(1).getByLabel("Description").count(),0);
    await slot(2, "1A").selectOption("file");
    assert.equal(await object(2).getByLabel("Description").count(),0);

    await click("Catalog");
    const nav = page.getByRole("navigation", {name: "Catalog objects"});
    const folders = nav.locator("summary");
    const folder = name => nav.getByText(name, {exact: true}).and(folders);
    const typeLabel = page.getByLabel("Type label", {exact: true});
    assert.deepEqual(await folders.allTextContents(), ["Arch", "Demon", "Black ICE", "Custom"]);
    assert.deepEqual(await nav.locator("details[open] summary").allTextContents(), ["Arch"]);
    const pane = page.getByRole("region", {name: "Selected object"});
    const artButton = pane.getByRole("button", {name: "Choose artwork"});
    const artPreview = artButton.locator("img");
    const stock = "systems/cyberpunk-red-core/tiles/netarch/WebP/";
    const selectArt = async (from, to, keyboard = false) => {
      assert.ok((await artPreview.getAttribute("src")).endsWith(from));
      if (keyboard) {
        await artButton.focus();
        await page.keyboard.press("Enter");
      } else await artPreview.click();
      const opened = await page.evaluate(() => ({type: artPicker.type, current: artPicker.current}));
      assert.deepEqual(opened, {type: "imagevideo", current: from});
      await page.evaluate(path => {artPicker.callback(path); window.artPicker = null;}, to);
      assert.ok((await artPreview.getAttribute("src")).endsWith(to));
    };
    const catalogStats = pane.getByRole("table", {name: "Stats", exact: true});
    const catalogField = name => pane.getByLabel(name, {exact: true});
    const classPicker = pane.getByRole("combobox", {name: "Class", exact: true});
    assert.equal(await pane.getByText("Password", {exact: true}).isVisible(), true);
    await nav.getByRole("button", {name: "Root marker"}).click();
    await selectArt(stock + "Root.webp", stock + "Arrow.webp", true);
    await folder("Demon").click();
    await nav.getByRole("button", {name: "Imp"}).click();
    assert.equal(await pane.getByText("Imp", {exact: true}).isVisible(), true);
    assert.deepEqual(await catalogStats.getByRole("columnheader").allTextContents(), ["Interface", "NET Actions", "Combat Number", "REZ"]);
    assert.equal(await catalogStats.getByRole("row").count(), 2);
    await catalogStats.getByLabel("Interface", {exact: true}).fill("3");
    if (process.env.PNEUMA_CATALOG_SCREENSHOT) await page.locator(".pnt-net-catalog").screenshot({path:process.env.PNEUMA_CATALOG_SCREENSHOT});
    await folder("Black ICE").focus();
    await page.keyboard.press("Enter");
    await nav.getByRole("button", {name: "Asp"}).click();
    const actorPicker = pane.getByRole("combobox",{name:"Black ICE actor"});
    const actorStats = pane.getByRole("table",{name:"Black ICE stats"});
    assert.equal(await catalogStats.count(),0);
    assert.equal(await actorStats.count(),0);
    assert.deepEqual(await actorPicker.locator("option").evaluateAll(options=>options.map(option=>option.value)),["","Actor.asp"]);
    await actorPicker.selectOption("Actor.asp");
    assert.equal(await pane.getByAltText("Black ICE actor portrait").getAttribute("src"),"asp.webp");
    assert.deepEqual(await actorStats.getByRole("columnheader").allTextContents(),["PER","SPD","ATK","DEF","REZ"]);
    assert.deepEqual(await actorStats.getByRole("cell").allTextContents(),["2","6","4","3","15"]);
    const playerArt = pane.getByRole("button",{name:"Choose player rez artwork"});
    await playerArt.click();
    await page.evaluate(()=>{artPicker.callback("player-asp.webp"); window.artPicker=null;});
    assert.ok((await playerArt.locator("img").getAttribute("src")).endsWith("player-asp.webp"));
    assert.equal(await nav.getByRole("button", {name: "Asp", current: true}).count(), 1);
    await folder("Black ICE").click();
    assert.equal(await pane.locator("strong").filter({hasText:/^Asp$/}).isVisible(), true);
    await folder("Custom").click();
    assert.equal(await nav.getByText("No custom objects").isVisible(), true);
    await folder("Custom").click();
    await click("Add custom object");
    await typeLabel.fill("Flood sensor");
    const itemType = page.getByRole("combobox", {name: "Item type", exact: true});
    const archKind = page.getByRole("combobox", {name: "Architecture kind", exact: true});

    assert.equal(await itemType.inputValue(), "architecture");
    await archKind.selectOption({label: "Control Node"});
    assert.equal(await catalogField("Default DV").inputValue(), "6");
    assert.equal(await catalogField("Device").count(), 0);
    await itemType.selectOption({label: "Demon"});
    assert.equal(await catalogField("Interface").isVisible(), true);
    assert.equal(await catalogField("Device").count(), 0);
    await itemType.selectOption({label: "Black ICE"});
    await actorPicker.selectOption("Actor.asp");
    await catalogField("Attack class").selectOption({label:"Anti-Program"});
    await catalogField("REZ damage").fill("4d6");
    await catalogField("Destroy the target at 0 REZ").check();
    await catalogField("Add effect").selectOption("stats");
    const affected = pane.getByRole("group",{name:"Affected stats"});
    assert.equal(await affected.getByRole("checkbox").count(),10);
    for (const stat of ["TECH","COOL","WILL"]) await affected.getByLabel(stat,{exact:true}).check();
    await affected.getByLabel("INT",{exact:true}).uncheck();
    await catalogField("Add effect").selectOption("program");
    await catalogField("Program target").selectOption("hit");
    await catalogField("Add effect").selectOption("actions");
    assert.equal(await nav.getByRole("button", {name: "Flood sensor", current: true}).isVisible(), true);
    assert.equal(await nav.getByText("No custom objects").count(), 0);
    await click("Add property");
    await page.getByLabel("Property name", {exact:true}).fill("Depth");
    await page.getByRole("combobox", {name:"Type", exact:true}).selectOption("number");
    const property = pane.getByRole("row", {name:"Depth", exact:true});
    assert.equal(await property.getByLabel("Set on").inputValue(), "instance");
    assert.equal(await pane.getByLabel("Fixed value").count(), 0);
    await click("Add property");
    await pane.getByRole("row", {name:"New property", exact:true}).getByLabel("Property name").fill("Units");
    const units = pane.getByRole("row", {name:"Units", exact:true});
    await units.getByLabel("Set on").selectOption("type");
    await pane.getByLabel("Fixed value", {exact:true}).fill("metres");
    const saveCatalog = page.getByRole("button", {name: "Save catalog", exact: true});
    const footerBeforeScroll = await saveCatalog.boundingBox();
    await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
    assert.deepEqual(await saveCatalog.boundingBox(), footerBeforeScroll);
    await click("Save catalog");
    await click("Catalog");
    await folder("Custom").click();
    await nav.getByRole("button", {name: "Flood sensor"}).click();
    assert.equal(await property.getByLabel("Set on").inputValue(), "instance");
    assert.equal(await units.getByLabel("Set on").inputValue(), "type");
    assert.equal(await pane.getByLabel("Fixed value", {exact:true}).inputValue(), "metres");
    assert.equal(await itemType.inputValue(), "blackice");
    assert.equal(await actorPicker.inputValue(),"Actor.asp");
    assert.equal(await catalogField("Attack class").inputValue(),"program");
    assert.equal(await catalogField("REZ damage").inputValue(),"4d6");
    assert.equal(await catalogField("Destroy the target at 0 REZ").isChecked(),true);
    assert.deepEqual(await affected.locator("input:checked").evaluateAll(inputs=>inputs.map(input=>input.getAttribute("aria-label"))),
      ["TECH","COOL","WILL"]);
    assert.equal(await catalogField("Program target").inputValue(),"hit");
    assert.equal(await pane.getByRole("group",{name:"Modify NET Actions next turn"}).getByLabel("Modifier",{exact:true}).inputValue(),"-1");
    await folder("Black ICE").click();
    await nav.getByRole("button", {name: "Asp", exact: true}).click();
    assert.equal(await actorPicker.inputValue(),"Actor.asp");
    await actorPicker.selectOption("");
    await click("Cancel");
    await click("Catalog");
    await folder("Black ICE").click();
    await nav.getByRole("button", {name: "Asp", exact: true}).click();
    assert.equal(await actorPicker.inputValue(),"Actor.asp");
    assert.equal(await pane.getByAltText("Black ICE actor portrait").getAttribute("src"),"asp.webp");
    assert.ok((await playerArt.locator("img").getAttribute("src")).endsWith("player-asp.webp"));
    await nav.getByRole("button", {name: "Root marker"}).click();
    assert.ok((await artPreview.getAttribute("src")).endsWith(stock + "Arrow.webp"));
    await click("Cancel");
    await slot(3, "1A").selectOption({label:"Flood sensor"});
    const customStats = object(3).getByRole("table", {name: "Black ICE stats"});
    assert.deepEqual(await customStats.getByRole("cell").allTextContents(),["2","6","4","3","15"]);
    assert.equal(await object(3).getByLabel("Units", {exact:true}).inputValue(), "metres");
    assert.equal(await object(3).getByLabel("Units", {exact:true}).isEditable(), false);
    assert.equal(await object(3).getByLabel("Depth", {exact:true}).inputValue(), "");
    await object(3).getByLabel("Depth", {exact:true}).fill("0.75");
    assert.equal(await object(3).getByLabel("Depth", {exact:true}).evaluate(el => el.validity.valid), true);
    assert.equal(await page.locator(".pnt-add-slot select").count(), 0);

    const boxes = await page.locator(".pnt-filled-slot").evaluateAll(cards =>
      cards.map(card => { const r = card.getBoundingClientRect(); return {x: r.x, y: r.y, right: r.right}; }));
    assert.equal(boxes.length, 3);
    assert.ok(boxes.every(box => box.y === boxes[0].y));
    assert.ok(boxes[1].x >= boxes[0].right && boxes[2].x >= boxes[1].right);

    await click("Add floor");
    await selectFloor("1A");
    await click("Add branch");
    await click("Floor options");
    await click("Set as Root");
    await page.getByRole("button", {name:"Floor 2B, Root", exact:true}).waitFor();
    assert.equal(await rootTag.count(), 1);
    await slot(1, "2B").selectOption("ice-asp");
    assert.ok((await object(1).locator("img").getAttribute("src")).endsWith("asp.webp"));
    const floorStats = object(1).getByRole("table",{name:"Black ICE stats"});
    assert.deepEqual(await floorStats.getByRole("cell").allTextContents(),["2","6","4","3","15"]);
    assert.equal(await floorStats.evaluate(table=>table.previousElementSibling?.querySelector("span")?.textContent),"Name");
    const floorClass = object(1).getByRole("combobox",{name:"Class",exact:true});
    assert.equal(await floorClass.count(),0);
    await object(1).getByLabel("Name", {exact:true}).fill("Freight watchdog");
    await selectFloor("2A");
    await click("Add branch");
    await page.getByRole("button", {name:"Floor 3C, Root", exact:true}).waitFor();
    await selectFloor("2B");
    await click("Add branch");
    await page.getByRole("button", {name:"Floor 3D", exact:true}).waitFor();
    const at = name => page.getByRole("button", {name, exact:true}).boundingBox();
    const entrance = await at("Floor 1A"), main = await at("Floor 2A");
    const above = await at("Floor 2B"), below = await at("Floor 3C, Root");
    assert.ok(entrance.x < main.x && main.x === above.x && below.x > main.x);
    assert.ok(above.y < main.y && below.y > main.y);
    const links = page.locator(".pnt-map-plot path");
    assert.equal(await links.count(), 4);
    const strokes=await links.evaluateAll(paths=>paths.map(path=>{
      const label=document.querySelector('.pnt-map-lanes [data-branch="'+path.dataset.branch+'"]');
      return {stroke:getComputedStyle(path).stroke,swatch:getComputedStyle(label,'::before').backgroundColor};
    }));
    assert.equal(new Set(strokes.map(({stroke})=>stroke)).size,4);
    assert.ok(strokes.every(({stroke,swatch})=>stroke===swatch));
    const parentRow=await page.getByRole("button",{name:"Floor 2B",exact:true}).evaluate(button=>Number(button.style.gridRowStart));
    assert.match(await links.and(page.locator('[data-branch="d"]')).getAttribute("d"),new RegExp(`^M 3 ${2*parentRow-1} H `));
    assert.equal(await rootTag.count(), 1);
    await click("Save");
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    const rows = await page.evaluate(() => item.system.floors);
    assert.deepEqual(rows.filter(row => row.floor === "1").map(row => [row.content.split(".").pop(), row.dv, row.description]),
      [["password","12",""], ["file","6",""]]);
    await page.evaluate(async () => { await editor.close(); await openEditor(); });
    await page.getByRole("button", {name:"Floor 3C, Root"}).waitFor();
    assert.equal(await object(3).getByLabel("Depth", {exact:true}).inputValue(), "0.75");
    assert.deepEqual(await customStats.getByRole("cell").allTextContents(),["2","6","4","3","15"]);
    assert.equal(await object(1).getByLabel("DV", {exact:true}).inputValue(), "12");
    assert.equal(await object(2).getByLabel("Description", {exact:true}).count(), 0);
    await selectFloor("2B");
    assert.equal(await floorClass.count(),0);
    assert.equal(await object(1).getByLabel("Name", {exact:true}).inputValue(), "Freight watchdog");
    assert.equal(await object(1).getByLabel("PER",{exact:true}).count(),0);
    await selectFloor("1A");

    await page.evaluate(() => {editor.element.style.height = "340px";});
    const bounds = await page.evaluate(() => {
      const detail = document.querySelector(".pnt-floor-detail");
      const button = Array.from(document.querySelectorAll("button")).find(el => el.textContent.includes("Save"));
      const frame = editor.element.getBoundingClientRect();
      const before = button.getBoundingClientRect().bottom;
      detail.scrollTop = detail.scrollHeight;
      const after = button.getBoundingClientRect().bottom;
      return {scroll: detail.scrollTop, before, after, padding: frame.bottom - after};
    });
    assert.ok(bounds.scroll > 0);
    assert.equal(bounds.before, bounds.after);
    assert.ok(bounds.padding >= 6);

    // A fourth native row at the same coordinate must survive opening and be recoverable in the UI.
    await page.evaluate(async () => {
      await editor.close();
      item.system.floors.push({...item.system.floors[0], index:40, description:"Overflow entrance"});
      await openEditor();
    });
    assert.equal(await page.locator(".pnt-filled-slot").count(), 4);
    await click("Save");
    await page.getByRole("status").getByText(/more than three objects/).waitFor();
    const move = page.getByRole("combobox", {name:"Move object from slot 4 on Floor 1A", exact:true});
    await move.selectOption({label:"Floor 2A"});
    assert.equal(await page.locator(".pnt-filled-slot").count(), 3);
    await click("Remove object from slot 2 on Floor 1A");
    assert.equal(await page.locator(".pnt-add-slot select").count(), 1);
    await click("Save");
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    await selectFloor("3C", true);
    await slot(1, "3C").selectOption("controlnode");
    await click("Floor options");
    await click("Remove Floor 3C");
    const removeDialog=page.getByRole("dialog");
    const cancel=removeDialog.getByRole("button",{name:"Cancel"});
    const remove=removeDialog.getByRole("button",{name:"Remove Floor"});
    const [cancelBox, removeBox] = await Promise.all([cancel.boundingBox(), remove.boundingBox()]);
    assert.ok(cancelBox.x < removeBox.x);
    assert.equal(cancelBox.width, removeBox.width);
    assert.equal(await cancel.evaluate(el=>el===document.activeElement),true);
    await cancel.click();
    assert.equal(await object(1).getByLabel("Description").count(),0);
    await click("Save");
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    assert.ok((await page.locator(".pnt-root-art").getAttribute("src")).endsWith(stock + "Arrow.webp"));
    if (process.env.PNEUMA_EDITOR_SCREENSHOT) await page.locator(".pnt-architecture-editor").screenshot({path:process.env.PNEUMA_EDITOR_SCREENSHOT});

    await page.evaluate(async () => { await editor.close(); game.user.isGM=false; await openEditor(); });
    assert.equal(await page.getByRole("button", {name:"Catalog",exact:true}).count(), 0);
    assert.equal(await page.getByRole("button", {name:"Save",exact:true}).count(), 1);
    await page.evaluate(async () => {
      await editor.close();
      item.flags = {};
      item.system.floors = Array.from({length:18}, (_, i) => ({index:i, floor:String(i+1), branch:"a",
        content:"CPR.netArchitecture.floor.options.file", dv:"6", blackice:"--", description:"File " + (i+1)}));
      await openEditor();
      editor.element.style.width = "520px";
    });
    const viewport = page.locator(".pnt-map-scroll");
    assert.ok(await viewport.evaluate(el => el.scrollWidth > el.clientWidth));
    const footer = page.getByRole("button", {name:"Save",exact:true});
    const panel = page.locator(".pnt-floor-detail");
    const footerBefore = await footer.boundingBox(), panelBefore = await panel.boundingBox();
    await viewport.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await selectFloor("18A", true);
    assert.ok(await viewport.evaluate(el => el.scrollLeft > 0));
    assert.deepEqual(await footer.boundingBox(), footerBefore);
    assert.deepEqual(await panel.boundingBox(), panelBefore);
    assert.equal(await object(1).getByLabel("Description").count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("catalog defaults and placed architecture objects keep separate fields and values", async () => {
  const { chromium } = await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const channel = process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined);
  const browser = await chromium.launch({channel, headless: true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await mountEditor(page);
    await page.evaluate(async () => {
      await game.settings.set("pneuma-nettools", "objectCatalog", {
        overrides: {
          file: {defaults: {name: "Old floor", description: "Old file note", copy: "Copied", contents: "Old text"}},
          controlnode: {defaults: {dv: 8, controller: "Old owner", device: "Old device", operation: "Old operation"}},
        },
        custom: [{id:"custom-demon", label:"Custom defender", group:"Custom", template:"demon", art:"icons/svg/mystery-man.svg", fields:[]}],
      });
    });
    const button = name => page.getByRole("button", {name, exact: true});
    const nav = page.getByRole("navigation", {name: "Catalog objects"});
    const pane = page.getByRole("region", {name: "Selected object"});
    const catalogEntry = name => nav.getByRole("button", {name, exact: true}).click();
    const placement = index => page.getByRole("region", {name: "Object " + index, exact: true});
    const add = (slot, id, floor = "1A") => page.getByRole("combobox", {name: "Add object to slot " + slot + " on Floor " + floor, exact:true}).selectOption(id);
    const placedFields = card => card.locator("[data-property]").evaluateAll(inputs => inputs.map(input => input.dataset.property).sort());

    await button("Catalog").click();
    for (const name of ["Password", "File", "Control Node"]) {
      await catalogEntry(name);
      assert.equal(await pane.getByText(name, {exact: true}).isVisible(), true);
      assert.equal(await pane.getByRole("button", {name: "Choose artwork"}).isVisible(), true);
      const fields = await pane.locator("input, select, textarea").evaluateAll(nodes => nodes.map(el => el.getAttribute("aria-label")).sort());
      assert.deepEqual(fields, ["Default DV"]);
      if (name === "Control Node") await pane.getByLabel("Default DV").fill("10");
    }
    await catalogEntry("Root marker");
    assert.equal(await pane.locator("input, select, textarea").count(), 0);
    await nav.getByText("Demon", {exact: true}).and(nav.locator("summary")).click();
    await catalogEntry("Demon");
    assert.equal(await pane.locator("input, select, textarea").count(), 0);
    await catalogEntry("Imp");
    await pane.getByRole("spinbutton", {name: "NET Actions"}).fill("4");
    assert.equal(await pane.getByLabel("Control Nodes", {exact: true}).count(), 0);
    await nav.getByText("Black ICE", {exact: true}).and(nav.locator("summary")).click();
    assert.equal(await nav.getByRole("button",{name:"Black ICE",exact:true}).count(),0);
    await catalogEntry("Asp");
    assert.equal(await pane.getByLabel("Black ICE actor").count(),1);
    assert.equal(await pane.getByLabel("Effect", {exact: true}).count(), 0);
    assert.equal(await pane.getByLabel("Description", {exact: true}).count(), 0);
    await button("Save catalog").click();

    await add(1, "password");
    assert.deepEqual(await placedFields(placement(1)), ["dv", "name"]);
    await page.evaluate(()=>{game.journal=[{id:"records",name:"Records",pages:{contents:[
      {name:"Ledger",sort:10,uuid:"JournalEntry.records.JournalEntryPage.ledger"},
      {name:"Notes",sort:20,uuid:"JournalEntry.records.JournalEntryPage.notes"}
    ]}},...[
      {name:"Moved",flags:{"pneuma-crewtools":{recordKind:"payout"}}},
      {name:"Nested",folder:{name:"Private",folder:{name:"CrewTools"}}},
      {name:"Downtime",folder:{name:"CrewTools-GM"}}
    ].map(entry=>({...entry,pages:{contents:[{name:"Hidden",uuid:"JournalEntry.crew.JournalEntryPage.hidden"}]}}))];});
    await add(2, "file");
    const file = placement(2);
    assert.deepEqual(await placedFields(file), ["dv", "journalPageUuid", "name"]);
    const journal=file.getByLabel("Link to Journal Page");
    assert.deepEqual(await journal.locator("option").allTextContents(),["None (File artwork)","Records / Ledger","Records / Notes"]);
    await journal.selectOption({label:"Records / Ledger"});
    assert.equal(await file.getByLabel("Description").count(), 0);
    assert.equal(await file.getByLabel("Name", {exact:true}).inputValue(), "");
    assert.equal(await file.getByLabel("DV", {exact:true}).inputValue(), "6");
    await file.getByLabel("Name", {exact:true}).fill("Warehouse ledger");
    await add(3, "controlnode");
    await placement(1).getByRole("combobox", {name: "Change object in slot 1 on Floor 1A"}).selectOption("controlnode");
    const first = placement(1), other = placement(3);
    const stockArt = "systems/cyberpunk-red-core/tiles/netarch/WebP/";
    const pickArt = async (scope, label, path) => {
      await scope.getByRole("button", {name:label, exact:true}).click();
      assert.equal(await page.evaluate(()=>window.artPicker.type),"imagevideo");
      await page.evaluate(path => window.artPicker.callback(path), path);
    };
    const imagePath = card => card.getByRole("button", {name:"Choose artwork for this object"}).locator("img,video").getAttribute("src");
    const videoPath = "worlds/test/node.WEBM?rev=3#t=0.1";
    await pickArt(first, "Choose artwork for this object", videoPath);
    assert.equal(await imagePath(first), videoPath);
    const preview=first.locator(".net-catalog-thumbnail video");
    await preview.evaluate(video=>video.play());
    assert.ok(await preview.evaluate(video=>video.videoWidth>0 && video.muted && video.autoplay && video.playsInline && video.loop));
    assert.equal(await imagePath(other), stockArt + "ControlNode.webp");
    const tokenField = card => card.getByRole("combobox",{name:"Link to Token",exact:true});
    assert.equal(await tokenField(first).isDisabled(),true);
    await page.evaluate(async()=>{
      const camera={id:"cam",uuid:"Scene.meat.Token.cam",name:"Lobby camera",x:1,y:1};
      const accessPoint={id:"ap",uuid:"Scene.meat.Token.ap",name:"Lobby Access Point",x:1,y:1,
        flags:{"pneuma-nettools":{accessPoint:true}}};
      const host={uuid:"Scene.meat",name:"Main",tokens:{contents:[camera,accessPoint]}};
      const net={uuid:"Scene.net",name:"NET",background:{src:"net.webp"},canUserModify:()=>true,
        flags:{"pneuma-nettools":{links:{architectureUuid:item.uuid,meatspaceSceneUuid:host.uuid}}}};
      game.scenes={contents:[host,net,{...host,uuid:"Scene.other",tokens:{contents:[{name:"Wrong scene",uuid:"Scene.other.Token.cam"}]}}],
        find(test){return this.contents.find(test);}};
      await editor.render();
    });
    assert.deepEqual(await placedFields(first), ["dv", "name", "playerMovement", "tokenUuid"]);
    const movement=card=>card.getByRole("combobox",{name:"Player Movement"});
    assert.deepEqual(await movement(first).locator("option").allTextContents(),["Fixed","Rotate Only","Unrestricted"]);
    assert.equal(await movement(first).inputValue(),"rotate");
    await movement(first).selectOption("fixed");
    assert.equal(await first.getByLabel("DV").inputValue(), "10");
    await first.getByLabel("Name", {exact:true}).fill("Lobby terminal");
    await first.getByLabel("DV").fill("12");
    assert.deepEqual(await tokenField(first).locator("option").allTextContents(),["None","Lobby camera"]);
    await tokenField(first).selectOption("Scene.meat.Token.cam");
    await switchTab(page,"Configuration");
    const discovery=page.getByLabel("Discovery Page");
    assert.deepEqual(await discovery.locator("option").allTextContents(),["None","Records / Ledger","Records / Notes"]);
    await discovery.selectOption({label:"Records / Notes"});
    await page.getByLabel("Pathfinder DV").fill("-1");
    await switchTab(page,"Architecture");
    await button("Save").click();
    assert.equal(await page.getByRole("tab",{name:"Configuration"}).getAttribute("aria-selected"),"true");
    assert.ok(await page.getByLabel("Pathfinder DV").evaluate(el=>el===document.activeElement));
    await page.getByLabel("Pathfinder DV").fill("9");
    await switchTab(page,"Architecture");
    await button("Save").click();
    await page.getByRole("status").getByText("Saved", {exact: true}).waitFor();
    await page.evaluate(async () => { await editor.close(); await openEditor(); });
    assert.equal(await imagePath(first), videoPath);
    assert.equal(await first.getByLabel("DV").inputValue(), "12");
    assert.equal(await discovery.inputValue(),"JournalEntry.records.JournalEntryPage.notes");
    assert.equal(await page.getByLabel("Pathfinder DV").inputValue(),"9");
    assert.equal(await other.getByLabel("DV").inputValue(), "10");
    assert.equal(await first.getByLabel("Name", {exact:true}).inputValue(), "Lobby terminal");
    assert.equal(await other.getByLabel("Name", {exact:true}).inputValue(), "");
    assert.equal(await file.getByLabel("Name", {exact:true}).inputValue(), "Warehouse ledger");
    assert.equal(await journal.inputValue(),"JournalEntry.records.JournalEntryPage.ledger");
    await page.evaluate(async()=>{game.journal=[];await editor.render();});
    assert.equal(await journal.inputValue(),"JournalEntry.records.JournalEntryPage.ledger");
    await journal.selectOption("");
    assert.equal(await journal.inputValue(),"");
    assert.equal(await tokenField(first).inputValue(),"Scene.meat.Token.cam");
    assert.equal(await movement(first).inputValue(),"fixed");
    assert.equal(await movement(other).inputValue(),"rotate");
    assert.equal(await tokenField(other).inputValue(),"");
    assert.equal(await file.getByLabel("Description").count(),0);
    await button("Catalog").click();
    await catalogEntry("Control Node");
    await pane.getByLabel("Default DV",{exact:true}).fill("14");
    await pickArt(pane, "Choose artwork", stockArt + "Imp.webp");
    await button("Save catalog").click();
    await other.locator('img[src$="Imp.webp"]').waitFor();
    assert.equal(await first.getByLabel("DV").inputValue(),"12");
    assert.equal(await other.getByLabel("DV").inputValue(),"10");
    assert.equal(await imagePath(first), videoPath);
    await first.getByRole("button", {name:"Use catalog artwork"}).click();
    assert.equal(await imagePath(first), stockArt + "Imp.webp");
    await button("Save").click();
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    await page.evaluate(async () => {await editor.close(); await openEditor();});
    assert.equal(await imagePath(first), stockArt + "Imp.webp");
    assert.equal(await first.getByRole("button", {name:"Use catalog artwork"}).count(), 0);
    await page.evaluate(async()=>{
      await editor.close();
      for(const slot of item.flags["pneuma-nettools"].architecture.floors[0].slots) delete slot.properties.playerMovement;
      await openEditor();
    });
    assert.equal(await movement(first).inputValue(),"unrestricted");

    for(let i=1;i<7;i++)await button("Add floor").click();
    await button("Floor 2A").click();
    assert.equal(await page.locator('optgroup[label="Black ICE"] option[value="blackice"]').count(),0);
    assert.equal(await page.locator('optgroup[label="Demon"], option[value="custom-demon"]').count(),0);
    await add(1, "ice-asp", "2A");
    assert.equal(await placement(1).locator('optgroup[label="Demon"], option[value="custom-demon"]').count(),0);
    await button("Save").click();
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    await page.evaluate(async () => {
      await editor.close();
      const {objectCatalog} = await import("/scripts/architecture-catalog.js");
      const {newFloorObject} = await import("/scripts/architecture-model.js");
      const floor = item.flags["pneuma-nettools"].architecture.floors.find(f => f.depth === 2);
      const catalog = objectCatalog();
      for (const kind of ["demon", "demon-imp"]) floor.slots.push(newFloorObject(catalog.find(entry => entry.id === kind)));
      await openEditor();
    });
    await button("Floor 2A").click();
    const ice = placement(1), demon = placement(2), imp = placement(3);
    assert.deepEqual(await demon.locator('optgroup[label="Demon"] option').allTextContents(), ["Demon"]);
    assert.equal(await imp.locator('.pnt-object-type option:checked').evaluate(option => option.value === "demon-imp" && option.disabled), true);
    assert.deepEqual(await placedFields(ice), ["name"]);
    await demon.getByLabel("NET Actions", {exact:true}).fill("2");
    for (const card of [demon,imp]) assert.equal(await card.getByLabel("Control Nodes", {exact:true}).count(), 0);
    assert.equal(await imp.getByLabel("NET Actions", {exact:true}).isEditable(), false);
    assert.equal(await imp.getByLabel("NET Actions", {exact:true}).inputValue(), "4");
    await imp.getByLabel("Name", {exact:true}).fill("Lobby imp");
    await button("Save").click();
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    await button("Catalog").click();
    await nav.getByText("Demon", {exact: true}).and(nav.locator("summary")).click();
    await catalogEntry("Imp");
    await pane.getByLabel("NET Actions", {exact:true}).fill("5");
    await button("Save catalog").click();
    assert.equal(await imp.getByLabel("NET Actions", {exact:true}).inputValue(), "5");
    await page.evaluate(async () => {
      await editor.close();
      const floor = item.flags["pneuma-nettools"].architecture.floors.find(f => f.depth === 2);
      const oldImp = floor.slots.find(s => s.kind === "demon-imp");
      oldImp.properties.actions = 0;
      oldImp.properties.interface = 7;
      await openEditor();
    });
    await button("Floor 2A").click();
    assert.deepEqual(await placedFields(ice), ["name"]);
    assert.equal(await demon.getByLabel("NET Actions", {exact:true}).inputValue(), "2");
    assert.equal(await demon.getByLabel("Control Nodes", {exact:true}).count(), 0);
    assert.equal(await imp.getByLabel("Name", {exact:true}).inputValue(), "Lobby imp");
    assert.equal(await imp.getByLabel("NET Actions", {exact:true}).inputValue(), "5");
    assert.equal(await imp.getByLabel("Interface", {exact:true}).inputValue(), "7");
    await button("Save").click();
    await page.getByRole("status").getByText("Saved", {exact:true}).waitFor();
    const legacyValues = await page.evaluate(() => {
      const floor = item.flags["pneuma-nettools"].architecture.floors.find(f => f.depth === 2);
      return floor.slots.find(s => s.kind === "demon-imp").properties;
    });
    assert.equal(legacyValues.actions, 0);
    assert.equal(legacyValues.interface, 7);
  } finally {
    await browser.close();
  }
});

test("GM manages background presets from settings and a NetArch saves the chosen media",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();page.setDefaultTimeout(6500);
    await mountEditor(page);
    await page.evaluate(async()=>{
      game.settings.register=(_module,_key,options)=>{window.notifyBackgroundChange=options.onChange;};
      game.settings.registerMenu=(_module,_key,options)=>{window.backgroundMenu=options;};
      const originalSet=game.settings.set;
      game.settings.set=async(...args)=>{const saved=await originalSet(...args);window.notifyBackgroundChange();return saved;};
      const {registerBackgroundSettings}=await import("/scripts/background-settings.js");
      const {refreshBackgroundChoices}=await import("/scripts/architecture-editor.js");
      registerBackgroundSettings(refreshBackgroundChoices);
      window.manage=async()=>new backgroundMenu.type({window:{title:backgroundMenu.name}}).render({force:true});
      await manage();
    });
    assert.equal(await page.evaluate(()=>backgroundMenu.restricted),true);
    const credits=page.locator(".pnt-background-credits");
    assert.ok(await credits.isVisible());
    assert.match(await credits.innerText(),/"The Net - Archive" scene maps are by Solutions maps and are included here by permission\.\s+For more great netspace maps look at these:/);
    const posts=["virtual-reality-156352648","virtual-reality-136412440","cyberspace-mini-46388533"];
    assert.deepEqual(await credits.getByRole("link").evaluateAll(links=>links.map(link=>[link.href,link.target])),
      posts.map(post=>[`https://www.patreon.com/solutionmaps/posts/${post}?collection=786706`,"_blank"]));
    assert.ok(await credits.evaluate(node=>node.scrollWidth<=node.clientWidth));
    const select=page.getByLabel("Scene background",{exact:true});
    assert.equal(await select.inputValue(),"archive-static");
    assert.equal(await select.locator("option").count(),4);
    assert.deepEqual((await select.locator("option").allTextContents()).slice(0,2),
      ["The Net - Archive (default)","The Net - Archive (Animated)"]);
    const names=page.getByRole("navigation",{name:"Scene backgrounds"});
    const choose=name=>names.getByRole("button",{name,exact:true}).click();
    const archive=page.locator(".pnt-background-row").first();
    assert.equal(await names.getByRole("button").count(),4);
    assert.equal(await page.locator(".pnt-background-row:visible").count(),1);
    assert.equal(await archive.getByRole("button",{name:"Remove"}).count(),0);
    const previews=page.locator(".pnt-background-row .pnt-background-preview");
    await page.waitForFunction(()=>document.querySelector(".pnt-background-row .pnt-background-preview img")?.naturalWidth>256);
    const bounds=await previews.first().boundingBox();
    const nav=await names.boundingBox();
    assert.ok(bounds.width>350 && bounds.height>150 && bounds.x>=nav.x+nav.width);
    const window=page.locator(".pnt-background-settings");
    await window.evaluate(el=>{el.style.width="460px";el.style.height="550px";});
    const compactNav=await names.boundingBox();
    const compactPreview=await previews.first().boundingBox();
    assert.ok(compactNav.y+compactNav.height<=compactPreview.y);
    assert.ok(await window.locator(".pnt-background-details").evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok(await window.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight));
    await window.evaluate(el=>{el.style.width="840px";el.style.height="670px";});
    await archive.getByLabel("Starting side").selectOption("top");
    await choose("The Net - Archive (Animated)");
    assert.equal(await page.locator(".pnt-background-row").nth(1).getByRole("button",{name:"Remove"}).count(),0);
    assert.match(await previews.nth(1).locator("video[controls]").getAttribute("src"),/VTT4K\.webm#t=0\.1$/);
    await choose("Blank NET map (static)");
    assert.match(await previews.nth(2).locator("img").getAttribute("src"),/BlankNetMap-4k\.jpg$/);
    await choose("Blank NET map (animated)");
    assert.match(await previews.nth(3).locator("video").getAttribute("src"),/BlankNetMap-VTT\.webm#t=0\.1$/);
    assert.equal(await previews.locator("img,video").count(),1);
    await page.getByRole("button",{name:"Add background"}).click();
    const row=page.locator(".pnt-background-row").last();
    await row.getByLabel("Name",{exact:true}).fill("Vault");
    await choose("The Net - Archive (default)");
    assert.equal(await archive.getByLabel("Starting side").inputValue(),"top");
    await page.getByRole("button",{name:"Save backgrounds"}).click();
    assert.ok(await row.isVisible());
    assert.equal(await names.locator('[aria-current="true"]').textContent(),"Vault");
    const source=row.getByLabel("Image or video");
    await source.fill("worlds/test/vault.webp");
    await source.press("Tab");
    assert.equal(await row.locator(".pnt-background-preview img").getAttribute("src"),"worlds/test/vault.webp");
    await row.getByRole("button",{name:"Browse"}).click();
    assert.equal(await page.evaluate(()=>artPicker.type),"imagevideo");
    await page.evaluate(()=>artPicker.callback("worlds/test/vault.webm"));
    assert.equal(await source.inputValue(),"worlds/test/vault.webm");
    assert.equal(await row.locator(".pnt-background-preview video").getAttribute("src"),"worlds/test/vault.webm#t=0.1");
    await row.getByLabel("Starting side").selectOption("bottom");
    await row.getByLabel("Grid color").fill("#336699");
    await row.getByLabel("Floor Color",{exact:true}).fill("#ff9a32");
    await row.getByLabel("Edge margin (px)").fill("160");
    await page.getByRole("button",{name:"Save backgrounds"}).click();
    await switchTab(page,"Configuration");
    await select.selectOption({label:"Vault"});
    await page.getByRole("button",{name:"Save"}).click();
    await page.waitForFunction(()=>item.flags["pneuma-nettools"]?.architecture?.background?.src==="worlds/test/vault.webm");
    assert.deepEqual(await page.evaluate(()=>{
      const {entranceSide,gridColor,floorColor,edgeMargin}=item.flags["pneuma-nettools"].architecture.background;
      return [entranceSide,gridColor,floorColor,edgeMargin];
    }),["bottom","#336699","#ff9a32",160]);
    await page.evaluate(()=>manage());
    assert.equal(await archive.getByLabel("Starting side").inputValue(),"top");
    await choose("Vault");
    assert.equal(await row.getByLabel("Edge margin (px)").inputValue(),"160");
    assert.equal(await row.getByLabel("Floor Color",{exact:true}).inputValue(),"#ff9a32");
    await row.getByRole("button",{name:"Reset Floor Color"}).click();
    assert.equal(await row.getByLabel("Floor Color",{exact:true}).inputValue(),"#71efff");
    await page.getByRole("button",{name:"Save backgrounds"}).click();
    await page.getByRole("button",{name:"Save"}).click();
    await page.waitForFunction(()=>item.flags["pneuma-nettools"].architecture.background.floorColor===null);
    await page.evaluate(()=>manage());
    await choose("Vault");
    await page.locator(".pnt-background-row").last().getByRole("button",{name:"Remove"}).click();
    await page.getByRole("button",{name:"Save backgrounds"}).click();
    await page.evaluate(async()=>{await editor.close();await openEditor();});
    await switchTab(page,"Configuration");
    assert.equal(await select.locator("option:checked").textContent(),"Vault");
    await select.selectOption("archive");
    await page.getByRole("button",{name:"Save"}).click();
    await page.waitForFunction(()=>item.flags["pneuma-nettools"]?.architecture?.background?.id==="archive");
    assert.match(await page.evaluate(()=>item.flags["pneuma-nettools"].architecture.background.src),/VTT4K\.webm$/);
    await select.selectOption("archive-static");
    await page.getByRole("button",{name:"Save"}).click();
    await page.waitForFunction(()=>item.flags["pneuma-nettools"].architecture.background.src.endsWith("192px-4k.webp"));
  } finally {await browser.close();}
});

test("Meatspace artwork stays drawable with styled pixels and with the native texture fallback",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    const result=await page.evaluate(async()=>{
      const {registerMeatspaceBackgroundEffect}=await import("/scripts/meatspace-background-effect.js");
      const hooks = new Map();
      window.Hooks = {on(name,callback){hooks.set(name,callback);}};
      window.PIXI = {
        BaseTexture:{from:canvas=>({canvas})},
        Rectangle:class {
          constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}
          clone(){return new this.constructor(this.x,this.y,this.width,this.height);}
        },
        Texture:class {
          constructor(baseTexture,frame,orig){Object.assign(this,{baseTexture,frame,orig,valid:true});}
          destroy(){this.destroyed=true;}
        },
      };
      const image=document.createElement("canvas");image.width=image.height=16;
      const context=image.getContext("2d");
      context.fillStyle="#444";context.fillRect(0,0,8,16);
      context.fillStyle="#ddd";context.fillRect(8,0,8,16);
      const original={valid:true,baseTexture:{realWidth:16,realHeight:16},orig:new PIXI.Rectangle(0,0,32,32)};
      const mesh={sourceElement:image,texture:original,tint:0xffffff,filters:null};
      const net={background:{src:"meatspace.webp"},flags:{"pneuma-nettools":{meatspaceBackgroundSource:"meatspace.webp"}}};
      window.canvas={ready:true,scene:net,primary:{background:mesh,renderDirty:false}};
      registerMeatspaceBackgroundEffect();
      hooks.get("canvasReady")();
      const styled=mesh.texture;
      const pixels=styled.baseTexture.canvas.getContext("2d");
      const sample=(x,y)=>[...pixels.getImageData(x,y,1,1).data];
      const frame=[styled.frame.width,styled.orig.width];
      net.background.src="different.webp";
      hooks.get("updateScene")(net,{background:{src:"different.webp"}});
      const restored=mesh.texture===original && styled.destroyed;
      mesh.sourceElement=document.createElement("video");
      net.background.src="meatspace.webp";
      hooks.get("canvasReady")();
      const videoFallback=mesh.texture===original && mesh.tint!==0xffffff;
      hooks.get("canvasTearDown")();
      return {scanline:sample(2,0),plain:sample(2,1),edge:sample(7,1),frame,restored,videoFallback,
        filters:mesh.filters,tint:mesh.tint,renderDirty:canvas.primary.renderDirty};
    });
    assert.equal(result.plain[3],255);
    assert.ok(result.scanline[2]<result.plain[2]);
    assert.ok(result.edge[1]>result.plain[1]+25);
    assert.deepEqual(result.frame,[16,32]);
    assert.equal(result.restored,true);
    assert.equal(result.videoFallback,true);
    assert.equal(result.filters,null);
    assert.equal(result.tint,0xffffff);
    assert.equal(result.renderDirty,true);
  } finally {await browser.close();}
});

test("the fixed editor footer reports an in-progress scene rebuild, completion, and failure",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page,{open:false});
    await page.evaluate(async()=>{
      game.user.isActiveGM=true;
      window.CONST={GRID_MIN_SIZE:50,WALL_MOVEMENT_TYPES:{NORMAL:20},WALL_SENSE_TYPES:{NORMAL:20},
        WALL_DOOR_TYPES:{DOOR:1},WALL_DOOR_STATES:{LOCKED:2},TOKEN_DISPOSITIONS:{NEUTRAL:0}};
      game.actors.push({flags:{"pneuma-nettools":{rootTemplate:true}},
        getTokenDocument:async options=>({toObject:()=>options})});
      let id=0;
      const scene={id:"net",uuid:"Scene.net",name:"NET map",visible:true,background:{src:"maps/net.webp"},
        grid:{size:100},tiles:[],walls:[],tokens:[],regions:[],canUserModify:()=>true,
        flags:{"pneuma-nettools":{sourceArchitecture:item.uuid}},
        async update(changes) {
          if (this.failRebuild) throw Error("Scene update failed");
          for (const [key,value] of Object.entries(changes)) foundry.utils.setProperty(this,key,value);
        },
        async createEmbeddedDocuments(type,rows) {
          if (type==="Wall") await new Promise(resolve=>{window.finishWallCreation=resolve;});
          return rows.map(row=>({...row,id:String(++id)}));
        },
      };
      game.scenes={contents:[scene],viewed:scene,find(test){return this.contents.find(test);}};
      await openEditor();
    });
    const footer=page.locator(".pnt-editor-footer");
    const status=footer.getByRole("status");
    const save=footer.getByRole("button",{name:"Save"});
    await save.click();
    await status.getByText("Saved",{exact:true}).waitFor();
    const badge=footer.getByText("Rebuild Required");
    assert.equal(await badge.isVisible(),true);
    assert.equal(await page.evaluate(()=>window.finishWallCreation===undefined),true);
    await footer.getByRole("button",{name:"Rebuild NetSpace Scene",exact:true}).click();
    await page.getByRole("dialog").getByRole("button",{name:"Rebuild Scene",exact:true}).click();
    await status.getByText("Rebuilding floors, walls, and tokens for NET map…",{exact:true}).waitFor();
    assert.equal(await save.isDisabled(),true);
    assert.equal(await footer.locator(".pnt-scene-actions").evaluate(el=>el.inert),true);
    assert.equal(await status.evaluate(el=>el.closest("[inert]")),null);
    await page.evaluate(()=>finishWallCreation());
    await status.getByText("Scene rebuilt",{exact:true}).waitFor();
    assert.equal(await badge.isVisible(),false);
    assert.equal(await save.isEnabled(),true);

    await page.evaluate(()=>{game.scenes.viewed.failRebuild=true;});
    await page.getByRole("button",{name:"Rebuild NetSpace Scene",exact:true}).click();
    await page.getByRole("dialog").getByRole("button",{name:"Rebuild Scene",exact:true}).click();
    await status.getByText("Scene update failed",{exact:true}).waitFor();
    assert.equal(await save.isEnabled(),true);
  } finally {await browser.close();}
});

test("editor header edits the item and opens only its associated NET scene",async()=>{
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    await mountEditor(page);
    const shell=page.locator(".pnt-editor-shell");
    const button=name=>shell.getByRole("button",{name,exact:true});
    const name=shell.getByLabel("NetArch name",{exact:true});
    const select=shell.getByLabel("Scene background",{exact:true});
    const preview=shell.locator(".pnt-background-preview");
    assert.equal(await select.isVisible(),false);
    assert.equal(await button("Config Scene").isDisabled(),true);
    assert.equal(await button("View Scene").isDisabled(),true);
    assert.equal(await button("Rebuild NetSpace Scene").isDisabled(),true);
    const sceneActions=shell.locator(".pnt-editor-footer .pnt-scene-actions");
    assert.deepEqual(await sceneActions.locator("button").evaluateAll(buttons=>buttons.map(b=>b.getAttribute("aria-label"))),
      ["Config Scene","View Scene","Rebuild NetSpace Scene","Place Access Point"]);
    assert.equal(await sceneActions.isVisible(),true);
    for (const width of [380,560,920]) {
      await shell.evaluate((el,w)=>{el.closest(".application").style.width=w+"px";},width);
      const [group,revert]=await Promise.all([sceneActions.boundingBox(),button("Revert").boundingBox()]);
      assert.ok(group.x+group.width<=revert.x && Math.abs(group.y+group.height/2-revert.y-revert.height/2)<2);
      assert.ok(await shell.locator(".pnt-editor-footer").evaluate(el=>el.scrollWidth<=el.clientWidth));
    }
    await page.evaluate(async()=>{
      window.actions=[];
      const meat={id:"meat",uuid:"Scene.meat",name:"Main scene",background:{src:"worlds/test/meatspace.webp"}};
      const net={id:"net",uuid:"Scene.net",name:"NET map",visible:true,background:{src:"worlds/test/old.jpg"},
        flags:{"pneuma-nettools":{links:{architectureUuid:item.uuid,meatspaceSceneUuid:meat.uuid}}},
        canUserModify:()=>game.user.isGM,view:async()=>{actions.push("view:net");return net;},
        sheet:{render:async force=>{if(force===true)actions.push("config:net");}}};
      game.scenes={contents:[meat,net],viewed:meat,find(test){return this.contents.find(test);}};
      item.img="icons/svg/net.svg";
      item.flags["pneuma-nettools"]={architecture:{version:2,floors:[],network:{logo:"world/old-logo.webp"}}};
      window.fromUuidSync=()=>item;
      window.netLogo=async()=> (await import("/scripts/network.js")).networkFor(net).logo;
      await editor.close();await openEditor();
    });
    assert.equal(await page.evaluate(()=>netLogo()),"world/old-logo.webp");
    await button("Config Scene").click();
    await switchTab(page,"Configuration");
    const networkColor=shell.getByLabel("Network color",{exact:true});
    const [publicNameBox,colorBox]=await Promise.all([shell.getByLabel("Public Name",{exact:true}).boundingBox(),networkColor.boundingBox()]);
    assert.ok(publicNameBox.x+publicNameBox.width<colorBox.x && Math.abs(publicNameBox.y-colorBox.y)<2);
    await networkColor.fill("#168a75");
    await button("View Scene").click();
    assert.deepEqual(await page.evaluate(()=>actions),["config:net","view:net"]);
    const legacy=preview.locator("img");
    assert.equal(await legacy.getAttribute("src"),"worlds/test/old.jpg");
    await select.selectOption({label:"Use Meatspace Background"});
    assert.equal(await legacy.getAttribute("src"),"worlds/test/meatspace.webp");
    assert.equal(await preview.evaluate(el=>el.classList.contains("pnt-meatspace-preview")),true);
    await select.selectOption("blank-animated");assert.equal(await preview.locator("video").count(),1);
    assert.equal(await preview.evaluate(el=>el.classList.contains("pnt-meatspace-preview")),false);
    await select.selectOption("blank-static");assert.match(await legacy.getAttribute("src"),/\.jpg$/);
    await select.selectOption("archive");
    await page.waitForFunction(()=>document.querySelector(".pnt-background-preview img")?.naturalWidth===256);
    const rootArt=button("Change Root image");
    await rootArt.click();
    await page.evaluate(()=>artPicker.callback("worlds/test/node.WEBM"));
    assert.equal(await rootArt.locator("video").count(),1);
    assert.equal(await shell.getByLabel("Grid color").count(),0);
    assert.equal(await shell.getByLabel("Starting side").count(),0);
    const art=button("Change NetArch item image");
    await name.fill("Lobby Net");
    await art.click();
    assert.equal(await page.evaluate(()=>artPicker.current),"icons/svg/net.svg");
    await page.evaluate(()=>artPicker.callback("worlds/test/lobby.webp"));
    await page.waitForFunction(()=>item.img==="worlds/test/lobby.webp");
    assert.ok(await shell.locator(".pnt-dirty").isVisible());
    await switchTab(page,"Architecture");
    assert.deepEqual(await page.evaluate(()=>[item.name,item.system.floors]),["Office Subnet",[]]);
    await button("Add floor").click();
    assert.equal(await art.locator("img").getAttribute("src"),"worlds/test/lobby.webp");
    assert.equal(await name.inputValue(),"Lobby Net");
    assert.deepEqual(await page.evaluate(()=>[item.name,item.img]),["Office Subnet","worlds/test/lobby.webp"]);
    const bounds=locator=>locator.boundingBox();
    const [field,map,catalog,save]=await Promise.all([name,shell.locator(".pnt-floor-nav"),button("Catalog"),button("Save")].map(bounds));
    assert.ok(field.y+field.height<=map.y);
    assert.ok(catalog.x<save.x && Math.abs(catalog.y-save.y)<4);
    await button("Save").click();
    await page.waitForFunction(()=>item.name==="Lobby Net" && item.img==="worlds/test/lobby.webp");
    assert.equal(await page.evaluate(()=>item.flags["pneuma-nettools"].architecture.network.color),"#168a75");
    assert.equal(await page.evaluate(()=>item.flags["pneuma-nettools"].architecture.rootArt),"worlds/test/node.WEBM");
    assert.equal(await page.evaluate(()=>netLogo()),"worlds/test/lobby.webp");
    const header=await shell.locator(".pnt-editor-toolbar").boundingBox();
    assert.ok(header.height<=64,"the full desktop header fits in a compact strip");
    assert.equal(await shell.locator(".pnt-dirty").isVisible(),false);
    await switchTab(page,"Configuration");
    const previewBox=await preview.boundingBox();
    assert.ok(previewBox.width>=300 && previewBox.width===(await select.boundingBox()).width);
    assert.ok(await rootArt.isVisible());
    await name.fill("Discard me");
    const revert=button("Revert");
    assert.equal(await revert.getAttribute("title"),"Restore last saved version");
    await revert.click();
    const confirm=page.getByRole("dialog");
    assert.deepEqual(await confirm.getByRole("button").allTextContents(),["Cancel","Discard Changes"]);
    assert.equal(await confirm.evaluate(el=>el.contains(document.activeElement) && document.activeElement.textContent==="Cancel"),true);
    await page.keyboard.press("Enter");
    assert.equal(await name.inputValue(),"Discard me");
    await revert.click();
    await confirm.getByRole("button",{name:"Discard Changes"}).click();
    assert.equal(await name.inputValue(),"Lobby Net");
    assert.equal(await page.getByRole("status").textContent(),"Reverted to saved version");
    await page.evaluate(async()=>{game.user.isGM=false;await editor.render();});
    assert.equal(await button("Config Scene").isDisabled(),true);
    assert.equal(await button("View Scene").isEnabled(),true);
    assert.equal(await button("Catalog").count(),0);
  } finally {await browser.close();}
});

test("NET Catalog preserves independent drafts and saves edited tabs together", async () => {
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(6500);
    await mountEditor(page,{open:false});
    await page.evaluate(async()=>{
      const {registerReferenceSettings}=await import("/scripts/reference-settings.js");
      registerReferenceSettings();
      (await import("/scripts/deck-gear.js")).registerGear();
      const programs=game.settings.get("pneuma-nettools","programs");
      await game.settings.set("pneuma-nettools","programs",programs.filter(entry=>!["superballs","shadow"].includes(entry.id)).map(entry=>
        entry.name==="Nervescrub" ? {name:entry.name,description:"GM description"} : entry));
      const actions=game.settings.get("pneuma-nettools","netActions");
      actions.find(entry=>entry.id==="control").description="Take over a Control Node. Operating a device attached to it costs a further NET action.";
      actions.find(entry=>entry.id==="pathfinder").description="GM scouting rules";
      const retired=["Jack In","Jack Out","Miscellaneous NET Action"];
      if (actions.some(entry=>retired.includes(entry.name))) throw Error("Retired default action");
      await game.settings.set("pneuma-nettools","netActions",[
        ...actions,...retired.map(name=>({name,description:"Legacy entry"})),{name:"Custom action",description:"Custom entry"},
      ]);
      await (await import("/scripts/net-catalog.js")).openNetCatalog();
    });
    const tab=name=>page.locator(".pnt-catalog-tabs").getByRole("button",{name,exact:true}).click();
    const save=()=>page.getByRole("button",{name:"Save catalog"}).click();
    await page.getByRole("button",{name:"Save catalog"}).evaluate(button=>
      button.addEventListener("click",event=>event.preventDefault()));
    const pairs=[
      [page.getByRole("navigation",{name:"Catalog objects"}), page.getByRole("region",{name:"Selected object"})],
      [page.getByRole("navigation",{name:"Programs",exact:true}), page.getByRole("region",{name:"Program details",exact:true})],
      [page.getByRole("navigation",{name:"NET Actions",exact:true}), page.getByRole("region",{name:"Edit NET action",exact:true})],
    ];
    const actions = pairs[2][0];
    await actions.getByRole("button",{name:"Control",exact:true}).click();
    assert.equal(await pairs[2][1].locator(".pnt-reference-remove").count(),0);
    assert.match(await pairs[2][1].getByLabel("Description",{exact:true}).inputValue(),/Runners and Demons/);
    await actions.getByRole("button",{name:"Pathfinder",exact:true}).click();
    assert.equal(await pairs[2][1].getByLabel("Description",{exact:true}).inputValue(),"GM scouting rules");
    for (const name of ["Jack In","Jack Out","Miscellaneous NET Action"]) {
      assert.equal(await actions.getByRole("button",{name,exact:true}).count(),0);
    }
    assert.equal(await actions.getByRole("button",{name:"Custom action",exact:true}).count(),1);
    await actions.getByRole("button",{name:"Custom action",exact:true}).click();
    await pairs[2][1].getByRole("button",{name:"Remove NET action"}).click();
    assert.equal(await actions.getByRole("button",{name:"Custom action",exact:true}).count(),0);
    await tab("NET Objects");
    const objects=pairs[0][0];
    const search=objects.getByRole("searchbox",{name:"Search NET Objects"});
    const openGroups=()=>objects.locator("details[open] summary").allTextContents();
    const initialGroups=await openGroups();
    await search.fill("BLACK ICE");
    assert.deepEqual(await openGroups(),["Black ICE"]);
    assert.equal(await objects.locator("details:visible").count(),1);
    await search.fill("root mark");
    assert.equal(await objects.locator("details button:visible").count(),1);
    await search.fill("no such object");
    assert.ok(await objects.getByText("No matching objects").isVisible());
    await search.fill("");
    assert.deepEqual(await openGroups(),initialGroups);
    await tab("Programs");
    const programs = pairs[1][0];
    const programDetail=pairs[1][1];
    const folder = label => programs.locator("details").filter({has:page.getByText(label,{exact:true}).and(page.locator("summary"))});
    const eraser=programs.getByRole("button",{name:"Eraser",exact:true});
    assert.equal(await folder("Booster").getByRole("button",{name:"Eraser",exact:true}).count(),1);
    assert.equal(await folder("Booster").getByRole("button",{name:"Superballs",exact:true}).count(),1);
    assert.equal(await folder("Attacker").getByRole("button",{name:"Shadow",exact:true}).count(),1);
    assert.equal(await programs.locator("img").count(),0);
    assert.equal(await eraser.evaluate(row=>getComputedStyle(row).textAlign),"start");
    assert.equal(await folder("Attacker").getByRole("button",{name:"Sword",exact:true}).count(),1);
    await folder("Attacker").getByRole("button",{name:"Sword",exact:true}).click();
    const removeProgram=pairs[1][1].locator(".pnt-reference-remove");
    assert.equal(await removeProgram.count(),0);
    await page.getByRole("button",{name:"Add program",exact:true}).click();
    await removeProgram.click();
    assert.equal(await programs.getByRole("button",{name:"Untitled program"}).count(),0);
    assert.equal(await folder("Defender").getByRole("button",{name:"Armor",exact:true}).count(),1);
    await eraser.click();
    const stockSummary=programDetail.locator(".pnt-program-summary");
    assert.match(await stockSummary.locator("img").getAttribute("src"),/\/Programs\/eraser\.webp$/);
    const [portrait,identity]=await Promise.all([stockSummary.locator("img").boundingBox(),stockSummary.getByRole("heading",{name:"Eraser"}).boundingBox()]);
    assert.ok(portrait.x+portrait.width<identity.x);
    assert.equal(await stockSummary.getByText("Booster",{exact:true}).isVisible(),true);
    assert.equal(await programDetail.locator("input:visible, textarea:visible, select:visible, button:visible").count(),0);
    await page.getByRole("button",{name:"Add program",exact:true}).click();
    const programName=programDetail.getByLabel("Name",{exact:true});
    await programName.fill("Custom defense");
    await programDetail.getByLabel("Description",{exact:true}).fill("A custom defense.");
    const chooseProgramArt=programDetail.getByRole("button",{name:"Choose program artwork"});
    await chooseProgramArt.click();
    await page.evaluate(()=>artPicker.callback("worlds/test/defense.webp"));
    assert.equal(await chooseProgramArt.locator("img").getAttribute("src"),"worlds/test/defense.webp");
    await programDetail.getByLabel("Program class").selectOption("Defender");
    const custom=folder("Defender").getByRole("button",{name:"Custom defense",exact:true});
    assert.equal(await custom.count(),1);
    for (const [i,[tree,details]] of pairs.entries()) {
      await tab(["NET Objects","Programs","NET Actions"][i]);
      const [left,right]=await Promise.all([tree.boundingBox(),details.boundingBox()]);
      assert.ok(left.x+left.width<=right.x);
      assert.ok(left.y<right.y+right.height && right.y<left.y+left.height);
    }
    assert.equal(await page.locator('link[href*="/styles/architecture-editor.css"]').count(),1);
    assert.equal(await page.locator(".pnt-net-catalog").count(),1);
    const actionDetail=pairs[2][1];
    await actions.getByRole("button",{name:"Zap",exact:true}).click();
    const damage=actionDetail.getByRole("group",{name:"Damage",exact:true});
    assert.equal(await damage.locator("input").count(),3);
    const damageLabels=["Brain damage","REZ damage · Program","REZ damage · Black ICE"];
    for (const [index,label] of damageLabels.entries()) {
      const input=damage.getByLabel(label,{exact:true});
      assert.equal(await input.inputValue(),"1d6");
      await input.fill((index+2)+"d6");
    }
    await tab("Programs");
    assert.equal(await programDetail.getByLabel("Program class").inputValue(),"Defender");
    await programName.fill("");
    await tab("NET Actions");
    await save();
    assert.equal(await programName.isVisible(),true);
    assert.equal(await page.evaluate(()=>game.settings.get("pneuma-nettools","netActions").find(e=>e.name==="Zap").mechanics.outcomes[0].value),"1d6");
    await programName.fill("Custom defense");
    const checkAutomationLayout=async()=>{
      const label=page.locator(".pnt-gear-enable:visible");
      const [text,checkbox]=await Promise.all([label.locator("span").boundingBox(),
        label.locator('input[type="checkbox"]').boundingBox()]);
      assert.equal(checkbox.x-text.x-text.width,8);
      assert.ok(Math.abs(text.y+text.height/2-checkbox.y-checkbox.height/2)<1);
      assert.equal(await label.evaluate(node=>getComputedStyle(node).whiteSpace),"nowrap");
    };
    await tab("Cyberdecks");
    await page.getByRole("button",{name:"Hummingbird",exact:true}).click();
    await checkAutomationLayout();
    await page.locator('.pnt-reference-fields:visible input[type="number"]').fill("2");
    await tab("Hardware");
    await page.getByRole("button",{name:"Backup Drive",exact:true}).click();
    await checkAutomationLayout();
    await page.locator('.pnt-reference-fields:visible input[type="checkbox"]').uncheck();
    await tab("NET Objects");
    await pairs[0][1].getByLabel("Default DV").fill("11");
    await tab("NET Actions");
    assert.equal(await damage.locator("input").first().inputValue(),"2d6");
    await save();
    await page.waitForFunction(()=>game.settings.get("pneuma-nettools","netActions")
      .find(entry=>entry.name==="Zap")?.mechanics?.outcomes.map(outcome=>outcome.value).join(",")==="2d6,3d6,4d6");
    const reopen=()=>page.evaluate(async()=>{await (await import("/scripts/net-catalog.js")).openNetCatalog("programs");});
    await reopen();
    const gear=await page.evaluate(()=>game.settings.get("pneuma-nettools","deckOptions"));
    assert.equal(gear.hummingbird.value,2);
    assert.equal(gear.backup.enabled,false);
    await tab("NET Objects");
    assert.equal(await pairs[0][1].getByLabel("Default DV").inputValue(),"11");
    await tab("Programs");
    await custom.click();
    assert.equal(await chooseProgramArt.locator("img").getAttribute("src"),"worlds/test/defense.webp");
    await programDetail.getByRole("button",{name:"Restore default artwork"}).click();
    assert.equal(await chooseProgramArt.locator("img").getAttribute("src"),"icons/svg/item-bag.svg");
    await folder("Attacker").getByRole("button",{name:"Nervescrub",exact:true}).click();
    assert.equal(await stockSummary.getByText("GM description",{exact:true}).isVisible(),true);
    assert.match(await stockSummary.locator(".pnt-program-effect").textContent(),/INT, REF, and DEX/);
    assert.equal(await programDetail.locator("input:visible, textarea:visible, select:visible, button:visible").count(),0);
    const programWindow=page.locator(".pnt-reference-settings").filter({has:programDetail});
    await programWindow.getByRole("button",{name:"Add program",exact:true}).click();
    await programDetail.getByLabel("Name",{exact:true}).fill("Custom attack");
    await programDetail.getByLabel("Description",{exact:true}).fill("A test program.");
    await programDetail.getByLabel("Effect type",{exact:true}).selectOption("rezDamage");
    await programDetail.getByRole("button",{name:"Add effect",exact:true}).click();
    await programDetail.getByLabel("Target",{exact:true}).selectOption("ice");
    await programDetail.getByLabel("Amount or dice",{exact:true}).fill("3d6");
    await save();
    const record=await page.evaluate(()=>game.settings.get("pneuma-nettools","programs").find(entry=>entry.name==="Custom attack"));
    assert.equal(record.mechanics.check,"programAttack");
    assert.deepEqual(record.mechanics.outcomes,[{operation:"rezDamage",target:"ice",value:"3d6"}]);
    assert.deepEqual(await page.evaluate(()=>game.settings.get("pneuma-nettools","programs").find(entry=>entry.name==="Nervescrub")),
      {name:"Nervescrub",description:"GM description"});
  } finally {await browser.close();}
});
