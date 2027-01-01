// Set PNEUMA_PLAYWRIGHT_MODULE to an installed Playwright module URL if it is outside this project.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("NETTools dashboard binds scene links and routes runner and spectator actions", async () => {
  const { chromium } = await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const compiled = await readFile(new URL("../dist/scripts/interface.js", import.meta.url), "utf8");
  const sheetEntry = await readFile(new URL("../dist/scripts/architecture-entry.js", import.meta.url), "utf8");
  const channel = process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined);
  const browser = await chromium.launch({ channel, headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("http://nettools.test/**", async route => {
      const path = new URL(route.request().url()).pathname;
      const scripts = {
        "/interface.js": compiled,
        "/jack-initiative.js": await readFile(new URL("../dist/scripts/jack-initiative.js",import.meta.url),"utf8"),
        "/run-channel.js": await readFile(new URL("../dist/scripts/run-channel.js",import.meta.url),"utf8"),
        "/persistence.js": await readFile(new URL("../dist/scripts/persistence.js",import.meta.url),"utf8"),
        "/network.js": await readFile(new URL("../dist/scripts/network.js",import.meta.url),"utf8"),
        "/deck-actions.js":"export const smithyOptions=()=>[];",
        "/native-net.js": await readFile(new URL("../dist/scripts/native-net.js",import.meta.url),"utf8"),
        "/net-roll.js": await readFile(new URL("../dist/scripts/net-roll.js",import.meta.url),"utf8"),
        "/access.js": "export const accessPointData=()=>undefined, accessPointOptions=()=>[], AP_OUT_OF_RANGE='Out of Range', ALLOW_STEALTH_NETRUNNING='allowStealthNetrunning', stealthNetrunningAllowed=()=>settings.allowStealthNetrunning.value; export const entryAllowed=s=>!s.closed, entryBlockReason=()=>undefined, eligibleBody=(b,u)=>b===body && (u===runner || u.isGM), requiresAccessPoint=s=>s.requireAP!==false; export const architectureDiscovered=(s,u)=>u.isGM || !requiresAccessPoint(s) || (s===net && discovered); export const NO_AP_SIGHT=\x27No Line of Sight\x27; export const entryOptions=(b,u)=>!eligibleBody(b,u) ? [] : !requiresAccessPoint(net) ? [{netScene:net}] : (reachable || blockedSight || outOfRange) && discovered ? [{netScene:net,accessPoint:ap,blockedSight,outOfRange}] : [];",
        "/confirmation.js": await readFile(new URL("../dist/scripts/confirmation.js",import.meta.url),"utf8"),
        "/architecture-entry.js": sheetEntry,
        "/settings.js": await readFile(new URL("../dist/scripts/netarch/settings.js",import.meta.url),"utf8"),
        "/constants.js": "export const MODULE_ID = 'pneuma-nettools';",
        "/architecture-editor.js": "export const openArchitectureEditor = async item => { calls.push('edit:'+item.uuid); };",
        "/run.js": [
          "export const setJackInAllowed=async(s,v)=>{s.closed=!v; emitHook('updateScene',s,{'flags.pneuma-nettools.allowJackIn':v});}; export const suggestedNetArchName=s=>s.name+'-NetArch(1)'; export const createNetArch = async (s,name) => { game.items.push(Object.assign(new Item(),{name,uuid:'Item.new',type:'netarch'})); game.scenes.push({...net,id:name,uuid:'Scene.'+name,name,public:false,links:{architectureUuid:'Item.new',meatspaceSceneUuid:s.uuid}}); };",
          "export const linkArchitectureHere = async (s,item)=>{net.links={architectureUuid:item.uuid,meatspaceSceneUuid:s.uuid}; calls.push('link');}; export const setAccessPointRequired=async(s,required)=>{s.requireAP=required; emitHook('updateScene',s,{'flags.pneuma-nettools.requireAccessPoint':required});};",
          "export const missingCards=()=>[], linksFor = s => s.links, runFor = s => s.run, runnersFor = s => s.run ? [s.run,...(s.others??[])] : [], visibleToPlayers = s=>!!s.public, setPlayerVisibility=async(s,v)=>{s.public=v;};",
          "export const availableAccessPoints = (b,u) => b===body && u===runner && reachable ? [{accessPoint:ap,netScene:net}] : [];",
          "export const jackOutReason = () => window.jackOutBlocked ? 'Wait for a turn with an available NET Action.' : ''; export const remainingActions = () => 2, netActionLabel=()=>\x27NET Actions · 2/3 remaining\x27, grantNetActions=async()=>{};",
          "export const deleteNetArch = async (s,uuid) => { if(s.links.architectureUuid!==uuid) throw Error(\x27Wrong architecture\x27); game.scenes.splice(game.scenes.indexOf(s),1); game.items.splice(game.items.findIndex(i=>i.uuid===uuid),1); emitHook(\x27deleteScene\x27,s); };",
          "export const clearLinks = async (s,endRun) => { if (s.run && !endRun) throw Error('Active run'); s.run=null; s.others=[]; s.links=null; calls.push('unlink'); };",
          "export const endRunnerConnection=async()=>{};",
          "export const runCommand = async (s,a,b,p) => { calls.push(a); switch(a) {",
          "case 'join': if(b!==body||(s.requireAP!==false ? p!==ap : p!==undefined)) throw Error('Wrong AP or body'); s.run={userId:game.user.id,bodyUuid:body.uuid,avatarId:'avatar',watchers:[],opened:false}; break;",
          "case 'watch': s.run.watchers.push(game.user.id); break; case 'leaveWatch': s.run.watchers=[]; break;",
          "case 'backdoor': s.run.opened=true; break; case 'out': s.run=null; emitHook('updateScene',s); break; } };",
        ].join("\n"),
        "/net-catalog.js": "export const openNetCatalog = async () => calls.push(\x27catalog\x27);",
      };
      if (path.endsWith(".webp")) return route.fulfill({contentType:"image/webp",body:await readFile(new URL("../dist/assets/archive-background-preview.webp",import.meta.url))});
      if (path in scripts) return route.fulfill({contentType:"application/javascript",body:scripts[path]});
      return route.fulfill({ contentType:"text/html", body:"<!doctype html><html><body></body></html>" });
    });
    await page.goto("http://nettools.test/");
    await page.evaluate(async () => {
      window.calls = [];
      window.reachable = true;
      window.discovered = true;
      window.blockedSight = false;
      window.outOfRange = false;
      const hooks = new Map();
      window.Hooks = { on(name, fn) { hooks.set(name, [...(hooks.get(name) ?? []), fn]); } };
      window.emitHook = (name, ...args) => { for (const fn of hooks.get(name) ?? []) fn(...args); };
      window.gm = {id:"gm",isGM:true};
      window.runner = {id:"runner",character:{id:"a"}};
      window.solo = {id:"solo",character:{id:"b"}};
      class Collection extends Array {
        get contents() { return this; }
        get(id) { return this.find(item => item.id === id); }
      }
      const scene = name => ({
        id:name, uuid:"Scene."+name, name, tokens:new Collection(), run:null, links:null,
        async view() { calls.push("view:"+name); canvas.scene=this; emitHook("canvasReady"); return this; },
      });
      window.meat=scene("Lobby");
      window.net=scene("Host");
      window.body={id:"body",uuid:"Scene.Lobby.Token.body",parent:meat,actorId:"a",actorLink:true,
        actor:{testUserPermission:u=>u===runner || u.isGM},object:{isOwner:true,isVisible:true,control(){calls.push("select:body");}}};
      window.ap={id:"ap",name:"Terminal",parent:meat};
      meat.tokens.push(body,ap);
      net.tokens.push({id:"avatar",name:"Spider",object:{isOwner:true,isVisible:true,control(){calls.push("select:avatar");}}});
      window.Item=class {}; const arch=Object.assign(new Item(),{name:"Office",img:"/office.webp",uuid:"Item.arch",type:"netarch"});
      window.fromUuidSync=uuid=>game.items.find(item=>item.uuid===uuid);window.fromUuid=async uuid=>fromUuidSync(uuid);
      window.game={user:gm,users:new Collection(gm,runner,solo),scenes:new Collection(meat,net),items:[arch],actors:[],
        settings:{register(_ns,key,data){(window.settings ??= {})[key]={...data,value:data.default};},
          registerMenu(_ns,key,data){(window.menus ??= {})[key]=data;}}};
      window.canvas={scene:net,tokens:{controlled:[]}};
      window.ui={notifications:{info(){},error(msg){calls.push("error:"+msg);}}};
      class ApplicationV2 {
        rendered=false;
        element=document.createElement("div");
        constructor(){this.element.id="pneuma-nettools-run";}
        async render(){this._replaceHTML(await this._renderHTML(),this.element);this.rendered=true;document.body.append(this.element);return this;}
        bringToFront(){}
      }
      window.foundry={utils:{flattenObject:obj=>obj,getProperty:(doc,path)=>path.split(".").reduce((obj,key)=>obj?.[key],doc)},applications:{api:{ApplicationV2,DialogV2:{async wait(options){if(options.window.title==="Create NetArch"){
        const form=document.createElement("form");form.id="create-netarch";
        form.append(options.content);
        for(const choice of options.buttons){
          const button=document.createElement("button");button.textContent=choice.label;button.dataset.action=choice.action;
          button.formNoValidate=choice.action==="cancel";form.append(button);
        }
        document.body.append(form);
        return new Promise(resolve=>form.addEventListener("submit",async event=>{
          event.preventDefault();
          const choice=options.buttons.find(button=>button.action===event.submitter.dataset.action);
          const result=await choice.callback?.(event,event.submitter);
          form.remove();resolve(result);
        }));
      }if(options.window.title==="Delete NetArch?"){window.deleteWarning=options.content;return options.buttons[window.confirmDelete ? 1 : 0].action;}const labels=options.buttons.map(b=>b.label).join("/");if(!options.buttons[0].default || labels!=="Cancel/Jack Out and Unlink") throw Error("Wrong confirmation controls");window.unlinkWarning=options.content;return options.buttons[window.confirmUnlink ? 1 : 0].action;},async prompt(options){
        const form=document.createElement("form");form.id="links";
        if (options.content.tagName !== "DIV" || options.content.attributes.length) throw Error("Dialog content must be a bare div");
        form.innerHTML = options.content.innerHTML;
        const save=document.createElement("button");save.textContent=options.ok.label;form.append(save);
        document.body.append(form);
        return new Promise(resolve=>form.addEventListener("submit",async(event)=>{
          event.preventDefault();const result=await options.ok.callback(event,save);form.remove();resolve(result);
        }));
      }}}}};
      const mod=await import("/interface.js"); mod.registerInterface();
      const entry=await import("/architecture-entry.js"); entry.registerArchitectureSheet();
      const controls={tokens:{tools:{}}}; emitHook("getSceneControlButtons",controls);
      window.tool=controls.tokens.tools["pneuma-nettools"];
      tool.onChange();
    });
    await page.addStyleTag({content:await readFile(new URL("../dist/styles/architecture-editor.css",import.meta.url),"utf8")});
    await page.locator("#pneuma-nettools-run").evaluate(el=>el.style.width="500px");
    const click = label => page.getByRole("button",{name:label,exact:true}).click();
    const visible = async label => (await page.getByRole("button",{name:label,exact:true}).count()) > 0;
    assert.equal(await page.evaluate(()=>menus.dashboard.restricted),false);
    const settingsLayout = await page.evaluate(async()=>{
      const {groupNetToolsSettings}=await import("/settings.js");
      const root=document.createElement("section");
      const ns="pneuma-nettools.";
      const menu=(key,attribute="data-key")=>`<div class="form-group"><button ${attribute}="${ns}${key}">${key}</button></div>`;
      const setting=key=>`<div class="form-group"><input name="${ns}${key}"></div>`;
      root.innerHTML=menu("manageTypes","data-submenu")+menu("backgroundMenu")+setting("autoScanner")+
        '<div class="form-group"><select name="pneuma-nettools.revealStyle"><option value="fog">Fog</option><option value="vision">Vision</option></select></div>'+
        setting("visionRadius")+setting("scannerRadius")+setting("showRevealAll")+setting("autoPulse")+setting("pulseCount")+
        setting("pulseDuration")+menu("netCatalogMenu")+menu("dashboard")+
        setting("allowStealthNetrunning");
      const dashboard=root.querySelector("button[data-key$='.dashboard']");
      let opened=false;
      dashboard.addEventListener("click",()=>{opened=true;});
      groupNetToolsSettings(root);
      groupNetToolsSettings(root);
      dashboard.click();
      const radius=root.querySelector("input[name$='.visionRadius']");
      const style=root.querySelector("select");
      const disabled=radius.disabled;
      style.value="vision";style.dispatchEvent(new Event("change"));
      const sections=[...root.querySelectorAll("fieldset")].map(section=>[
        section.querySelector("legend").textContent,
        [...section.querySelectorAll(".form-group > :is(button,input,select)")].map(control=>(control.name || control.dataset.key || control.dataset.submenu).slice(ns.length)),
      ]);
      return {first:root.firstElementChild.firstElementChild===dashboard,opened,disabled,enabled:!radius.disabled,sections};
    });
    assert.deepEqual(settingsLayout,{first:true,opened:true,disabled:true,enabled:true,sections:[
      ["NetRunning",["allowStealthNetrunning","netCatalogMenu","backgroundMenu"]],
      ["Access Points",["manageTypes","revealStyle","visionRadius","scannerRadius","showRevealAll","autoPulse","pulseCount","pulseDuration","autoScanner"]],
    ]});
    const catalog = await page.evaluate(async()=>{
      const entry=menus.netCatalogMenu;
      await new entry.type().render({force:true});
      return [entry.label,entry.restricted,calls.includes("catalog")];
    });
    assert.deepEqual(catalog,["Open NET Catalog",true,true]);
    const list = page.getByRole("group",{name:"Linked NetArchs",exact:true});
    await list.getByText("No NetArchs are linked to this scene.").waitFor();
    await list.getByRole("button",{name:"Link NetArch"}).waitFor();
    await page.evaluate(()=>{canvas.scene=null;emitHook("canvasReady");});
    await list.getByText("Open a scene to see its linked NetArchs.").waitFor();
    await page.evaluate(()=>{game.scenes.viewed=net;emitHook("canvasReady");});
    await list.getByRole("paragraph").filter({hasText:/^Host$/}).waitFor();
    await page.evaluate(()=>{canvas.scene=meat;emitHook("canvasReady");});
    await click("Link NetArch");
    await page.getByLabel("NET Architecture").selectOption("Item.arch");
    await click("Link here");
    await page.waitForFunction(()=>net.links?.architectureUuid==="Item.arch");
    await list.getByRole("listitem",{name:"Office",exact:true}).waitFor();
    await list.getByRole("paragraph").filter({hasText:/^Lobby$/}).waitFor();
    const scenePicker=list.getByRole("combobox",{name:"Meatspace scene"});
    assert.deepEqual(await scenePicker.locator("option").allTextContents(),["Current scene","Lobby"]);
    const requireAP=page.getByLabel("Require AP");
    assert.equal(await requireAP.isChecked(),true);
    const published=page.getByLabel("Allow spectators");
    assert.equal(await published.isChecked(),false);
    await published.check();
    await page.waitForFunction(()=>net.public);
    await page.evaluate(()=>{
      const copy=(id,target)=>({...net,id,uuid:"Scene."+id,name:id,thumb:"/vault.webp",public:false,links:{architectureUuid:"Item."+id,meatspaceSceneUuid:target.uuid}});
      const remote={...meat,id:"Other",uuid:"Scene.Other",name:"Remote"};
      const detached={...net,id:"Detached",uuid:"Scene.Detached",name:"Detached NET",links:null,flags:{"pneuma-nettools":{sourceArchitecture:"Item.old"}}};
      game.scenes.push(remote,detached,copy("Vault",meat),copy("Elsewhere",remote));
      emitHook("updateScene",net);
    });
    assert.equal(await page.getByRole("listitem",{name:"Vault",exact:true}).count(),1);
    const officeArt=list.getByRole("listitem",{name:"Office",exact:true}).locator("img");
    assert.equal(await officeArt.getAttribute("src"),"/office.webp");
    assert.equal(await list.getByRole("listitem",{name:"Vault",exact:true}).locator("img").getAttribute("src"),"/vault.webp");
    await officeArt.evaluate(img=>img.decode());
    const [first,second]=await list.getByRole("listitem").evaluateAll(nodes=>nodes.map(node=>{
      const {x,y,bottom}=node.getBoundingClientRect();return {x,y,bottom};
    }));
    assert.ok(second.x>first.x && second.y===first.y);
    assert.ok((await list.getByRole("button",{name:"Create NetArch"}).boundingBox()).y>=first.bottom);
    assert.equal(await page.getByRole("group",{name:"GM setup"}).count(),0);
    assert.equal(await page.getByRole("listitem",{name:"Elsewhere",exact:true}).count(),0);
    assert.deepEqual(await scenePicker.locator("option").allTextContents(),["Current scene","Lobby","Remote"]);
    await scenePicker.selectOption("Scene.Other");
    await list.getByRole("listitem",{name:"Elsewhere",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>canvas.scene===meat),true);
    await scenePicker.selectOption("");
    await list.getByRole("listitem",{name:"Vault",exact:true}).waitFor();
    await page.evaluate(()=>{game.user=solo;emitHook("canvasReady");});
    assert.equal(await scenePicker.count(),0);
    await page.waitForFunction(()=>!document.querySelector("#pneuma-nettools-run input[type=checkbox]"));
    assert.equal(await page.getByRole("listitem",{name:"Vault",exact:true}).count(),0);
    assert.equal(await visible("Create NetArch"),false);
    const office=page.getByRole("listitem",{name:"Office",exact:true});
    assert.equal(await officeArt.isVisible(),true);
    const rowButton = name=>office.getByRole("button",{name,exact:true});
    assert.equal(await rowButton("Unlink").count(),0);
    assert.equal(await rowButton("View").isDisabled(),true);
    assert.equal(await rowButton("No known Access Point in range.").isDisabled(),true);
    assert.equal(await rowButton("No known Access Point in range. (Stealth)").isDisabled(),true);
    assert.equal(await page.evaluate(()=>canvas.scene===meat && !net.run),true);
    await page.evaluate(()=>{discovered=false;emitHook("updateToken",ap);});
    await office.waitFor({state:"hidden"});
    assert.equal(await published.count(),0);
    await page.evaluate(()=>{game.user=gm;emitHook("canvasReady");});
    await office.getByLabel("Require AP").uncheck();
    await page.waitForFunction(()=>net.requireAP===false);
    assert.equal(await rowButton("Select an eligible runner.").isDisabled(),true);
    await page.evaluate(()=>{canvas.tokens.controlled=[{document:body}];emitHook("controlToken",body);});
    await office.getByLabel("Allow Jack In").uncheck();
    assert.equal(await rowButton("The GM has closed this architecture to Jack In.").isDisabled(),true);
    await office.getByLabel("Allow Jack In").check();
    await rowButton("Jack In").click();
    await page.waitForFunction(()=>net.run?.userId===gm.id);
    await page.evaluate(()=>{net.run=null;canvas.scene=meat;canvas.tokens.controlled=[];});
    await page.evaluate(()=>{game.user=runner;reachable=false;emitHook("canvasReady");});
    await rowButton("Jack In").click();
    await page.waitForFunction(()=>net.run?.userId===runner.id);
    await page.evaluate(()=>{net.run=null;canvas.scene=meat;game.user=gm;emitHook("canvasReady");});
    await office.getByLabel("Require AP").check();
    await page.waitForFunction(()=>net.requireAP===true);
    await page.evaluate(()=>{discovered=true;reachable=true;emitHook("updateToken",ap);});
    await rowButton("Edit").click();
    await page.waitForFunction(()=>calls.includes("edit:Item.arch"));
    const launchers = await page.evaluate(() => {
      const sheet = {item: {...game.items[0], isOwner: true}, isEditable: true};
      const root = document.createElement("div");
      root.innerHTML = '<div class="item-top-pane"></div>';
      const render = app => emitHook("renderCPRItemSheet", app, root);
      render({...sheet, isEditable: false});
      render({...sheet, item: {...sheet.item, type: "weapon"}});
      const skipped = root.querySelectorAll("button").length;
      render(sheet);
      render(sheet);
      root.querySelector("button").click();
      return [skipped, root.querySelectorAll("button").length];
    });
    assert.deepEqual(launchers, [0, 1]);
    await page.waitForFunction(()=>calls.filter(c=>c==="edit:Item.arch").length===2);
    assert.deepEqual(await page.evaluate(()=>Object.keys(menus)),["dashboard","netCatalogMenu"]);

    await page.evaluate(()=>{game.user=runner;canvas.scene=meat;emitHook("canvasReady");});
    assert.deepEqual(await page.evaluate(async()=>{
      const {runnerInterface}=await import("/interface.js");
      reachable=false;
      const [,unavailable]=runnerInterface(body);
      reachable=true;
      const [,available]=runnerInterface(body);
      return [unavailable.label,unavailable.reason,available.reason];
    }),["No known Access Point in range. · Host","No known Access Point in range.",undefined]);
    await page.evaluate(()=>{blockedSight=true;emitHook("updateWall",{parent:meat});});
    assert.equal(await rowButton("No Line of Sight").isDisabled(),true);
    assert.equal(await rowButton("Jack In").count(),0);
    assert.equal(await page.evaluate(async()=>(await import("/interface.js")).runnerInterface(body)[1].reason),"No Line of Sight");
    await page.evaluate(()=>{blockedSight=false;outOfRange=true;emitHook("updateToken",body);});
    assert.equal(await rowButton("Out of Range").isDisabled(),true);
    assert.equal(await rowButton("Out of Range (Stealth)").isDisabled(),true);
    assert.equal(await page.evaluate(async()=>(await import("/interface.js")).runnerInterface(body)[1].label),"Out of Range · Host");
    await page.evaluate(()=>{
      outOfRange=false;
      const setting=settings.allowStealthNetrunning;
      setting.value=false;
      setting.onChange(false);
    });
    await rowButton("Jack In").waitFor();
    assert.equal(await rowButton("Jack In (Stealth)").count(),0);
    assert.equal(await page.evaluate(async()=>(await import("/interface.js")).runnerInterface(body).some(action=>action.label.includes("Stealth"))),false);
    await rowButton("Jack In").click();
    await page.getByText("NET Actions · 2/3 remaining").waitFor();
    assert.equal(await page.evaluate(()=>canvas.scene.id),"Host");
    assert.equal(await page.evaluate(async()=>(await import("/interface.js")).runnerInterface(body)[0].label),"View NetSpace");
    assert.equal(await visible("Configure NET scene links"),false);
    await page.evaluate(()=>{discovered=false;emitHook("updateToken",ap);});
    assert.equal(await page.getByRole("button",{name:"Jack Out",exact:true}).isEnabled(),true);
    await page.evaluate(()=>{discovered=true;emitHook("updateToken",ap);});
    await click("View Meatspace"); await rowButton("View Runner").click();
    assert.equal(await page.evaluate(()=>calls.filter(c=>c==="join").length),3);

    await page.evaluate(()=>{game.user=solo;canvas.scene=meat;emitHook("canvasReady");});
    await page.evaluate(()=>{
      const vault=game.scenes.find(s=>s.name==="Vault");vault.public=true;vault.requireAP=false;emitHook("updateScene",vault);
    });
    assert.equal(await page.getByRole("listitem",{name:"Vault",exact:true}).getByRole("button",{name:"View",exact:true}).isDisabled(),true);
    await rowButton("View").click();
    await page.getByRole("button",{name:"Stop Watching"}).waitFor();
    assert.equal(await visible("Backdoor"),false);
    assert.equal(await visible("Jack Out"),false);
    await click("Stop Watching");
    await page.waitForFunction(()=>canvas.scene.id==="Lobby");
    const returned = await page.evaluate(async()=>{
      const {runCommand}=await import("/run.js");
      const {runnerInterface}=await import("/interface.js");
      const original=net.run;
      const showAs=(user,scene)=>{game.user=user;canvas.scene=scene;emitHook("canvasReady");};
      const updateRun=(run,others=[])=>{net.run=run;net.others=others;emitHook("updateScene",net);};
      const other={...original,userId:"other",bodyUuid:"Scene.Lobby.Token.other"};
      const gmRunner={...other,userId:gm.id};

      showAs(runner,net);
      await runCommand(net,"out");
      const voluntary=canvas.scene.id;

      updateRun(original);
      showAs(runner,meat);
      window.jackOutBlocked=true;
      const [,blockedExit]=runnerInterface(body);
      const unavailable=[blockedExit.label,blockedExit.reason];
      window.jackOutBlocked=false;
      const [meatspaceEntry,exit]=runnerInterface(body);
      const available=[meatspaceEntry.label,exit.label,exit.reason];
      await exit.action();
      const leftFromMeatspace=!net.run && canvas.scene===meat;

      updateRun(original,[other]);
      showAs(runner,net);
      updateRun(other);
      const forced=canvas.scene.id;
      const selected=calls.includes("select:body");

      updateRun({...original,watchers:[solo.id]},[other]);
      showAs(solo,net);
      updateRun({...other,watchers:[solo.id]});
      const onePlayerLeft=canvas.scene.id;
      updateRun({...gmRunner,watchers:[solo.id]});
      const lastPlayerLeft=canvas.scene.id;

      updateRun({...original,watchers:[solo.id]});
      showAs(solo,net);
      updateRun(null);
      const runEnded=canvas.scene.id;

      const elsewhere=game.scenes.find(scene=>scene.id==="Elsewhere");
      updateRun(original);
      showAs(runner,elsewhere);
      updateRun(null);
      const elsewhereAfter=canvas.scene.id;

      updateRun(original);
      return {voluntary,forced,selected,onePlayerLeft,lastPlayerLeft,runEnded,elsewhereAfter,unavailable,available,leftFromMeatspace};
    });
    assert.deepEqual(returned,{voluntary:"Lobby",forced:"Lobby",selected:true,onePlayerLeft:"Host",
      lastPlayerLeft:"Lobby",runEnded:"Lobby",elsewhereAfter:"Elsewhere",
      unavailable:["Jack Out","Wait for a turn with an available NET Action."],available:["View NetSpace","Jack Out",""],leftFromMeatspace:true});
    await page.evaluate(()=>{game.user=runner;canvas.scene=net;emitHook("canvasReady");});
    assert.equal(await visible("Backdoor"),false);
    assert.equal(await page.getByRole("button",{name:"Jack Out",exact:true}).isEnabled(),true);
    await page.evaluate(()=>{net.run=null;canvas.scene=meat;emitHook("canvasReady");});
    await page.evaluate(()=>{window.reachable=false;emitHook("updateToken",body);});
    assert.equal(await rowButton("No known Access Point in range.").isDisabled(),true);
    assert.equal(await rowButton("View").isDisabled(),true);
    await page.evaluate(()=>{window.reachable=true;emitHook("updateToken",body);});
    await rowButton("Jack In").click();
    await page.evaluate(()=>{game.user=gm;canvas.scene=net;emitHook("canvasReady");});
    assert.equal(await rowButton("Unlink").isEnabled(),true);
    await page.evaluate(()=>{net.run.combatId="encounter";net.others=[{avatarId:"second",userId:"second"}];net.tokens.push({id:"second",name:"Ghost"});emitHook("updateScene",net);});
    await page.getByText(/Ghost .*NET Actions/).waitFor();
    await page.getByText(/Spider .*NET Actions/).waitFor();
    for (const label of ["End Run","Backdoor","Grant NET Actions","Jack Out"]) assert.equal(await visible(label),false);
    await page.evaluate(()=>{window.removedArchitecture=game.items.pop();emitHook("deleteItem",removedArchitecture);});
    const orphan = list.getByRole("listitem",{name:"Host",exact:true});
    const unlink = orphan.getByRole("button",{name:"Unlink",exact:true});
    await unlink.click();
    await page.waitForFunction(()=>window.unlinkWarning);
    assert.match(await page.evaluate(()=>unlinkWarning),/jacked in.*jack out.*unlink/i);
    assert.equal(await page.evaluate(()=>!!net.run && net.others.length===1 && !!net.links),true);
    await page.evaluate(()=>{window.confirmUnlink=true;});
    await unlink.click();
    await page.waitForFunction(()=>!net.links && !net.run && !net.others.length);
    await page.waitForFunction(()=>canvas.scene===meat);
    await list.getByRole("listitem",{name:"Vault",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>game.scenes.find(s=>s.name==="Vault").links.meatspaceSceneUuid), "Scene.Lobby");
    await page.evaluate(()=>{game.items.push(removedArchitecture);emitHook("createItem",removedArchitecture);});
    await list.getByRole("button",{name:"Link NetArch"}).click();
    await page.getByLabel("NET Architecture").selectOption("Item.arch");
    await click("Link here");
    await list.getByRole("listitem",{name:"Office",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>canvas.scene===meat),true);
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.startsWith("error:"))),[]);
    await click("Create NetArch");
    const name=page.getByRole("textbox",{name:"NetArch name"});
    await name.waitFor();
    assert.equal(await name.inputValue(),"Lobby-NetArch(1)");
    await click("Cancel");
    await name.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>game.scenes.some(s=>s.name==="Lobby-NetArch(1)")),false);
    await click("Create NetArch");
    await name.fill("Security Vault");
    await click("Create");
    const created=list.getByRole("list",{name:"NetArchs"}).getByRole("listitem",{name:"Security Vault",exact:true});
    await created.getByRole("button",{name:"Edit",exact:true}).waitFor();
    assert.equal(await created.getByLabel("Allow spectators").isChecked(),false);
    const gmButtons=created.locator(".pnt-netarch-gm-actions button");
    assert.deepEqual(await gmButtons.allTextContents(),["Edit","ViewScene","Unlink","Delete"]);
    const positions=await gmButtons.evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().y));
    assert.equal(positions[0],positions[1]);
    assert.equal(positions[2],positions[3]);
    assert.ok(positions[0]<positions[2]);
    await created.getByRole("button",{name:"ViewScene",exact:true}).click();
    await page.waitForFunction(()=>canvas.scene.name==="Security Vault");
    const remove=created.getByRole("button",{name:"Delete",exact:true});
    await remove.click();
    await page.waitForFunction(()=>window.deleteWarning);
    assert.match(await page.evaluate(()=>deleteWarning),/Delete Security Vault and its NET scene/);
    assert.equal(await page.evaluate(()=>game.items.some(i=>i.name==="Security Vault")),true);
    await page.evaluate(()=>{window.confirmDelete=true;});
    await remove.click();
    await created.waitFor({state:"hidden"});
    assert.deepEqual(await page.evaluate(()=>[canvas.scene.id,game.items.some(i=>i.name==="Security Vault"),game.scenes.some(s=>s.name==="Security Vault"),!!net.links]),["Lobby",false,false,true]);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
});


for (const companions of [false,true]) test("NetSpace opens standalone NET actions while Meatspace uses the token HUD ("+
  (companions ? "companion modules" : "bundled styles")+")",async()=>{
  async function companionSource(path) {
    try { return await readFile(new URL(path,import.meta.url),"utf8"); }
    catch (error) { if (error.code!=="ENOENT") throw error; }
  }
  const ts=(await import("typescript")).default;
  const sources=new Map();
  for (const [url,path] of [
    ["/crew-shortcuts.js","../../PneumaCrewTools-v13/src/hud-shortcuts.ts"],
    ["/combat-cards.js","../../PneumaCombatTools-v13/src/scripts/card-structure.ts"],
    ["/combat-hud-rail.js","../../PneumaCombatTools-v13/src/scripts/hud-rail.ts"],
  ]) {
    const source=companions && await companionSource(path);
    if (source) sources.set(url,ts.transpileModule(source,{compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,
    }}).outputText);
  }
  const combatCSS=companions && await readFile(new URL("../../PneumaCombatTools-v13/src/styles/pneuma-combattools.css",import.meta.url),"utf8")
    .catch(error=>{if(error.code!=="ENOENT") throw error;});
  const visualCSS=companions && await readFile(new URL("../../PneumaVisualTools-v13/src/theme-customizer.css",import.meta.url),"utf8")
    .catch(error=>{if(error.code!=="ENOENT") throw error;});
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(6500);
    await page.route("http://net-context.test/**",async route=>{
      const path=new URL(route.request().url()).pathname;
      if (/^\/systems\/cyberpunk-red-core\/icons\/dice\/black\/d6_[1-6]\.svg$/.test(path)) return route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg"/>'});
      if (sources.has(path)) return route.fulfill({contentType:"application/javascript",body:sources.get(path)});
      if (path==="/modules/pneuma-combattools/hud.css" && combatCSS) return route.fulfill({contentType:"text/css",body:combatCSS});
      if (path==="/modules/pneuma-visualtools/theme.css" && visualCSS) return route.fulfill({contentType:"text/css",body:visualCSS});
      const mocks={
        "/systems/cyberpunk-red-core/modules/rolls/cpr-rolls.js":"export const CPRRoll={create(title,formula){return {rollTitle:title,rollCard:'cpr-roll.hbs',formula,mods:[],addMod(mods){this.mods.push(...mods);},async roll(){this.resultTotal=7+this.mods.reduce((sum,mod)=>sum+mod.value,0);},async render(){return '<div class=\"dice-roll\"><div class=\"dice-formula\">'+this.formula+'</div><div class=\"dice-total\">'+this.resultTotal+'</div></div>';}};}};",
        "/systems/cyberpunk-red-core/modules/chat/cpr-chat.js":"export default {RenderRollCard:async roll=>calls.push(['scanner-card',roll.ability,roll.entityData.token])};",
        "/scripts/access.js": (await readFile(new URL("../dist/scripts/access.js",import.meta.url),"utf8"))
          .replace("export function accessPointOptions(body, user)", "function actualAccessPointOptions(body, user)")
          + "\nexport const accessPointOptions=b=>b===window.bodyToken||b===window.secondNPC?[{accessPoint:apToken,netScene:linkedNet,blockedSight:!!window.apBlocked,outOfRange:!!window.apOutOfRange}]:[];",
        "/scripts/black-ice.js":"export const directIceTarget=()=>({});",
        "/scripts/run.js":"export const canDirectIce=()=>true, turnKey=()=>'', missingCards=()=>[], demonStatus=()=>({run:{id:'demon-imp'},remaining:2,turn:''}), demonAction=async(token,a)=>calls.push([token.id,a]), getNetActionReadout=()=>window.actionReadout, getRunActionReadout=(_scene,member)=>game.user.isGM||game.user.id===member.userId?window.actionReadout:undefined, runnersFor=s=>s===window.meat?[]:s?.id==='linked-net'?(window.apMembers??[]):[run], jackOutReason=()=>undefined, programActivationBlock=()=>undefined, endRunnerConnection=async()=>{}, clearLinks=()=>{}, createNetArch=()=>{}, deleteNetArch=()=>{}, linkArchitectureHere=()=>{}, suggestedNetArchName=()=>{}, setAccessPointRequired=()=>{}, setJackInAllowed=()=>{}, setPlayerVisibility=()=>{}, visibleToPlayers=()=>true; export const linksFor=s=>s===window.meat?null:({meatspaceSceneUuid:'Scene.body'}), remainingActions=()=>window.netBudget??2, netActionLabel=()=>\x27NET Actions · 2 remaining\x27, grantNetActions=async()=>{}, runFor=s=>s===window.meat||s?.id==='linked-net'?null:run, runCommand=async(_s,id,body,ap)=>calls.push([id,body?.id,ap?.id]), runActivity=async(_s,a,id)=>calls.push(a.target==='intruder-token'?[id,a]:a), availableAccessPoints=b=>b===window.bodyToken?[{accessPoint:apToken,netScene:linkedNet}]:[];",
        "/scripts/net-session.js":"export const isBolt=item=>/bolt/i.test(item.name), enteredNetFloors=()=>new Set(), revealedNetFloors=()=>new Set(['room']), avatarRoom=()=>room, tokenRoom=(_scene,_token,position)=>_token.floor??(window.dragFloor&&position?.x>=100?dragFloor:room), adjacentRooms=()=>window.nextFloor?[nextFloor]:[], mapFor=s=>s.layout??(s!==window.meat), tokenObject=token=>token.marker, rootObject=token=>token.root, installedPrograms=actor=>actor?.programs??window.testPrograms??[], programProfile=(item,defs)=>defs.find(def=>def.id===item.id), activityActionCost=(_id,item)=>item.id==='worm' ? 3 : 1, controlDeviceUuidSync=(_scene,claim)=>claim.deviceUuid, controlDeviceUuid=async(_scene,claim)=>claim.deviceUuid;",
        "/scripts/deck-actions.js":"export const smithyOptions=()=>[];",
        "/scripts/net-catalog.js":"export const openNetCatalog=async()=>{};",
        "/scripts/reference-settings.js":"export const netDefinitions=type=>type==='programs'?[{id:'shield',name:'Shield',mechanics:{usesPerRun:1}}]:[{id:'backdoor',name:'Backdoor',mechanics:{actionCost:1}},{id:'virus',name:'Virus',mechanics:{actionCost:1}},{id:'cloak',name:'Cloak',mechanics:{actionCost:1}},{id:'activate-program',mechanics:{actionCost:1}},{id:'deactivate-program',mechanics:{actionCost:1}},{id:'zap',name:'Zap',mechanics:{actionCost:1}}];",
        "/scripts/obstacle.js":"export const passwordInfo=()=>null;",
      };
      if(path==="/") return route.fulfill({contentType:"text/html",body:"<canvas id='board' width='400' height='300'></canvas>"});
      if(path in mocks)return route.fulfill({contentType:"application/javascript",body:mocks[path]});
      return route.fulfill({contentType:path.endsWith(".css")?"text/css":"application/javascript",
        body:await readFile(new URL("../dist"+path,import.meta.url))});
    });
    await page.goto("http://net-context.test/");
    await page.evaluate(async()=>{
      const hooks=new Map();
      window.Hooks={on:(name,fn)=>hooks.set(name,fn),once(){}};
      window.emitHook=(name,...args)=>hooks.get(name)?.(...args);
      window.foundry={utils:{getRoute:path=>"/"+path,getProperty:(doc,path)=>path.split(".").reduce((value,key)=>value?.[key],doc)}};
      window.calls=[];
      window.room={id:"room"};
      window.run={userId:"runner",avatarId:"avatar"};
      window.game={user:{id:"runner"},scenes:[]};
      window.canvas={ready:true,scene:{tokens:[],tiles:[{id:"gate",width:400,height:300,x:0,y:0,marker:{kind:"password"}}]},
        canvasCoordinatesFromClient:point=>point,clientCoordinatesFromCanvas:point=>point};
      canvas.scene.flags={"pneuma-nettools":{run:{members:[run]}}};
      foundry.applications={api:{ApplicationV2:class {}}};
      const {registerNetContext,configureNetTokenControls}=await import("/scripts/net-context.js");
      window.addCombatHud=(root,doc)=>{
        const column=document.createElement("div");
        column.className="col right pneuma-combat-column";
        column.dataset.selfCth="";
        column.innerHTML='<button data-self-settings-toggle>Settings</button>';
        root.querySelector(":scope > .col.right").append(column);
        emitHook("pneumaCombatToolsRenderCTH",{object:doc.object},root,{selfCTH:true});
      };
      window.drawHud=(doc,combatFirst=false)=>{
        document.getElementById("token-hud")?.remove();
        const root=document.createElement("div");
        root.id="token-hud";
        root.style.cssText="position:absolute;left:500px;top:25px";
        root.innerHTML='<div class="col left"></div><div class="col right"><button>Native</button></div>';
        document.body.append(root);
        if (combatFirst) addCombatHud(root,doc);
        emitHook("renderTokenHUD",{object:doc.object},root);
        return root;
      };
      canvas.tokens={controlled:[],hud:{bind(token){this.object=token;drawHud(token.document);},render(){drawHud(this.object.document);},
        async close(){this.element?.remove();this.element=undefined;this.object=undefined;}}};
      canvas.activeLayer=canvas.tokens;
      window.attach=(scene,doc,options={})=>{
        doc.parent=scene;
        doc.object={document:doc,isOwner:true,isVisible:true,...options};
        return doc;
      };
      const handlerCalls=[];
      window.CONFIG={Token:{rulerClass:class {
        constructor(token){this.token=token;}
        refresh(data){this.drawn=data;}
      },objectClass:class {
        constructor(scene,id){this.document={parent:scene,id};}
        get isVisible(){return this.nativeVisible??true;}
        _canDrag(){return true;}
        constrainMovementPath(path){return [path,false];}
        createTerrainMovementPath(path){return path;}
        _onClickRight(){handlerCalls.push("combat-down");}
        _onUnclickRight(){handlerCalls.push("combat-up");}
        _onClickRight2(){handlerCalls.push("combat-double");}
      }}};
      configureNetTokenControls();
      const Token=CONFIG.Token.objectClass;
      window.meat={};
      window.rulerHistory=(scene,type,phase)=>{
        const token=new Token(scene,"test");
        token.document.actor={type};
        const data={passedWaypoints:[1,2,3],pendingWaypoints:phase==="moving"?[4]:[],
          plannedMovement:phase==="dragging"?{runner:{waypoints:[4]}}:{}};
        const ruler=new CONFIG.Token.rulerClass(token);
        ruler.refresh(data);
        return [ruler.drawn.passedWaypoints,ruler.drawn.pendingWaypoints,ruler.drawn.plannedMovement,data.passedWaypoints];
      };
      const sneaking=new Token(canvas.scene,"sneaking");
      sneaking.document.flags={"pneuma-nettools":{stealthUserId:"runner"}};
      const runner=game.user;
      window.stealthVisibility=[sneaking.isVisible];
      game.user={id:"watcher"};
      stealthVisibility.push(sneaking.isVisible);
      game.user={id:"gm",isGM:true};
      stealthVisibility.push(sneaking.isVisible);
      game.user=runner;
      window.dragAllowed=[
        new Token(canvas.scene,"avatar")._canDrag(),
        new Token(canvas.scene,"ice")._canDrag(),
        new Token(meat,"avatar")._canDrag(),
      ];
      canvas.scene.grid={isSquare:true,
        getDirectPath:([from,to])=>Array.from({length:(to.x-from.x)/100+1},(_value,i)=>({x:from.x+i*100,y:0})),
        getTopLeftPoint:cell=>cell,
      };
      window.dragFloor={id:"next"};
      const path=[{x:0,y:0},{x:300,y:0}];
      window.dragResults=[new Token(canvas.scene,"avatar"),new Token(canvas.scene,"ice")].map(token=>{
        const [waypoints,limited]=token.constrainMovementPath(path);
        return [waypoints.map(waypoint=>waypoint.x),limited];
      });
      delete window.dragFloor;
      for (const [scene,shiftKey] of [[canvas.scene,false],[canvas.scene,true],[meat,false]]) {
        const token=new Token(scene);
        const event={shiftKey,stopPropagation:()=>handlerCalls.push("net")};
        token._onClickRight(event);token._onUnclickRight(event);token._onClickRight2(event);
      }
      window.handlerCalls=handlerCalls;
      registerNetContext();
    });
    assert.deepEqual(await page.evaluate(()=>handlerCalls),["net","net","net","combat-down","combat-up","combat-double","combat-down","combat-up","combat-double"]);
    assert.deepEqual(await page.evaluate(()=>[
      rulerHistory(canvas.scene,"blackIce","idle"),rulerHistory(canvas.scene,"blackIce","moving"),
      rulerHistory(canvas.scene,"blackIce","dragging"),rulerHistory(canvas.scene,"character","idle"),
      rulerHistory(meat,"blackIce","idle"),
    ]),[
      [[],[],{},[1,2,3]],[[3],[4],{},[1,2,3]],[[3],[],{runner:{waypoints:[4]}},[1,2,3]],
      [[1,2,3],[],{},[1,2,3]],[[1,2,3],[],{},[1,2,3]],
    ]);
    const board=page.locator("#board");
    assert.deepEqual(await page.evaluate(()=>dragAllowed),[true,true,true]);
    assert.deepEqual(await page.evaluate(()=>stealthVisibility),[true,false,true]);
    assert.deepEqual(await page.evaluate(async()=>{
      const original=game.user;
      const scene=canvas.scene;
      const Token=CONFIG.Token.objectClass;
      const avatar=new Token(scene,"avatar"),ice=new Token(scene,"ice");
      ice.document.flags={"pneuma-nettools":{generatedIce:{floorId:"room"}}};
      scene.layout={rooms:[room,{id:"unknown"}]};
      scene.flags["pneuma-nettools"].run.watchers=["viewer"];
      window.PIXI={Filter:class {}};
      game.user={id:"viewer"};
      ice.nativeVisible=false;
      const result=[ice.isVisible,!!ice.detectionFilter];
      ice.document.floor={id:"unknown"};
      ice.nativeVisible=true;
      result.push(ice.isVisible);
      game.user={id:"gm",isGM:true};
      canvas.tokens.controlled=[avatar];
      result.push(ice.isVisible);
      await Promise.resolve();
      canvas.tokens.controlled=[];
      result.push(ice.isVisible);
      delete scene.layout;
      delete window.PIXI;
      game.user=original;
      return result;
    }),[true,true,false,false,true]);
    assert.deepEqual(await page.evaluate(()=>dragResults),[[[0,100],true],[[0,300],false]]);
    const hud=page.locator("#token-hud"), open=()=>hud.getByRole("button",{name:"Interface",exact:true}).click();
    const menu=hud.getByRole("region",{name:"Interface"});
    const netMenu=page.locator("#pnt-net-menu-root > section:visible");
    await page.evaluate(()=>{
      game.user={id:"gm",isGM:true,isActiveGM:true};
      const role={type:"role",system:{rank:4}};
      const actor={items:new Map([["role",role]]),system:{roleInfo:{activeNetRole:"role"}}};
      game.actors=new Map([["guard",actor]]);
      canvas.scene.tokens.push(attach(canvas.scene,{id:"guard",actorId:"guard",name:"Guard",actor},{x:130,y:40,w:50,h:50}));
      canvas.scene.tokens.get=id=>canvas.scene.tokens.find(t=>t.id===id);
    });
    await board.click({button:"right",position:{x:150,y:60}});
    assert.equal(await netMenu.getByText("Mark as NetArch Owner",{exact:true}).count(),0);
    await page.evaluate(()=>{
      canvas.scene.tokens.pop();
      game.user={id:"runner"};
      delete game.actors;
    });
    await page.addStyleTag({content:await readFile(new URL("../dist/styles/architecture-editor.css",import.meta.url),"utf8")});
    if (combatCSS) await page.addStyleTag({url:"/modules/pneuma-combattools/hud.css"});
    if (visualCSS) {
      await page.addStyleTag({url:"/modules/pneuma-visualtools/theme.css"});
      await page.evaluate(()=>{
        const html=document.documentElement;
        html.dataset.pvtCanvas="pneuma-classic";
        for(const [key,value] of Object.entries({"ui-bg":"#090b0d","ui-ink":"#f8f8f8","ui-border":"#544332","ui-field":"#131518",
          "ui-hover":"#423018","classic-accent":"#ff9b32"})) html.style.setProperty("--pvt-"+key,value);
      });
    }
    await board.click({button:"right",position:{x:150,y:60}});
    assert.equal(await hud.count(),0);
    await page.evaluate(()=>drawHud(attach(canvas.scene,{id:"ordinary"})));
    assert.equal(await hud.getByRole("button",{name:"Native",exact:true}).isVisible(),true);
    assert.equal(await hud.getByRole("button",{name:"Interface",exact:true}).count(),0);
    await page.evaluate(()=>{
      window.avatarToken=attach(canvas.scene,{id:"avatar"},{x:10,y:10,w:50,h:50});
      window.passwordToken=attach(canvas.scene,{id:"password-token",name:"Password",marker:{kind:"password"}},
        {x:130,y:40,w:50,h:50});
      canvas.scene.tokens.push(avatarToken,passwordToken);
      document.getElementById("token-hud").remove();
    });
    await board.click({button:"right",position:{x:150,y:60}});
    assert.equal(await hud.count(),0);
    assert.equal(await netMenu.getAttribute("aria-label"),"Password");
    const bounds=await netMenu.boundingBox();
    assert.equal(bounds.x,185,"menu clears the target's 180px right edge by 5px");
    assert.equal(bounds.width,240);
    if (combatCSS) {
      const styles=await netMenu.evaluate(panel=>{
        const native=document.createElement("div");
        native.id="token-hud";
        native.className="placeable-hud";
        const sample=panel.cloneNode(true);
        sample.classList.remove("pnt-interface-menu");
        native.append(sample);
        document.body.append(native);
        const get=menu=>[
          getComputedStyle(menu).backgroundColor,getComputedStyle(menu).borderRadius,
          getComputedStyle(menu).fontSize,getComputedStyle(menu).padding,
          getComputedStyle(menu.querySelector(".combat-heading")).borderBottomColor,
          getComputedStyle(menu.querySelector("button")).height,
        ];
        const result=[get(panel),get(sample)];
        native.remove();
        return result;
      });
      assert.deepEqual(styles[0],styles[1],"NET and the Combat Tools flyout use the same computed styles");
    }
    assert.equal(await netMenu.getByRole("button",{name:"Zap",exact:true}).count(),0);
    assert.equal(await netMenu.getByRole("button",{name:"Jack Out",exact:true}).count(),0);
    await netMenu.getByRole("button",{name:"Backdoor",exact:true}).click();
    assert.equal(await page.evaluate(()=>calls.at(-1).target),"password-token");
    await page.evaluate(()=>{game.user={id:"gm",isGM:true,isActiveGM:true};canvas.tokens.controlled=[];});
    await board.click({button:"right",position:{x:150,y:60}});
    assert.equal(await netMenu.count(),0,"GM cannot act for an unselected player");
    await page.evaluate(()=>{canvas.tokens.controlled=[avatarToken.object];});
    await board.click({button:"right",position:{x:150,y:60}});
    await netMenu.getByRole("button",{name:"Backdoor",exact:true}).click({timeout:2500});
    assert.equal(await page.evaluate(()=>calls.at(-1).target),"password-token");
    await page.evaluate(()=>{game.user={id:"runner"};canvas.tokens.controlled=[];});
    await page.setViewportSize({width:420,height:420});
    await page.evaluate(()=>{passwordToken.object.x=340;});
    await board.click({button:"right",position:{x:350,y:60}});
    const edge=await netMenu.boundingBox();
    assert.equal(edge.x+edge.width,335,"when the right edge is blocked the menu clears the token on the left");
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(()=>canvas.scene.tokens.push(attach(canvas.scene,{id:"root",name:"Root",root:{kind:"root",floorId:room.id}},
      {x:180,y:40,w:50,h:50})));
    await board.click({button:"right",position:{x:200,y:60}});
    await netMenu.getByRole("button",{name:"Virus",exact:true}).click();
    assert.equal(await page.evaluate(()=>calls.at(-1).target),"root");
    await page.evaluate(()=>{
      window.nextFloor={id:"next"};
      window.testPrograms=[
        {id:"shield",name:"Shield",system:{class:"defender",isRezzed:false}},
        {id:"flak",name:"Flak",system:{class:"defender",isRezzed:true}},
        {id:"worm",name:"Worm",system:{class:"booster",isRezzed:false}},
      ];
    });
    const category=name=>page.getByRole("group",{name:"NET action categories"}).getByRole("button",{name,exact:true});
    await page.evaluate(()=>{game.user={id:"gm",isGM:true,isActiveGM:true};canvas.tokens.controlled=[];});
    await board.click({button:"right",position:{x:20,y:20}});
    assert.deepEqual(await page.getByRole("group",{name:"NET action categories"}).getByRole("button").evaluateAll(
      buttons=>buttons.map(button=>button.getAttribute("aria-label"))),["Rez Programs","NET Actions","Movement"]);
    assert.equal(await category("Rez Programs").getAttribute("aria-expanded"),"true");
    await category("Movement").click();
    assert.equal(await netMenu.getByRole("button",{name:"Move to floor",exact:true}).isEnabled(),true);
    await category("Rez Programs").click();
    assert.equal(await netMenu.getByRole("button",{name:"Rez Shield",exact:true}).isEnabled(),true);
    await category("NET Actions").click();
    assert.equal(await netMenu.getByRole("button",{name:"End Run",exact:true}).isVisible(),true);
    await netMenu.getByRole("button",{name:"Cloak",exact:true}).click();
    assert.equal(await page.evaluate(()=>calls.at(-1).id),"cloak");
    await page.evaluate(()=>{game.user={id:"runner"};});
    await board.click({button:"right",position:{x:20,y:20}});
    assert.equal(await category("Rez Programs").getAttribute("aria-expanded"),"true");
    assert.equal(await netMenu.getByRole("button",{name:"Cloak",exact:true}).count(),0);
    assert.equal(await netMenu.getByRole("button",{name:"Jack Out",exact:true}).count(),0);
    assert.equal(await category("Rez Programs").locator(".pnt-rez-glyph").count(),1);
    assert.deepEqual(await netMenu.getByRole("button").allTextContents(),["Rez Shield","Derez Flak","Rez Worm"]);
    assert.equal(await netMenu.getByRole("button",{name:"Rez Shield"}).isEnabled(),true);
    await page.evaluate(async withCombat=>{
      if (withCombat) {
        const {hudRailRows}=await import("/combat-hud-rail.js");
        game.modules=new Map([["pneuma-combattools",{active:true,api:{hudRailRows,hudScale:()=>1.25}}]]);
      }
      const root=drawHud(avatarToken);
      root.style.cssText="position:fixed;left:10px;top:10px;width:50px;height:50px;pointer-events:none;scale:1.5;transform-origin:top left";
      const column=root.querySelector(".col.right");
      column.style.cssText="position:absolute;left:60px;top:8px;width:40px;display:flex;flex-direction:column;gap:7px";
      column.innerHTML='<button class="control-icon"><i>Native</i></button><button class="control-icon">Other</button><button class="control-icon">Third</button>';
      for(const [index,button] of [...column.children].entries()) {
        button.style.cssText="display:block;box-sizing:border-box;margin:0;width:"+(38+index)+"px;height:"+(36+index*4)+"px";
        if (index===2) button.style.marginBlockStart="5px";
      }
      if (withCombat) {
        const wrapped=column.children[1];
        const wrapper=document.createElement("div");
        wrapped.before(wrapper);
        wrapper.append(wrapped);
      }
      column.querySelector("i").style.fontSize="18px";
      canvas.tokens.hud.object=avatarToken.object;
      canvas.tokens.hud.element=root;
    },sources.has("/combat-hud-rail.js"));
    await page.waitForFunction(()=>document.getElementById("pnt-net-menu-root")?.getBoundingClientRect().left===165);
    assert.equal(await hud.getByRole("button",{name:"Native",exact:true}).isVisible(),true);
    assert.equal(await hud.getByRole("button",{name:"Interface",exact:true}).count(),0);
    const nativeButtons=hud.locator(".col.right .control-icon");
    for (const [index,name] of ["Rez Programs","NET Actions","Movement"].entries()) {
      const nativeButton=await nativeButtons.nth(index).boundingBox();
      const netButton=await category(name).boundingBox();
      for (const key of ["width","height","y"]) assert.ok(Math.abs(nativeButton[key]-netButton[key])<0.1,`${name} ${key} matches native row`);
    }
    const railIcon=category("Rez Programs").locator("i");
    assert.equal(await railIcon.evaluate(icon=>getComputedStyle(icon).fontSize),"20px");
    assert.equal(await category("Movement").locator(".fa-diagram-project").count(),1);
    for (const icon of await page.locator("#pnt-net-menu-root .pnt-net-categories > button > i").all()) {
      assert.ok(await icon.evaluate(glyph=>{
        const box=glyph.getBoundingClientRect(), button=glyph.parentElement.getBoundingClientRect();
        return Math.min(box.left-button.left,button.right-box.right,box.top-button.top,button.bottom-box.bottom)>=4;
      }));
    }
    if (combatCSS) {
      await page.evaluate(()=>document.documentElement.style.setProperty("--font-size-16","14px"));
      assert.equal(await railIcon.evaluate(icon=>getComputedStyle(icon).fontSize),"17.5px");
      await page.evaluate(()=>document.documentElement.style.removeProperty("--font-size-16"));
    }
    await page.evaluate(()=>{game.modules?.delete("pneuma-combattools");});
    await page.keyboard.press("Escape");
    assert.equal(await netMenu.count(),0);
    await page.evaluate(()=>{run.session={used:{shield:1,worm:1}};});
    await board.click({button:"right",position:{x:250,y:60}});
    assert.equal(await category("Rez Programs").getAttribute("aria-expanded"),"true");
    assert.equal(await netMenu.getByRole("button",{name:"Rez Shield"}).isDisabled(),true);
    assert.equal(await netMenu.getByRole("button",{name:"Rez Shield"}).getAttribute("title"),"Already rezzed this run.");
    assert.equal(await netMenu.getByRole("button",{name:"Rez Worm"}).isDisabled(),true,"the program costs more than the two available actions");
    await page.evaluate(()=>{window.netBudget=0;});
    await category("Movement").click();
    assert.equal(await netMenu.getByRole("button",{name:"Jack Out",exact:true}).isEnabled(),true);
    assert.equal(await netMenu.getByRole("button",{name:"Unsafe Jack Out",exact:true}).isEnabled(),true);
    await page.evaluate(()=>{window.netBudget=2;});
    assert.equal(await netMenu.getByRole("button",{name:"Backdoor",exact:true}).count(),0);
    await netMenu.getByRole("button",{name:"Move to floor",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{id:"move",target:"next"});
    await page.evaluate(()=>{
      window.previousUser=game.user;
      game.user={id:"gm",isGM:true};
      const scene=canvas.scene;
      const system="cyberpunk-red-core";
      const intruder={id:"intruder",avatarId:"intruder-token",userId:"intruding-player",resident:true,bodyUuid:"Scene.net.Token.intruder-token"};
      const program={uuid:"Actor.intruder.Item.wisp",name:"Wisp",system:{class:"blackice",isRezzed:true},
        flags:{[system]:{biTokenId:"wisp-token"}}};
      const deck={id:"intruder-deck",getInstalledItems:()=>[program]};
      scene.flags["pneuma-nettools"].run.members.push(intruder);
      const runner=attach(scene,{id:intruder.avatarId,uuid:intruder.bodyUuid,name:"Intruder",
        actor:{getEquippedCyberdeck:()=>deck,programs:[program,
          {id:"enemy-armor",name:"Armor",system:{class:"defender",isRezzed:true}},
          {id:"enemy-shield",name:"Shield",system:{class:"defender",isRezzed:true}},
          {id:"enemy-worm",name:"Worm",system:{class:"booster",isRezzed:false}},
        ]}},{x:310,y:200,w:40,h:40});
      const wisp=attach(scene,{id:"wisp-token",name:"Wisp",actor:{type:"blackIce",system:{stats:{rez:{value:10}}}},
        flags:{[system]:{netrunnerTokenId:runner.id,sourceCyberdeckId:deck.id,programUUID:program.uuid}}},{x:310,y:200,w:40,h:40});
      scene.tokens.push(runner,wisp);
      canvas.tokens.hover=runner.object;
      canvas.tokens.controlled=[avatarToken.object];
      run.id="defender";
      window.testPrograms.push(
        {id:"hellbolt",name:"Hellbolt",system:{class:"antipersonnelattacker",isRezzed:false}},
        {id:"sword",name:"Sword",system:{class:"antiprogramattacker",isRezzed:false}},
        {id:"raven",name:"Raven",system:{class:"blackice",isRezzed:false}},
      );
    });
    await board.click({button:"right",position:{x:330,y:220}});
    assert.equal(await netMenu.getAttribute("aria-label"),"Intruder");
    const runnerActions=netMenu.locator(":scope > ul");
    const wispActions=netMenu.getByRole("region",{name:"Wisp",exact:true});
    assert.deepEqual(await runnerActions.getByRole("button").allTextContents(),["Zap","Attack with Hellbolt","Sword","Sword - Armor","Sword - Shield"]);
    assert.deepEqual(await wispActions.getByRole("button").allTextContents(),["Zap","Sword"]);
    await runnerActions.getByRole("button",{name:"Zap",exact:true}).click({timeout:2000});
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["defender",{id:"zap",target:"intruder-token",program:undefined}]);
    await board.click({button:"right",position:{x:330,y:220}});
    await netMenu.getByRole("button",{name:"Attack with Hellbolt",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["defender",{id:"activate-program",target:"intruder-token",program:"hellbolt"}]);
    await board.click({button:"right",position:{x:330,y:220}});
    await runnerActions.getByRole("button",{name:"Sword - Shield",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["defender",{id:"activate-program",target:"intruder-token",program:"sword",targetProgram:"enemy-shield"}]);
    await page.evaluate(()=>{
      foundry.applications.api.DialogV2={async wait({content,buttons}){
        content.querySelector("select").value="enemy-armor";
        return buttons.find(button=>button.action==="attack").callback();
      }};
    });
    await board.click({button:"right",position:{x:330,y:220}});
    await runnerActions.getByRole("button",{name:"Sword",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["defender",{id:"activate-program",target:"intruder-token",program:"sword",targetProgram:"enemy-armor"}]);
    await board.click({button:"right",position:{x:330,y:220}});
    await wispActions.getByRole("button",{name:"Zap",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{id:"zap",target:"wisp-token",program:undefined});
    await page.evaluate(()=>{canvas.scene.tokens.get("wisp-token").floor={id:"other-floor"};});
    await board.click({button:"right",position:{x:330,y:220}});
    assert.equal(await wispActions.count(),0);
    await page.keyboard.press("Escape");
    await page.evaluate(()=>{delete canvas.scene.tokens.get("wisp-token").floor;});
    await page.evaluate(()=>{canvas.tokens.hover=canvas.scene.tokens.get("wisp-token").object;});
    await board.click({button:"right",position:{x:330,y:220}});
    assert.equal(await netMenu.getAttribute("aria-label"),"Wisp");
    assert.deepEqual(await netMenu.getByRole("button").allTextContents(),["Zap","Sword"]);
    await netMenu.getByRole("button",{name:"Sword",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{id:"activate-program",target:"wisp-token",program:"sword"});
    await board.click({button:"right",position:{x:20,y:20}});
    await category("NET Actions").click();
    await netMenu.getByRole("button",{name:"Rez Raven (Lying in Wait)",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{id:"activate-program",target:undefined,program:"raven"});
    await page.evaluate(()=>{
      game.user=previousUser;
      canvas.scene.tokens.splice(-2);
      delete canvas.tokens.hover;
      delete foundry.applications.api.DialogV2;
      canvas.tokens.controlled=[];
      delete run.id;
      canvas.scene.flags["pneuma-nettools"].run.members.pop();
      window.testPrograms.splice(-3);
    });
    await page.evaluate(()=>{
      window.previousUser=game.user;
      game.user={id:"gm",isGM:true};
      avatarToken.name="Callie";
      const imp=attach(canvas.scene,{id:"imp",name:"Imp",actor:{type:"demon"}},{x:310,y:200,w:40,h:40});
      const node=attach(canvas.scene,{id:"node",name:"Camera",marker:{kind:"controlnode"}},{x:200,y:200,w:40,h:40});
      canvas.scene.tokens.push(imp,node);
      canvas.tokens.controlled=[imp.object];
    });
    await board.click({button:"right",position:{x:330,y:220}});
    await netMenu.getByRole("button",{name:/^Zap . Callie$/}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["imp",{id:"zap",target:"avatar"}]);
    await board.click({button:"right",position:{x:220,y:220}});
    await netMenu.getByRole("button",{name:/Imp .*Control$/}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["imp",{id:"control",target:"node"}]);
    await page.evaluate(()=>{
      game.user=previousUser;
      canvas.scene.tokens.splice(-2);
      canvas.tokens.controlled=[];
    });
    await page.evaluate(()=>drawHud(avatarToken,true));
    assert.equal(await hud.locator(".pnt-interface-menu").count(),0);
    await page.evaluate(()=>{
      window.meat={id:"body",uuid:"Scene.body",tokens:[],async view(){canvas.scene=this;}};
      const deck={id:"deck",type:"cyberdeck",system:{equipped:"equipped"},
        createRoll(type,_actor,options){
          calls.push([type,options.interfaceAbility]);
          return {ability:options.interfaceAbility,luck:0,resultTotal:8,handleRollDialog:async()=>true,roll:async()=>{}};
        },
        confirmRoll:async roll=>roll};
      const items=[deck];
      items.get=()=>({type:"role",system:{rank:4}});
      window.bodyToken=attach(meat,{id:"runner-body",uuid:"Scene.body.Token.runner-body",
        actor:{id:"runner-actor",uuid:"Actor.runner-actor",isOwner:true,testUserPermission:()=>true,
          getEquippedCyberdeck:()=>deck,system:{roleInfo:{activeNetRole:"role"}},items}});
      window.apToken=attach(meat,{id:"ap",hidden:true,name:"GM-only name",texture:{},
        flags:{"pneuma-nettools":{accessPoint:true,discovery:{revealed:true,users:["runner"]}}}},
        {isOwner:false,isVisible:false,w:80,h:40,center:{x:100,y:70}});
      meat.tokens.push(bodyToken,apToken);
      const net=(id,name,requireAccessPoint=false)=>({id,name,flags:{"pneuma-nettools":{requireAccessPoint,
        links:{architectureUuid:"Item."+id,meatspaceSceneUuid:meat.uuid}}}});
      window.linkedNet=net("linked-net","Office");
      linkedNet.view=async()=>{calls.push("view-net");canvas.scene=linkedNet;};
      const warehouse=net("other-net","Warehouse");
      warehouse.view=async()=>{calls.push("view-warehouse");canvas.scene=warehouse;};
      game.scenes=[meat,linkedNet,warehouse,net("secret","Secret",true)];
      game.scenes.contents=game.scenes;
      canvas.scene=meat;
      drawHud(bodyToken);
    });
    const fallback=hud.locator(":scope > .col.right > .pnt-interface-column");
    const combatInterface=hud.locator("[data-self-cth] > .pnt-interface-control + [data-self-settings-toggle]");
    assert.equal(await fallback.getByRole("button",{name:"Interface",exact:true}).count(),1);
    const interfaceIcon=hud.locator(".pnt-interface-control > .control-icon > svg");
    assert.equal(await interfaceIcon.evaluate(icon=>getComputedStyle(icon).color),"rgb(100, 241, 223)");
    await page.evaluate(()=>document.documentElement.style.setProperty("--pneuma-nettools-hud-icon-color","#123456"));
    assert.equal(await interfaceIcon.evaluate(icon=>getComputedStyle(icon).color),"rgb(18, 52, 86)");
    await page.evaluate(()=>addCombatHud(document.getElementById("token-hud"),bodyToken));
    assert.equal(await combatInterface.count(),1);
    assert.equal(await fallback.count(),0);
    await page.evaluate(()=>drawHud(bodyToken,true));
    assert.equal(await combatInterface.count(),1);
    assert.equal(await fallback.count(),0);
    assert.equal(await hud.getByRole("button",{name:"Interface",exact:true}).count(),1);
    await open();
    assert.equal(await menu.getByRole("button",{name:"Jack In to Office",exact:true}).locator("i")
      .evaluate(icon=>getComputedStyle(icon).color),"rgb(18, 52, 86)");
    await page.evaluate(()=>document.documentElement.style.removeProperty("--pneuma-nettools-hud-icon-color"));
    assert.deepEqual(await menu.getByRole("button").allTextContents(),
      ["Scanner","Jack In to Office","Jack In (Stealth) to Office","Jack In to Warehouse","Jack In (Stealth) to Warehouse"]);
    await menu.getByRole("button",{name:"Scanner",exact:true}).click();
    await page.waitForFunction(()=>calls.some(call=>Array.isArray(call)&&call[0]==="scanner-card"));
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["interfaceAbility","scanner"],["scanner-card","scanner","runner-body"]]);
    await menu.getByRole("button",{name:"Jack In (Stealth) to Warehouse",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["joinStealth","runner-body",undefined],"view-warehouse"]);
    await page.evaluate(()=>{canvas.scene=meat;drawHud(bodyToken,true);});
    await open();
    await menu.getByRole("button",{name:"Jack In to Warehouse",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["join","runner-body",undefined],"view-warehouse"]);
    await page.evaluate(()=>{
      canvas.scene=meat;
      window.apMembers=[{id:"body-run",userId:"runner",bodyUuid:bodyToken.uuid}];
      drawHud(bodyToken,true);
    });
    await open();
    await menu.getByRole("button",{name:"Jack Out",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["out","runner-body",undefined]);
    await page.evaluate(()=>{
      window.playerUser=game.user;
      game.user={id:"gm",isGM:true};
      bodyToken.object.controlled=true;
      canvas.tokens.controlled=[bodyToken.object];
      drawHud(bodyToken,true);
    });
    await open();
    await menu.getByRole("button",{name:"Jack Out",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["safeOut","runner-body",undefined]);
    await page.evaluate(()=>{game.user=playerUser;bodyToken.object.controlled=false;canvas.tokens.controlled=[];});
    // GM right-clicks an owned AP while a different NPC is already connected.
    await page.evaluate(()=>{
      canvas.scene=meat;
      window.originalUser=game.user;
      game.user={id:"gm",isGM:true};
      window.apMembers=[{userId:"gm",bodyUuid:bodyToken.uuid}];
      window.secondNPC=attach(meat,{id:"second",uuid:"Scene.body.Token.second",actorId:"npc2",actor:{id:"npc2"}});
      meat.tokens.push(secondNPC);
      canvas.tokens.controlled=[secondNPC.object];
      const point=new CONFIG.Token.objectClass(meat,"ap");
      point.document=apToken;
      point.isOwner=true;
      const event={stopPropagation(){}};
      point._onClickRight(event);
      point._onUnclickRight(event);
      if (canvas.tokens.hud.object!==point) throw Error("GM AP HUD did not bind directly");
    });
    await open();
    await menu.getByRole("button",{name:"Jack In",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["join","second","ap"],"view-net"]);
    assert.deepEqual(await page.evaluate(async()=>{
      const {accessPointInterface}=await import("/scripts/interface.js");
      canvas.scene=meat;
      canvas.tokens.controlled=[bodyToken.object];
      const blocked=accessPointInterface(apToken,game.user)[0].reason;
      canvas.tokens.controlled=[];
      await accessPointInterface(apToken,game.user)[1].action();
      return [blocked,calls.at(-2)];
    }),["The selected runner is already jacked in.",["joinStealth","second","ap"]]);
    await page.evaluate(()=>{
      game.user=originalUser;
      meat.tokens.pop();
      delete window.secondNPC;
      delete window.apMembers;
      canvas.scene=meat;
      window.apBlocked=true;
    });
    await board.click({button:"right",position:{x:92,y:62}});
    const apInterface=hud.locator(":scope > .col.right > .pnt-interface-control");
    assert.equal(await fallback.count(),0);
    assert.equal(await apInterface.getByRole("button",{name:"Interface",exact:true}).count(),1);
    await page.evaluate(()=>addCombatHud(document.getElementById("token-hud"),apToken));
    assert.equal(await apInterface.count(),1);
    assert.equal(await combatInterface.count(),0);
    await page.evaluate(()=>drawHud(apToken,true));
    assert.equal(await apInterface.count(),1);
    assert.equal(await fallback.count(),0);
    await open();
    const blocked=menu.getByRole("button",{name:"No Line of Sight",exact:true});
    assert.equal(await blocked.isDisabled(),true);
    assert.equal(await blocked.locator("span").evaluate(label=>getComputedStyle(label).whiteSpace),"normal");
    assert.equal(await menu.getByRole("button",{name:"No Line of Sight (Stealth)",exact:true}).isDisabled(),true);
    assert.equal(await menu.getByRole("button",{name:"Jack In",exact:true}).count(),0);
    await page.evaluate(()=>{window.apBlocked=false;window.apOutOfRange=true;});
    await board.click({button:"right",position:{x:92,y:62}});
    await open();
    const outOfRange=menu.getByRole("button",{name:"Out of Range",exact:true});
    assert.equal(await outOfRange.isDisabled(),true);
    assert.equal(await outOfRange.evaluate(button=>getComputedStyle(button).opacity),"0.5");
    await page.evaluate(()=>{window.apOutOfRange=false;});
    assert.deepEqual(await page.evaluate(async()=>{
      const {accessPointInterface}=await import("/scripts/interface.js");
      canvas.tokens.controlled=[{document:{parent:meat,id:"unavailable",flags:{}}}];
      const {label,reason}=accessPointInterface(apToken,game.user)[0];
      canvas.tokens.controlled=[];
      return [label,reason];
    }),["Select a runner you control.","Select a runner you control."]);
    await board.click({button:"right",position:{x:92,y:62}});
    await open();
    await menu.getByRole("button",{name:"Jack In",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["join","runner-body","ap"],"view-net"]);
    await page.evaluate(async(hasCrew)=>{
      const hud=document.createElement("div");
      hud.id="pneuma-crewtools-calendar";
      document.body.append(hud);
      const monitor=document.createElement("button");
      monitor.id="pneuma-biomon-shortcut";
      const api=hasCrew ? (await import("/crew-shortcuts.js")).hudShortcuts : {
        version:1, register(id,button,options) {
          button.dataset.owner=id;
          if (options?.after && options.after!=="pneuma-combattools") throw Error("Wrong shortcut anchor");
          let slot=hud.querySelector(".pneuma-external-shortcut");
          if (!slot) {slot=document.createElement("div");slot.className="pneuma-external-shortcut";hud.append(slot);}
          slot.append(button);
        },
        unregister(id) {hud.querySelector('[data-owner="'+id+'"]')?.remove();}
      };
      game.modules=new Map([["pneuma-crewtools",{active:true,api:{hudShortcuts:api}}]]);
      window.hudShortcuts=api;
      window.monitorShortcut=monitor;
      if (!hasCrew) api.register("pneuma-combattools",monitor);
      linkedNet.id="net";
      linkedNet.tokens=new Map();
      linkedNet.flags={"pneuma-nettools":{links:{architectureUuid:"Item.arch",meatspaceSceneUuid:meat.uuid}}};
      run.bodyUuid=bodyToken.uuid;
      meat.tokens.get=id=>meat.tokens.find(token=>token.id===id);
      game.scenes=[meat,linkedNet];
      const {registerNetHud}=await import("/scripts/net-hud.js");
      const on=Hooks.on;
      window.sceneListeners=[];
      Hooks.on=(key,fn)=>{
        if (key==="updateScene") sceneListeners.push(fn);
        return on(key,fn);
      };
      registerNetHud();
      Hooks.on=on;
      emitHook("updateScene");
      if (hasCrew) {
        if (hud.querySelectorAll(".pnt-net-hud-toggle").length!==1) throw Error("Missing unanchored NET shortcut");
        api.register("pneuma-combattools",monitor);
      }
    },sources.has("/crew-shortcuts.js"));
    const panelToggle=page.locator(".pnt-net-hud-toggle");
    const actionHud=page.locator("#pnt-net-action-hud");
    const toMeat=actionHud.getByRole("button",{name:"MeatSpace",exact:true});
    const toNet=actionHud.getByRole("button",{name:"NetSpace",exact:true});
    const waitForCrewDock=()=>page.waitForFunction(()=>{
      const hud=document.getElementById("pneuma-crewtools-calendar")?.getBoundingClientRect();
      const panel=document.getElementById("pnt-net-action-hud")?.getBoundingClientRect();
      if (!hud || !panel) return false;
      const shared=game.modules.get("pneuma-crewtools").api.hudShortcuts.getPopupPosition?.();
      const right=document.querySelector("#scene-controls, #controls")?.getBoundingClientRect().right ?? 0;
      const expected=shared ?? {left:Math.max(hud.left,right+8),top:hud.bottom+8};
      return Math.abs(panel.left-expected.left)<1 && Math.abs(panel.top-expected.top)<1;
    });
    assert.equal(await page.locator("#pneuma-biomon-shortcut + .pnt-net-hud-toggle").count(),1);
    assert.equal(await panelToggle.evaluate(el=>getComputedStyle(el).borderTopWidth),"0px");
    assert.equal(await panelToggle.evaluate(el=>getComputedStyle(el).boxShadow),"none");
    if (sources.has("/crew-shortcuts.js")) {
      await page.evaluate(()=>hudShortcuts.unregister("pneuma-combattools"));
      assert.equal(await page.locator('[data-shortcut-owner="pneuma-nettools"] > .pnt-net-hud-toggle').count(),1);
      await page.evaluate(()=>hudShortcuts.register("pneuma-combattools",monitorShortcut));
      assert.equal(await page.locator('[data-shortcut-owner="pneuma-combattools"] #pneuma-biomon-shortcut + .pnt-net-hud-toggle').count(),1);
    }
    await panelToggle.click();
    await toMeat.waitFor();
    assert.equal(await panelToggle.getAttribute("aria-expanded"),"true");
    assert.equal(await panelToggle.locator(".fa-network-wired").count(),1);
    assert.equal(await toMeat.locator(".fa-person").count(),1);
    for (const control of [toMeat,actionHud.locator(".pnt-music-toggle")]) {
      assert.equal(await control.textContent(),"");
      const style=await control.evaluate(el=>{
        const {backgroundColor,borderTopWidth,boxShadow}=getComputedStyle(el);
        return {backgroundColor,borderTopWidth,boxShadow};
      });
      assert.deepEqual(style,{backgroundColor:"rgba(0, 0, 0, 0)",borderTopWidth:"0px",boxShadow:"none"});
    }
    assert.equal(await page.evaluate(()=>canvas.scene===linkedNet),true,"the HUD icon only opens the panel");
    await panelToggle.click();
    await actionHud.waitFor({state:"detached"});
    assert.equal(await panelToggle.getAttribute("aria-expanded"),"false");
    await panelToggle.click();
    await toMeat.click({position:{x:4,y:4}});
    await toNet.waitFor();
    assert.equal(await toNet.locator(".fa-network-wired").count(),1);
    assert.equal(await panelToggle.locator(".fa-network-wired").count(),1);
    await page.evaluate(()=>{
      apToken.flags["pneuma-nettools"].netarch="Item.arch";
      emitHook("updateToken",apToken,{"flags.pneuma-nettools.discovery":{revealed:true}});
    });
    await toNet.click({timeout:3000});
    await toMeat.waitFor();
    assert.equal(await page.evaluate(()=>canvas.scene===linkedNet),true);
    await page.evaluate(()=>{
      linkedNet.tokens.set(run.avatarId,avatarToken);
      window.actionReadout={value:"2 / 3",description:"2 of 3 NET Actions remain"};
      const monitor=document.createElement("section");
      monitor.id="pneuma-eye-hud";
      monitor.style.cssText="position:fixed;left:140px;top:35px;width:250px;height:50px;";
      document.body.append(monitor);
      emitHook("updateCombat");
    });
    await actionHud.waitFor();
    await page.waitForFunction(()=>document.querySelector("#pnt-net-action-hud output")?.value==="2 / 3");
    assert.equal(await actionHud.locator("output").textContent(),"2 / 3");
    await waitForCrewDock();
    await page.evaluate(()=>{
      const network={publicName:"Data Inc",welcome:"  <test>\n   |  |"};
      window.fromUuidSync=uuid=>uuid==="Item.arch" ? {img:"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",flags:{"pneuma-nettools":{architecture:{network}}}} : null;
      network.playlistId="music";
      linkedNet.flags["pneuma-nettools"].run={members:[run],watchers:["spectator"]};
      const prefs=new Map();
      game.settings={get:()=>prefs.get(game.user.id),set:async(_,key,value)=>prefs.set(game.user.id,value)};
      run.id="session";
      window.updateNet=()=>sceneListeners.forEach(fn=>fn(linkedNet,{}));
      game.user.id="spectator";
      updateNet();
    });
    const welcome=page.locator("#pnt-network-welcome[open]");
    assert.equal(await welcome.count(),0);
    await page.evaluate(()=>{game.user.id="runner";updateNet();updateNet();});
    assert.equal(await welcome.count(),1);
    assert.equal(await welcome.locator("pre").textContent(),"  <test>\n   |  |");
    assert.equal(await welcome.locator("pre").evaluate(el=>getComputedStyle(el).whiteSpace),"pre");
    const heading=actionHud.locator(".pnt-network-heading");
    await heading.filter({hasText:"Data Inc"}).waitFor({timeout:3000});
    assert.equal(await heading.textContent(),"Data Inc");
    assert.equal(await heading.locator("img, i").count(),0);
    const actionLine=actionHud.locator(".pnt-net-action-line");
    await actionLine.waitFor({state:"visible"});
    assert.deepEqual(await actionHud.locator(":scope > div").evaluateAll(rows=>rows.map(row=>row.className)),
      ["pnt-network-heading","pnt-net-panel-controls","pnt-net-action-line","pnt-run-details"]);
    assert.equal(await actionLine.evaluate(row=>getComputedStyle(row).borderTopWidth), "1px");
    assert.equal(await actionLine.evaluate(row=>getComputedStyle(row).borderBottomWidth), "1px");
    const actionIconSize=await actionLine.locator("i").evaluate(icon=>getComputedStyle(icon).fontSize);
    for (const control of [toMeat,actionHud.locator(".pnt-music-toggle")])
      assert.equal(await control.locator("i").evaluate(icon=>getComputedStyle(icon).fontSize),actionIconSize);
    const switchIconBounds=await toMeat.locator("i").boundingBox();
    const actionsBounds=await actionLine.boundingBox();
    assert.ok(Math.abs(switchIconBounds.x+switchIconBounds.width-actionsBounds.x-actionsBounds.width)<1);
    const logo=actionHud.locator(".pnt-net-panel-logo img");
    assert.equal(await welcome.locator("img").getAttribute("src"),await logo.getAttribute("src"));
    assert.equal(await logo.getAttribute("src"),"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>");
    const logoBounds=await logo.boundingBox();
    const switchBounds=await toMeat.boundingBox();
    const headingBounds=await heading.boundingBox();
    assert.ok(Math.abs(logoBounds.x+logoBounds.width/2-actionsBounds.x-actionsBounds.width/2)<1);
    assert.ok(headingBounds.y+headingBounds.height<logoBounds.y);
    assert.equal(logoBounds.width,40);
    assert.equal(logoBounds.height,40);
    assert.ok(switchBounds.width>=44 && switchBounds.height>=44);
    assert.ok((await heading.boundingBox()).y<(await actionHud.locator("output").boundingBox()).y);
    await welcome.getByRole("button",{name:"Close welcome"}).click({timeout:3000});
    const mute=actionHud.getByRole("button",{name:"Mute NET music",exact:true});
    const unmute=actionHud.getByRole("button",{name:"Unmute NET music",exact:true});
    await mute.click({timeout:3000});
    await unmute.waitFor({timeout:3000});
    await page.evaluate(()=>{game.user.id="spectator";window.savedReadout=actionReadout;window.actionReadout=null;emitHook("updateCombat");});
    await mute.waitFor({timeout:3000});
    assert.equal(await actionHud.locator("output").isVisible(),false);
    await page.evaluate(()=>{game.user.id="runner";window.actionReadout=savedReadout;emitHook("updateCombat");});
    await unmute.click({timeout:3000});
    await mute.waitFor({timeout:3000});
    await page.evaluate(()=>{delete linkedNet.flags["pneuma-nettools"].run;delete game.settings;});
    await page.evaluate(()=>{updateNet();delete window.fromUuidSync;emitHook("updateCombat");});
    assert.equal(await welcome.count(),0);
    await page.evaluate(()=>{
      linkedNet.tokens.set("file",{texture:{src:"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"}});
      run.session={files:[{id:"file",title:"Payroll"}]};
      run.virus={name:"Disable logs",dv:8,root:"root",completed:1,required:2};
      foundry.applications.apps={ImagePopout:class {
        constructor(options){this.options=options;}
        render(){window.filePreview=this.options.window.title;}
      }};
      emitHook("updateCombat");
    });
    const file=actionHud.getByRole("button",{name:"Payroll"});
    await file.click({timeout:3000});
    assert.equal(await page.evaluate(()=>window.filePreview),"Payroll");
    await page.evaluate(()=>{
      window.openedPages=[];
      const pages=new Map();
      class JournalSheet extends foundry.applications.api.ApplicationV2 {
        async render(options){window.openedPages.push(options);}
      }
      const journal={pages,ownership:{default:0},sheet:new JournalSheet()};
      for (const id of ["ledger","discovery"]) pages.set(id,{id,parent:journal,
        testUserPermission(user,level){return user.isGM || user.id==="runner" && level==="OBSERVER" && !window.noAccess;}});
      pages.contents=Array.from(pages.values());
      game.journal=new Map([["records",journal]]);
      window.ui={notifications:{warn:message=>window.journalWarning=message}};
      run.session.files[0].journalPageUuid="JournalEntry.records.JournalEntryPage.ledger";
      run.session.discoveryPageUuid="JournalEntry.records.JournalEntryPage.discovery";
      emitHook("updateCombat");
    });
    const discovery=actionHud.getByRole("button",{name:"Pathfinder discovery"});
    await discovery.waitFor({state:"visible",timeout:3000});
    assert.deepEqual(await page.evaluate(()=>window.openedPages),[]);
    await file.click();
    await discovery.click();
    assert.deepEqual(await page.evaluate(()=>window.openedPages),[{force:true,pageId:"ledger"},{force:true,pageId:"discovery"}]);
    await page.evaluate(()=>{window.noAccess=true;});
    await file.click();
    assert.equal(await page.evaluate(()=>window.openedPages.length),2);
    assert.match(await page.evaluate(()=>window.journalWarning),/permissions/);
    assert.ok((await file.boundingBox()).y>(await actionHud.locator("output").boundingBox()).y);
    await actionHud.getByRole("button",{name:/Disable logs.*1\/2.*DV 8/}).click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{id:"virus",target:"root"});
    await page.evaluate(()=>{
      game.user={id:"gm",isGM:true};
      canvas.tokens.controlled=[avatarToken.object];
      actionReadout.value="0 / 3";
      emitHook("updateCombat");
    });
    await page.waitForFunction(()=>document.querySelector("#pnt-net-action-hud output")?.value==="0 / 3");
    assert.equal(await file.count(),1,"GM sees the selected player's Eye-Dee file");
    await file.click();
    assert.deepEqual(await page.evaluate(()=>openedPages.at(-1)),{force:true,pageId:"ledger"});
    await page.evaluate(()=>{game.user={id:"spectator"};canvas.tokens.controlled=[];emitHook("updateCombat");});
    await file.waitFor({state:"detached",timeout:2000});
    await page.evaluate(()=>{game.user={id:"runner"};emitHook("updateCombat");});
    await file.waitFor({state:"visible",timeout:2000});
    await page.evaluate(()=>{
      const turret=attach(meat,{id:"turret",uuid:"Scene.body.Token.turret"},
        {center:{x:300,y:180},control:()=>{window.selectedTurret=true;}});
      meat.tokens.push(turret);
      canvas.animatePan=async position=>{window.pan={scene:canvas.scene.id,...position};};
      linkedNet.tokens.set("turret-node",{texture:{src:"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' id='turret-art'/>"}});
      linkedNet.tiles=new Map([["unlinked",{texture:{src:"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' id='door-art'/>"}}]]);
      run.session.nodeControls=[
        {id:"turret-node",name:"Turret controls",owner:run.id,deviceUuid:turret.uuid},
        {id:"other-node",name:"Elevator controls",owner:"other-run",deviceUuid:"Scene.body.Token.elevator"},
        {id:"unlinked",name:"Door controls",owner:run.id,deviceUuid:""}
      ];
      updateNet();
    });
    const turretControl=actionHud.getByRole("button",{name:"Turret controls"});
    const doorControl=actionHud.getByRole("button",{name:"Door controls"});
    await turretControl.waitFor();
    const turretArtwork=turretControl.locator("img");
    assert.match(await turretArtwork.getAttribute("src"),/turret-art/);
    assert.match(await doorControl.locator("img").getAttribute("src"),/door-art/);
    assert.equal((await turretArtwork.boundingBox()).width,(await file.locator("img").boundingBox()).width);
    assert.equal(await actionHud.getByRole("button",{name:"Elevator controls"}).count(),0);
    assert.equal(await doorControl.isDisabled(),true);
    await page.evaluate(()=>{
      const token=meat.tokens.find(t=>t.id==="turret").object;
      token.isVisible=false;
      token.control=({releaseOthers})=>{
        window.selectedTurret=releaseOthers && canvas.ready && canvas.scene===meat;
        token.isVisible=true;
        return true;
      };
      canvas.scene=linkedNet;
      window.originalView=meat.view;
      window.switchAttempts=0;
      meat.view=async()=>{
        if (++window.switchAttempts===1) return;
        canvas.scene=meat;
        canvas.ready=false;
        setTimeout(()=>{canvas.ready=true;},100);
      };
    });
    await turretControl.click();
    await page.waitForFunction(()=>window.pan?.scene==="body");
    assert.equal(await page.evaluate(()=>window.switchAttempts),2);
    assert.deepEqual(await page.evaluate(()=>window.pan),{scene:"body",x:300,y:180,scale:1,duration:250});
    assert.equal(await page.evaluate(()=>window.selectedTurret),true);
    await page.evaluate(()=>{
      meat.view=originalView;
      Object.assign(meat.tokens.find(t=>t.id==="turret").object,{isOwner:false,isVisible:false});
      window.pan=null;
      window.journalWarning=null;
    });
    await turretControl.click();
    await page.waitForFunction(()=>window.journalWarning?.includes("ownership"),null,{timeout:2000});
    assert.equal(await page.evaluate(()=>window.pan),null);
    await page.evaluate(async()=>{
      window.hiddenNetAvatar=linkedNet.tokens.get(run.avatarId);
      linkedNet.tokens.delete(run.avatarId);
      updateNet();
      await new Promise(requestAnimationFrame);
    });
    await file.waitFor({state:"visible"});
    assert.match(await turretArtwork.getAttribute("src"),/turret-art/);
    assert.equal(await actionHud.locator("output").textContent(),"0 / 3");
    await page.evaluate(async()=>{
      game.user={id:"gm",isGM:true};
      canvas.tokens.controlled=[];
      updateNet();
      await new Promise(requestAnimationFrame);
    });
    await file.waitFor({state:"visible"});
    assert.equal(await turretControl.isVisible(),true);
    assert.equal(await actionHud.locator("output").textContent(),"0 / 3");
    await page.evaluate(()=>{
      game.user={id:"runner"};
      linkedNet.tokens.set(run.avatarId,hiddenNetAvatar);
      updateNet();
    });
    await page.evaluate(()=>{run.session.nodeControls[0].owner="other-run";updateNet();});
    await turretControl.waitFor({state:"detached"});
    assert.equal(await doorControl.count(),1);
    assert.equal(await file.count(),1);
    await page.evaluate(()=>{game.user={id:"spectator"};updateNet();});
    await file.waitFor({state:"hidden"});
    assert.equal(await actionHud.locator("output").isVisible(),false);
    await page.evaluate(async()=>{
      game.user={id:"runner"};
      await linkedNet.view();
      emitHook("canvasReady");
      updateNet();
    });
    await doorControl.waitFor();
    assert.equal(await turretControl.count(),0);
    await page.evaluate(()=>{run.session={};delete run.virus;emitHook("updateCombat");});
    await file.waitFor({state:"detached"});
    assert.equal(await discovery.count(),0);
    await page.evaluate(()=>{
      document.getElementById("pneuma-eye-hud").style.height="70px";
      actionReadout={value:"1 / 3",description:"Resolve the pending check",blocked:true};
      emitHook("updateCombat");
    });
    await page.waitForFunction(()=>document.querySelector("#pnt-net-action-hud output")?.value==="1 / 3");
    assert.equal(await actionHud.locator("output").textContent(),"1 / 3");
    assert.equal(await actionHud.getByText("Resolve pending check").isVisible(),true);
    await page.evaluate(()=>{
      const extras=document.createElement("div");
      extras.id="pneuma-eye-attachments";
      extras.style.cssText="position:fixed;left:140px;top:105px;width:250px;height:32px";
      document.body.append(extras);
    });
    await waitForCrewDock();
    await page.evaluate(()=>{
      window.netDockOpens=0;
      document.addEventListener("pneumaCrewNetrunnerOpened",()=>window.netDockOpens++);
    });
    for (const event of ["pneumaCrewMapOpened","pneumaCrewBiomonitorOpened","pneumaCrewWeatherOpened"]) {
      await page.evaluate(name=>document.dispatchEvent(new Event(name)),event);
      await actionHud.waitFor({state:"detached"});
      assert.equal(await panelToggle.getAttribute("aria-expanded"),"false");
      await page.evaluate(()=>emitHook("updateCombat"));
      assert.equal(await actionHud.count(),0);
      await panelToggle.click();
      await waitForCrewDock();
    }
    assert.equal(await page.evaluate(()=>window.netDockOpens),3);
    await page.evaluate(()=>{
      document.getElementById("pneuma-eye-attachments").remove();
      document.getElementById("pneuma-eye-hud").hidden=true;
      document.getElementById("pneuma-crewtools-calendar").style.cssText=
        "position:fixed;left:120px;top:12px;width:360px;height:80px;display:flex;align-items:center;transform-origin:top left";
    });
    for (const scale of [1,1.25,0.75]) {
      await page.evaluate(scale=>{
        document.getElementById("pneuma-crewtools-calendar").style.transform="scale("+scale+")";
      },scale);
      await waitForCrewDock();
    }
    await page.evaluate(()=>{
      document.getElementById("pneuma-crewtools-calendar").style.cssText=
        "position:fixed;left:12px;top:16px;width:357px;height:115px";
      game.modules.get("pneuma-crewtools").api.hudShortcuts={
        ...hudShortcuts,getPopupPosition:()=>({left:186,top:127})
      };
    });
    for (const zoom of [1,0.9,1.25]) {
      await page.evaluate(zoom=>{document.body.style.zoom=String(zoom);},zoom);
      await waitForCrewDock();
    }
    await page.evaluate(()=>{
      document.body.style.removeProperty("zoom");
      game.modules.get("pneuma-crewtools").api.hudShortcuts=hudShortcuts;
      document.getElementById("pneuma-eye-hud").remove();
      window.actionReadout=undefined;
      emitHook("updateCombat");
    });
    await actionHud.locator("output").waitFor({state:"hidden"});
    await panelToggle.click();
    await actionHud.waitFor({state:"detached"});
    await page.evaluate(()=>{game.user.id="spectator";emitHook("updateScene");});
    await panelToggle.click();
    await toMeat.waitFor();
    await toMeat.click();
    await page.evaluate(()=>{run.watchers=["spectator"];});
    await toNet.click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["watch",undefined,undefined],"view-net"]);
    await toMeat.click();
    await page.evaluate(()=>{
      game.user.id="runner";
      canvas.tokens.controlled=[{document:bodyToken}];
      linkedNet.id="linked-net";
      emitHook("updateScene");
    });
    const switchMenu=page.locator("#pnt-scene-switch");
    await toNet.click();
    assert.match(await switchMenu.innerText(),/Access Point/);
    assert.equal(await switchMenu.getByRole("button").count(),0);
    await page.evaluate(()=>{
      linkedNet.flags["pneuma-nettools"].requireAccessPoint=false;
      emitHook("updateScene");
    });
    await toNet.click();
    assert.deepEqual(await switchMenu.getByRole("button").allTextContents(),["Jack In","Jack In (Stealth)"]);
    await switchMenu.getByRole("button",{name:"Jack In",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2)),[["join","runner-body",undefined],"view-net"]);
    await toMeat.click();
    await page.evaluate(()=>{
      run.bodyUuid="Scene.body.Token.other";
      game.scenes.push({id:"other",name:"Warehouse",flags:{"pneuma-nettools":{
        links:{architectureUuid:"Item.warehouse",meatspaceSceneUuid:meat.uuid}}}});
      meat.tokens.push({flags:{"pneuma-nettools":{...apToken.flags["pneuma-nettools"],netarch:"Item.warehouse"}}});
      emitHook("updateScene");
    });
    await page.mouse.move(500,400);
    await toNet.hover();
    await switchMenu.getByText("Office").hover({timeout:2500});
    assert.equal(await switchMenu.getByText("Jack In",{exact:true}).isEnabled(),true);
    await page.evaluate(()=>{linkedNet.flags["pneuma-nettools"].allowJackIn=false;});
    await switchMenu.getByText("Warehouse").hover();
    await switchMenu.getByText("Office").hover();
    assert.equal(await switchMenu.locator(".pnt-entry-reason").innerText({timeout:2000}),"The GM has closed this architecture to Jack In.");
    await page.evaluate(()=>{linkedNet.flags["pneuma-nettools"].allowJackIn=true;});
    await switchMenu.getByText("Warehouse").hover();
    assert.equal(await switchMenu.getByText("View NetSpace").count(),1);
    await page.keyboard.press("Escape");
    assert.equal(await switchMenu.count(),0);
    await page.evaluate(()=>{
      game.scenes.pop();
      meat.tokens.pop();
      run.bodyUuid=bodyToken.uuid;
      linkedNet.id="net";
      canvas.tokens.controlled=[];
      canvas.scene=linkedNet;
      emitHook("canvasReady");
    });
    if (await panelToggle.getAttribute("aria-expanded")==="true") await panelToggle.click();
    await page.evaluate(()=>{
      window.companionModules=game.modules;
      game.modules=new Map();
      for (const [id,style] of [
        ["scene-controls","left:8px;top:12px;width:60px;height:290px"],
        ["scene-navigation","left:80px;top:16px;width:360px;height:90vh"],
        ["sidebar","right:0;top:0;width:320px;height:100vh"],
      ]) {
        const element=document.createElement("div");
        element.id=id;
        element.style.cssText="position:fixed;pointer-events:none;"+style;
        document.body.append(element);
      }
      document.getElementById("scene-navigation").innerHTML='<button id="scene-navigation-expand" style="pointer-events:auto">Toggle scenes</button>'+
        '<ul id="scene-navigation-active"><li>Reception 1</li></ul><ul id="scene-navigation-inactive"><li>Office</li></ul>';
      const expand=document.getElementById("scene-navigation-expand");
      expand.onclick=()=>{document.getElementById("scene-navigation-inactive").hidden=true;};
      emitHook("canvasReady");
    });
    const standalone=page.locator("body > .pnt-net-hud-toggle");
    await page.waitForFunction(()=>{
      const rect=document.querySelector("body > .pnt-net-hud-toggle")?.getBoundingClientRect();
      return rect?.top===16 && rect.left===76;
    });
    await standalone.click();
    await page.waitForFunction(()=>{
      const button=document.querySelector("body > .pnt-net-hud-toggle")?.getBoundingClientRect();
      const panel=document.querySelector("#pnt-net-action-hud")?.getBoundingClientRect();
      const nav=document.getElementById("scene-navigation").getBoundingClientRect();
      return button && panel?.left===button.left && panel?.top===button.bottom+8 && nav.left>=panel.right+8;
    });
    await page.getByRole("button",{name:"Toggle scenes"}).click();
    assert.equal(await page.locator("#scene-navigation-inactive").isVisible(),false);
    await page.setViewportSize({width:800,height:720});
    await page.waitForFunction(()=>{
      const nav=document.getElementById("scene-navigation").getBoundingClientRect();
      const sidebar=document.getElementById("sidebar").getBoundingClientRect();
      const panel=document.getElementById("pnt-net-action-hud").getBoundingClientRect();
      return nav.left>=panel.right+8 && nav.right<=sidebar.left-8 && nav.width>0;
    });
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(()=>{
      for (const [id,top,height] of [["pneuma-eye-hud",70,48],["pneuma-eye-attachments",118,24]]) {
        const element=document.createElement("div");
        element.id=id;
        element.style.cssText="position:fixed;left:76px;width:130px;top:"+top+"px;height:"+height+"px";
        document.body.append(element);
      }
    });
    const belowBiomonitor=top=>page.waitForFunction(top=>{
      const button=document.querySelector("body > .pnt-net-hud-toggle").getBoundingClientRect();
      const panel=document.getElementById("pnt-net-action-hud").getBoundingClientRect();
      return button.top===top && panel.top===button.bottom+8;
    },top);
    await belowBiomonitor(150);
    if (combatCSS) {
      await page.evaluate(()=>{
        const nav=document.getElementById("scene-navigation");
        nav.classList.add("pneuma-biomonitor-navigation-shifted");
        nav.style.setProperty("--pneuma-biomonitor-navigation-offset","420px");
        nav.style.setProperty("--pneuma-biomonitor-navigation-width","160px");
      });
      await page.waitForFunction(()=>{
        const nav=document.getElementById("scene-navigation").getBoundingClientRect();
        return nav.left===500 && nav.width===160;
      });
      await page.evaluate(()=>{
        const nav=document.getElementById("scene-navigation");
        nav.classList.remove("pneuma-biomonitor-navigation-shifted");
        nav.style.removeProperty("--pneuma-biomonitor-navigation-offset");
        nav.style.removeProperty("--pneuma-biomonitor-navigation-width");
      });
    }
    await page.evaluate(()=>{document.getElementById("pneuma-eye-attachments").hidden=true;});
    await belowBiomonitor(126);
    await page.evaluate(()=>{document.getElementById("pneuma-eye-hud").style.height="80px";});
    await belowBiomonitor(158);
    await page.evaluate(()=>{document.getElementById("pneuma-eye-hud").hidden=true;});
    await belowBiomonitor(16);
    await standalone.click();
    await page.evaluate(()=>{
      document.getElementById("scene-controls").style.width="84px";
    });
    await page.waitForFunction(()=>document.querySelector("body > .pnt-net-hud-toggle")?.getBoundingClientRect().left===100);
    await page.evaluate(()=>{
      game.modules=companionModules;
      emitHook("canvasReady");
    });
    await page.waitForFunction(()=>document.getElementById("scene-navigation").getBoundingClientRect().left===80);
    await page.evaluate(()=>{
      for (const id of ["scene-controls","scene-navigation","sidebar","pneuma-eye-hud","pneuma-eye-attachments"])
        document.getElementById(id).remove();
    });
    for (const shared of sources.has("/combat-cards.js") ? [false,true] : [false]) {
      await page.evaluate(async(shared)=>{
        document.getElementById("resolved-net-roll")?.remove();
        game.user.id="spectator";
        if (shared) game.modules.set("pneuma-combattools",{active:true,api:{opposedCards:(await import("/combat-cards.js")).opposedCards}});
        class Defender {
          testUserPermission(user){return user.id==="defender";}
        }
        window.Actor=Defender;
        const defender=new Defender();
        window.fromUuidSync=()=>defender;
        const {registerNetExchanges,exchangeContent,netActionContent}=await import("/scripts/net-exchange.js");
        registerNetExchanges(async(_scene,id,messageId,cancel)=>calls.push([id,messageId,cancel]),
          async(_scene,id,messageId,roll,modify)=>calls.push([id,messageId,roll,modify]));
        game.system={id:"cyberpunk-red-core"};
        foundry.applications.handlebars={renderTemplate:async(_path,roll)=>
          '<div class="rollcard"><div class="rollcard-top"><div class="cpr-block">'+roll.rollTitle+' ('+roll.formula+')</div></div>'+
          '<div class="rollcard-bottom"><div class="cpr-block">'+roll.diceHTML+'</div></div></div>'};
        const {describeNetDamage,netCheck}=await import("/scripts/net-roll.js");
        const attack=await netCheck([{label:"Perception",value:6}],undefined,undefined,"Wisp · Perception");
        const defense=await netCheck([{label:"Interface",value:4}],{luck:1,modifier:0},undefined,"Runner Cloak");
        const nativeData={activity:{id:"ice-stealth"},attack:attack.total,attackBreakdown:attack.breakdown,attackHTML:attack.html,
          turn:"",title:"Evade Detection",attacker:"Wisp",target:"Runner"};
        const resolved=document.createElement("div");
        resolved.id="resolved-net-roll";
        const damage=await describeNetDamage({total:5,dice:[{faces:6,results:[{active:true,result:5}]}],
          async render(){return '<div class="dice-roll"><div class="dice-formula">1d6</div><div class="dice-total">5</div></div>';}
        },"1d6","Brain Damage",2);
        resolved.innerHTML=exchangeContent(nativeData,{defense:defense.total,defenseBreakdown:defense.breakdown,defenseHTML:defense.html,hit:true,detail:"Detected",damage:[damage]});
        document.body.append(resolved);
        const check=document.createElement("div");
        check.id="dv-response";
        check.innerHTML=netActionContent("Backdoor","",defense,[],[{formula:"2d8",total:9,label:"Damage",breakdown:"2d8 = 9"}],
          defense.breakdown,{dv:8,success:true});
        document.body.append(check);
        window.drawExchange=(stage,automaticDefense=false)=>{
          document.getElementById("exchange")?.remove();
          const html=document.createElement("div");
          html.id="exchange";
          html.innerHTML=exchangeContent({activity:{id:"zap"},attack:13,turn:"",title:"Zap",attacker:"Runner",target:"Guard"});
          document.body.append(html);
          emitHook("renderChatMessageHTML",{id:"card",flags:{"pneuma-nettools":{exchange:{sceneId:"net",runId:"run",defender:"Actor.defender",automaticDefense},
            ...(stage ? {pendingDamage:{status:stage,attackerId:"attacker",targetName:"Sword",specs:[{label:"REZ Damage",reduction:0}],rolls:stage==="rolled" ? [{total:4}] : undefined}} : {})}}},html);
        };
        game.scenes.get=id=>game.scenes.find(scene=>scene.id===id);
        drawExchange();
      },shared);
      const opposed=page.locator("#resolved-net-roll");
      const check=page.locator("#dv-response");
      assert.match(await check.innerText(),/Success/);
      assert.doesNotMatch(await check.innerText(),/1d10red|2d8|12 vs 8/i);
      assert.equal(await check.locator(".dice-total").last().getAttribute("title"),"2d8 = 9");
      await check.evaluate(el=>el.remove());
      assert.equal(await opposed.locator(".pneuma-defense-result .rollcard-top").textContent(),"Runner Cloak");
      assert.doesNotMatch(await opposed.innerText(),/1d10red/i);
      assert.deepEqual(await opposed.locator(".rollcard .dice-formula").allTextContents(),["1d10red","1d10red"]);
      assert.deepEqual(await opposed.locator(".rollcard .dice-total, .rollcard .d6-number-div").allTextContents(),["13","12","5"]);
      const damage=opposed.locator('[data-pneuma-section="damage-roll"]');
      assert.equal(await damage.getByRole("heading",{name:"Brain Damage"}).count(),1);
      assert.equal(await damage.locator(".d6-dice-div img").getAttribute("alt"),"5");
      assert.equal(await damage.locator(".d6-number-div").getAttribute("title"),"1d6 (5) = 5. Reduction 2, final damage 3.");
      assert.match(await opposed.locator(".pneuma-defense-result .dice-total").getAttribute("title"),/Interface 4.*Luck 1.*12/);
      assert.equal(await opposed.locator(".pneuma-roll-winner .cpr-block").count(),2);
      const defend=page.getByRole("button",{name:"Roll Defense",exact:true});
      assert.equal(await defend.count(),0);
      await page.evaluate(()=>{game.user.id="defender";drawExchange(undefined,true);});
      assert.equal(await defend.count(),0);
      await page.evaluate(()=>drawExchange());
      assert.equal(await defend.evaluate(button=>button.hasAttribute("data-pneuma-opposed-control")),shared);
      await defend.click();
      assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["run","card",false]);
      await page.evaluate(()=>{game.user.id="attacker";drawExchange("waiting",true);});
      const drop=page.getByRole("button",{name:"Roll REZ Damage",exact:true});
      await drop.click({modifiers:["Shift"]});
      assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["run","card",true,true]);
      await page.evaluate(()=>{game.user.id="defender";drawExchange("rolled");});
      await page.getByRole("button",{name:"Apply 4 REZ Damage to Sword",exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>calls.at(-1)),["run","card",false,false]);
      await page.evaluate(()=>{game.user.id="spectator";drawExchange("rolled");});
      assert.equal(await page.getByRole("button",{name:"Apply 4 REZ Damage to Sword"}).count(),0);
      const scrolling = await page.evaluate(async () => {
        const container = document.createElement("div");
        container.innerHTML = Array.from({length: 2}, () =>
          '<div class="chat-scroll" style="height:120px;overflow:auto;overflow-anchor:none">'+
          '<ol class="chat-log" style="margin:0;padding:0"><li style="height:400px"></li></ol></div>').join("");
        document.body.append(container);
        const logs = [...container.querySelectorAll(".chat-scroll")];
        const message = {id:"ice-ambush", visible:true, flags:{"pneuma-nettools":{space:"netspace"}}};
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const scrolls = () => logs.map(log => log.scrollTop);
        const render = (content, height) => {
          for (const log of logs) {
            const list = log.firstElementChild;
            const row = document.createElement("li");
            row.dataset.messageId = message.id;
            row.style.height = height + "px";
            row.innerHTML = '<div class="pnt-net-exchange">' + content + '</div>';
            emitHook("renderChatMessageHTML",message,row);
            const old = list.querySelector("[data-message-id]");
            if (old) old.replaceWith(row);
            else list.append(row);
          }
        };
        render("Roll Speed",60);
        await frame();
        const history = scrolls();
        render("Roll Speed",60);
        emitHook("createChatMessage",message);
        await frame();
        const opening = scrolls();

        // The Speed result replaces the original card, even after newer chat arrives.
        for (const log of logs) {
          log.firstElementChild.insertAdjacentHTML("beforeend",'<li style="height:300px"></li>');
          log.scrollTop = log.scrollHeight;
        }
        emitHook("updateChatMessage",message,{content:"Runner Speed wins"});
        await frame();
        render("Runner Speed wins",180);
        await frame();
        const result = scrolls();

        for (const log of logs) log.scrollTop = 0;
        emitHook("updateChatMessage",message,{flags:{}});
        render("Runner Speed wins",180);
        await frame();
        const flagsOnly = scrolls();
        message.isContentVisible = false;
        emitHook("updateChatMessage",message,{content:"Private result"});
        render("Private result",180);
        await frame();
        const privateResult = scrolls();
        container.remove();
        return {history,opening,result,flagsOnly,privateResult};
      });
      assert.deepEqual(scrolling,{history:[0,0],opening:[340,340],result:[460,460],flagsOnly:[0,0],privateResult:[0,0]});
    }
  } finally {await browser.close();}
});


test("rezzed program strips expand around visible runners and track native REZ", async () => {
  const {chromium}=await import(process.env.PNEUMA_PLAYWRIGHT_MODULE ?? "playwright");
  const browser=await chromium.launch({channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform==="win32"?"msedge":undefined),headless:true});
  try {
    const page=await browser.newPage({reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    await page.route("http://rez-indicators.test/**",async route=>{
      const path=new URL(route.request().url()).pathname;
      if (path==="/") return route.fulfill({contentType:"text/html",body:"<canvas id='board' width='800' height='550'></canvas>"});
      if (path==="/scripts/run.js") return route.fulfill({contentType:"application/javascript",body:"export const runnersFor=()=>[{avatarId:'avatar',bodyUuid:'body'}];"});
      if (path==="/scripts/reference-settings.js") return route.fulfill({contentType:"application/javascript",body:"export const netDefinitions=()=>[{name:'Speedy',effect:'Adds Speed.',art:'/icons/catalog-speedy.svg'}];"});
      if (path.startsWith("/icons/")) return route.fulfill({contentType:"image/svg+xml",body:"<svg xmlns='http://www.w3.org/2000/svg'/>"});
      return route.fulfill({contentType:path.endsWith(".css")?"text/css":"application/javascript",
        body:await readFile(new URL("../dist"+path,import.meta.url))});
    });
    await page.goto("http://rez-indicators.test/");
    await page.addStyleTag({url:"/styles/architecture-editor.css"});
    await page.evaluate(async()=>{
      const listeners=new Map();
      window.Hooks={on:(name,fn)=>listeners.set(name,fn)};
      window.emit=(name,...args)=>listeners.get(name)?.(...args);
      window.foundry={utils:{getProperty:(doc,path)=>path.split(".").reduce((value,key)=>value?.[key],doc)}};
      const program=(id,name,kind,value,isRezzed=true)=>({id,name,img:"icons/svg/item-bag.svg",system:{class:kind,isRezzed,rez:{value,max:8}}});
      window.programs=[program("one","Speedy","booster",8),program("two","Speedy","booster",4),program("shield","Shield","defender",6),
        program("ice","ICE","blackice",8),program("off","Inactive","defender",8,false)];
      window.deckReads=0;
      window.deckActor={uuid:"Actor.runner",getEquippedCyberdeck:()=>({getInstalledItems:()=>{deckReads++;return programs;}})};
      const actor=deckActor;
      for (const item of programs) Object.assign(item,{type:"program",actor});
      const meat={uuid:"Scene.meat",tokens:[{uuid:"body",actor}]};
      const token=(id,x,visible,actor)=>({id,actor,object:{id,w:80,h:80,center:{x,y:250},isVisible:visible}});
      window.avatar=token("avatar",250,true,null);
      window.other=token("other",570,false,actor);
      window.game={user:{isGM:false},scenes:[meat]};
      window.canvas={ready:true,scene:{tokens:[avatar,other],
        flags:{"pneuma-nettools":{links:{architectureUuid:"Item.net",meatspaceSceneUuid:meat.uuid}}}},
        clientCoordinatesFromCanvas:point=>point};
      const {registerRezIndicators}=await import("/scripts/rez-indicators.js");
      registerRezIndicators();
      emit("canvasReady");
    });
    const avatar=page.locator('.pnt-rez-strip[data-token="avatar"]');
    const indicators=avatar.locator(".pnt-rez-program");
    await indicators.nth(2).waitFor();
    await page.waitForFunction(()=>document.querySelector(".pnt-rez-strip")?.getBoundingClientRect().left===250);
    assert.equal(await indicators.count(),3);
    assert.equal(await indicators.first().locator("img").getAttribute("src"),"/icons/catalog-speedy.svg");
    assert.equal(await indicators.nth(2).locator("img").getAttribute("src"),"icons/svg/item-bag.svg");
    assert.match(await indicators.nth(1).getAttribute("aria-label"),/Speedy · REZ 4\/8/);
    assert.equal(await indicators.nth(1).locator(".pnt-rez-meter span").evaluate(node=>node.style.width),"50%");
    assert.ok((await indicators.first().boundingBox()).y>290);
    assert.equal(await page.locator('[data-token="other"]').count(),0);
    await page.mouse.move(250,250);
    await page.waitForFunction(()=>document.querySelector(".pnt-rez-strip").dataset.expanded==="true");
    assert.ok((await indicators.first().boundingBox()).y<210);
    await indicators.first().hover();
    assert.match(await indicators.first().locator(".pnt-rez-details").innerText(),/Adds Speed/);
    await page.mouse.move(650,450);
    await page.waitForFunction(()=>!document.querySelector(".pnt-rez-strip").dataset.expanded);
    await page.evaluate(()=>{
      for (let index=0;index<4;index++) programs.push({...programs[0],id:"extra-"+index});
      emit("createItem",programs.at(-1));
    });
    await indicators.nth(6).waitFor();
    const positions=await indicators.evaluateAll(nodes=>nodes.map(node=>[
      parseFloat(node.style.getPropertyValue("--rez-strip-x")),
      parseFloat(node.style.getPropertyValue("--rez-strip-y")),
    ]));
    assert.equal(new Set(positions.slice(0,3).map(([,y])=>y)).size,1);
    assert.deepEqual(positions.slice(3,6).map(([x])=>x),positions.slice(0,3).map(([x])=>x));
    assert.ok(positions.slice(3,6).every(([,y])=>y===positions[3][1] && y>positions[0][1]));
    assert.equal(positions[6][0],0,"the partial third row is centered");
    assert.ok(positions[6][1]>positions[3][1]);
    await page.mouse.move(250,250+positions[3][1]);
    await page.waitForFunction(()=>document.querySelector(".pnt-rez-strip").dataset.expanded==="true");
    await page.mouse.move(650,450);
    await page.evaluate(()=>{
      const removed=programs.splice(-4);
      emit("deleteItem",removed[0]);
    });
    await page.waitForFunction(()=>document.querySelectorAll(".pnt-rez-program").length===3);
    const initialReads=await page.evaluate(()=>deckReads);
    await page.evaluate(async()=>{
      emit("sightRefresh");emit("canvasPan");emit("refreshToken",avatar.object);
      emit("updateScene",canvas.scene,{"flags.pneuma-nettools.run.members":[]});
      emit("updateItem",{type:"weapon",actor:deckActor},{name:"Rifle"});
      emit("updateItem",{type:"program",actor:{uuid:"Actor.unrelated"}},{"system.rez.value":2});
      emit("updateActor",deckActor,{system:{derivedStats:{hp:{value:9}}}});
      await new Promise(resolve=>requestAnimationFrame(resolve));
    });
    assert.equal(await page.evaluate(()=>deckReads),initialReads);
    await page.evaluate(()=>{
      programs[1].system.rez.value=2;
      programs[2].system.isRezzed=false;
      emit("updateItem",programs[1],{system:{rez:{value:2}}});
      emit("updateItem",programs[2],{"system.isRezzed":false});
    });
    await page.waitForFunction(()=>document.querySelectorAll(".pnt-rez-program").length===2);
    assert.equal(await page.evaluate(()=>deckReads),initialReads+1);
    assert.equal(await indicators.nth(1).locator(".pnt-rez-meter span").evaluate(node=>node.style.width),"25%");
    await page.evaluate(()=>{ other.object.isVisible=true; emit("sightRefresh"); });
    await page.locator('[data-token="other"]').waitFor({state:"attached"});
    assert.equal(await page.evaluate(()=>deckReads),initialReads+2);
    await page.evaluate(async()=>{other.object.isVisible=false;emit("sightRefresh");await new Promise(requestAnimationFrame);});
    assert.equal(await page.locator('[data-token="other"]').isHidden(),true);
    await page.evaluate(async()=>{other.object.isVisible=true;emit("sightRefresh");await new Promise(requestAnimationFrame);});
    assert.equal(await page.evaluate(()=>deckReads),initialReads+2);
    const otherStrip=page.locator('.pnt-rez-strip[data-token="other"]');
    await page.evaluate(()=>{
      other.object.center={x:250,y:190};
      emit("refreshToken",other.object);
    });
    await page.waitForFunction(()=>document.querySelector('[data-token="other"]').style.top==="190px");
    await page.mouse.move(250,250);
    await page.waitForFunction(()=>document.querySelector('[data-token="avatar"]').dataset.expanded==="true");
    await page.mouse.move(250,195);
    assert.equal(await avatar.getAttribute("data-expanded"),"true");
    assert.equal(await otherStrip.getAttribute("data-expanded"),null);
    assert.ok(await avatar.evaluate(el=>Number(getComputedStyle(el).zIndex)) >
      await otherStrip.evaluate(el=>Number(getComputedStyle(el).zIndex)));
    await indicators.first().hover();
    assert.match(await indicators.first().locator(".pnt-rez-details").innerText(),/Adds Speed/);
    await page.mouse.move(250,151);
    assert.equal(await avatar.getAttribute("data-expanded"),null);
    assert.equal(await otherStrip.getAttribute("data-expanded"),"true");
    await page.evaluate(()=>{ avatar.object.center.x=300; emit("refreshToken",avatar.object); });
    await page.waitForFunction(()=>document.querySelector('[data-token="avatar"]').style.left==="300px");
    await page.evaluate(()=>emit("canvasTearDown"));
    assert.equal(await page.locator(".pnt-rez-strip").count(),0);
  } finally {
    await browser.close();
  }
});
