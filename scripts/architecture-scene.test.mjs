import { fogFixture } from "./fog-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { addTokenToNetFloor, rebuildScene, rebuildNetSpaceScene, registerSceneRebuilds, migrateNetOwners } from "../dist/scripts/architecture-scene.js";
import { needsRebuild, readArchitecture, saveArchitecture, addFloor, removeFloor } from "../dist/scripts/architecture-model.js";
import { passwordInfo } from "../dist/scripts/obstacle.js";
import { mapFor, passageMovementUpdates, roomAt } from "../dist/scripts/net-session.js";
import { onGMQueue } from "../dist/scripts/run-channel.js";

const ns = "pneuma-nettools";
const prefix = "flags."+ns+".";
const get = (doc,path) => path.split(".").reduce((v,k)=>v?.[k],doc);
let serial=0;
function set(doc,path,value) {
  const parts=path.split("."), last=parts.pop();
  const parent=parts.reduce((v,k)=>v[k]??={},doc);
  if(last.startsWith("-=")) delete parent[last.slice(2)];
  else parent[last]=structuredClone(value);
}
async function update(changes) {
  for(const [key,value] of Object.entries(changes)) set(this,key,value);
  return this;
}
class Collection extends Array {
  get contents(){return this;}
  get(id){return this.find(doc=>doc.id===id);}
  has(id){return !!this.get(id);}
}
function regionData(data) {
  return {
    ...data,
    toObject(){return {shapes:structuredClone(this.shapes)};},
    testPoint({x,y}) {
      return this.shapes.some(shape=>x>=shape.x && x<shape.x+shape.width && y>=shape.y && y<shape.y+shape.height);
    }
  };
}
function fixture(){
  globalThis.CONST={GRID_MIN_SIZE:50,WALL_MOVEMENT_TYPES:{NONE:0,NORMAL:20},WALL_SENSE_TYPES:{NONE:0,NORMAL:20},WALL_DOOR_TYPES:{DOOR:1},WALL_DOOR_STATES:{LOCKED:2,OPEN:1},DOCUMENT_OWNERSHIP_LEVELS:{NONE:0},TOKEN_DISPOSITIONS:{NEUTRAL:0}};
  globalThis.foundry={utils:{getProperty:get,setProperty:set,randomID:()=>String(++serial),deepClone:structuredClone}};
  const rows=["password","file"].map((k,i)=>({floor:String(i+1),index:i,branch:"a",content:"CPR.netArchitecture.floor.options."+k,blackice:"--",dv:"8",description:""}));
  const arch={uuid:"Item.office",name:"Office",type:"netarch",system:{floors:rows},flags:{},isOwner:true,update};
  function scene(id,linked){
    return {id,uuid:"Scene."+id,name:id,width:1300,height:900,background:{src:""},grid:{size:100},tiles:new Collection(),walls:new Collection(),tokens:new Collection(),regions:new Collection(),
      ownership:{},tokenVision:true,flags:{[ns]:linked?{links:{architectureUuid:arch.uuid,meatspaceSceneUuid:"Scene.body"}}:{}},update,
      async createEmbeddedDocuments(type,docs){
        const collection = this[({Token:"tokens",Wall:"walls",Tile:"tiles",Region:"regions"})[type]];
        const result=docs.map(data=>{
          const doc={...structuredClone(data),id:String(++serial),hidden:false};
          if (type==="Token") {
            Object.defineProperty(doc,"_source",{get(){return this;}});
            doc.getCenterPoint=({x,y,elevation})=>({x:x+this.grid.size/2,y:y+this.grid.size/2,elevation:elevation??0});
          }
          return type==="Region" ? regionData(doc) : doc;
        });
        collection.push(...result);return result;
      },
      async deleteEmbeddedDocuments(type,ids){
        const key=({Token:"tokens",Wall:"walls",Tile:"tiles",Region:"regions"})[type];this[key]=this[key].filter(t=>!ids.includes(t.id));
      },
      async updateEmbeddedDocuments(type,patches){
        const collection=({Wall:this.walls,Tile:this.tiles,Token:this.tokens,Region:this.regions})[type];
        return patches.map(({_id,...patch})=>Object.assign(collection.get(_id),patch));
      }
    };
  }
  const net=scene("Net",true),other=scene("Other",true),body=scene("body",false);
  globalThis.game={user:{isActiveGM:true,isGM:true},items:new Collection(arch),scenes:new Collection(net,other,body),actors:new Collection()};
  globalThis.Actor={createDocuments:async rows=>rows.map(data=>{
    const actor={...data,id:"root-"+ ++serial,getTokenDocument:async options=>({toObject:()=>({...options,actorId:actor.id})})};
    game.actors.push(actor);
    return actor;
  })};
  return {arch,net,other,body};
}
test("legacy token owner migrates into the architecture roster without resetting a live run",async()=>{
  const {arch,net}=fixture();
  const prior={id:"live"};
  net.flags[ns].run=prior;
  net.tokens.push({id:"old",actorId:"defender"});
  net.flags[ns].ownerTokenId="old";
  await migrateNetOwners(net,arch);
  await migrateNetOwners(net,arch);
  assert.deepEqual(readArchitecture(arch).ownerActorIds,["defender"]);
  assert.deepEqual(net.flags[ns].ownerActorIds,["defender"]);
  assert.equal(net.flags[ns].ownerTokenId,undefined);
  assert.equal(net.flags[ns].run,prior);
  assert.equal(readArchitecture(arch).floors.length,2);
});

test("manual Demon tokens use unlinked actors, avoid Root and floor objects, and rebuild once",async()=>{
  const {net,arch}=fixture(), draft=readArchitecture(arch);
  const floor=draft.floors.find(f=>f.id===draft.rootId);
  game.actors.push({type:"demon",uuid:"Actor.imp",getTokenDocument:async options=>({
    toObject:()=>({...options,actorId:"imp"})
  })});
  draft.demons.push({floorId:floor.id,actorUuid:"Actor.imp"});
  await saveArchitecture(arch,draft);
  for(const version of ["first","second"]){
    await rebuildScene(net,arch,version);
    const demons=net.tokens.filter(t=>get(t,prefix+"generatedDemon"));
    assert.equal(demons.length,1);
    const [token]=demons;
    assert.equal(token.actorId,"imp");
    assert.equal(token.actorLink,false);
    assert.equal(get(token,prefix+"generatedIce"),undefined);
    assert.equal(net.tokens.filter(t=>t.x===token.x && t.y===token.y).length,1);
    assert.equal(get(token,prefix+"generatedDemon.floorId"),floor.id);
  }
});

function actor(rez,max){
  return {name:"ICE",system:{stats:{rez:{value:rez,max}}},update};
}
test("old Archive selections stay animated while new maps start with the static preset",async()=>{
  fixture();
  const {backgroundChoices,resolveBackground}=await import("../dist/scripts/architecture-backgrounds.js");
  const old={id:"archive",name:"The Net - Archive (default)",src:"modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-VTT4K.webm",entranceSide:"top",floorColor:"#abcdef"};
  const custom={id:"custom",name:"Vault",src:"worlds/test/vault.webp"};
  let saved=[old,custom];
  game.settings={get:(_module,key)=>key==="sceneBackgrounds"?saved:undefined};
  const choices=backgroundChoices();
  assert.equal(choices[0].src,"modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-4k.webp");
  assert.deepEqual(resolveBackground(old),{...old,name:"The Net - Archive (Animated)"});
  assert.deepEqual(choices[2],custom);
  saved=choices;
  assert.deepEqual(backgroundChoices(),choices);
});

test("new native NetArch templates receive the bundled background and custom art is preserved", () => {
  const hooks = {};
  globalThis.Hooks = {on:(name, fn)=>{hooks[name]=fn;}, once:()=>{}};
  registerSceneRebuilds();
  const thumb = "systems/cyberpunk-red-core/assets/scenes/Netarch_Template_thumb.webp";
  function create(src, preview) {
    const scene = {background:{src}, updateSource(changes){Object.assign(this, changes);}};
    hooks.preCreateScene(scene, {thumb:preview});
    return scene.background.src;
  }
  for (const file of ["S0L-BlankNetMap-4k.jpg", "S0L-BlankNetMap-VTT.webm"]) {
    const stock = "systems/cyberpunk-red-core/tiles/netarch/" + file;
    assert.equal(create(stock, thumb), "modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-4k.webp");
    assert.equal(create(stock, null), stock);
  }
  assert.equal(create("maps/custom.webp", thumb), "maps/custom.webp");
});

test("nested and multi-way forks have reachable rooms with sealed perimeters and no duplicate walls",async()=>{
  const {floorPlan,roomDocuments}=await import("../dist/scripts/architecture-rooms.js");
  fixture();
  const floor=(id,branch,parentId)=>({id,branch,parentId,objects:[],depth:1});
  const floors=[floor("entry","a",null),floor("next","a","entry"),floor("fork","b","entry"),
    floor("third","c","entry"),floor("fourth","d","entry"),floor("nested","e","next"),
    floor("end","b","fork"),floor("side","f","fork")];
  floors[0].objects.push({id:"password",kind:"password",properties:{}});
  const plan=floorPlan({floors,rootId:"end"});
  const {walls,rooms,root}=roomDocuments(plan,100,50,80);
  const byEdge=new Map();
  for(const wall of walls){
    const [x1,y1,x2,y2]=wall.c.map((v,i)=>(v-(i%2?80:50))/100 - (i%2 ? (plan.height-7)/2 : 0));
    const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    for(let x=x1,y=y1;x!==x2 || y!==y2;x+=dx,y+=dy){
      const key=[x,y,x+dx,y+dy].join();
      assert.ok(!byEdge.has(key),"wall overlaps an opening at "+key);
      byEdge.set(key,wall);
    }
  }
  for(const {id,parentId} of floors.filter(floor=>floor.parentId)){
    const matches=walls.filter(w=>w.flags[ns].generated.destination===id);
    assert.equal(matches.length,1);
    const [x1,y1,x2,y2]=matches[0].c;
    const parent=rooms.find(room=>room.id===parentId);
    const branch=rooms.find(room=>room.id===id);
    assert.equal(x1,parent.bounds[2]);
    assert.equal(x2,branch.bounds[0]);
    assert.equal(y2-y1,300);
    assert.ok(y1>=parent.bounds[1] && y2<=parent.bounds[3]);
  }
  assert.ok(walls.every(w=>w.sight===20 && !w.door));
  for (const wall of walls) {
    const passage=wall.flags[ns].generated;
    assert.equal(wall.move,passage.kind==="wall" || passage.source==="entry" ? 20 : 0);
    assert.equal(wall.light,passage.kind==="wall" ? 20 : 0);
  }
  assert.equal(plan.rooms.length,floors.length);
  const trunkY=plan.rooms[0].y;
  assert.ok(plan.rooms.some(r=>r.y<trunkY) && plan.rooms.some(r=>r.y>trunkY));
  // A Password locks the entire set of exits from its floor.
  const entrance=plan.rooms[0];
  function walk(locked){
    const queue=[[entrance.x,entrance.y]], seen=new Set();
    while(queue.length){
      const [x,y]=queue.pop();if(seen.has([x,y].join())) continue;seen.add([x,y].join());
      assert.ok(seen.size<200,"a gap led outside the plan");
      for(const [dx,dy,edge] of [[1,0,[x+1,y,x+1,y+1]],[-1,0,[x,y,x,y+1]],
        [0,1,[x,y+1,x+1,y+1]],[0,-1,[x,y,x+1,y]]]){
        const boundary=byEdge.get(edge.join());
        if(!boundary || !boundary.move || (!locked && boundary.flags[ns].generated.kind==="passage")) queue.push([x+dx,y+dy]);
      }
    }
    return seen;
  }
  const entryCells=Array.from(plan.cells).filter(([,cell])=>cell.area==="entry").map(([key])=>key);
  assert.deepEqual([...walk(true)].sort(),entryCells.sort());
  const open=walk(false);
  assert.equal(open.size,plan.cells.size);
  assert.ok(Array.from(plan.cells.keys()).every(key=>open.has(key)));
  assert.ok(open.has([(root.x-50)/100,(root.y-80)/100 - (plan.height-7)/2].join()));
});

test("RED's Generate Map entry point builds the same rooms in an existing scene",async()=>{
  const {arch,net}=fixture();
  class NativeArch {async _addTilesToScene(){} async _removeAllTiles(){}}
  const fog = fogFixture();
  globalThis.document = {createElement: fog.canvas};
  game.users = [{id:"gm"},{id:"runner",active:false}];
  globalThis.CONFIG={Item:{documentClass:NativeArch},FogExploration:{documentClass:fog.Fog}};
  const hooks={};globalThis.Hooks={on:(k,fn)=>{hooks[k]=fn;},once:(k,fn)=>{hooks[k]=fn;}};
  registerSceneRebuilds(); hooks.setup();
  const item=Object.assign(new NativeArch(),arch,{scene:net});
  await item._removeAllTiles();await item._addTilesToScene([]);
  assert.equal(net.fog.exploration,true);
  assert.equal(net.fog.colors.explored,"#888888");
  assert.deepEqual([...fog.records.keys()],["Net/gm","Net/runner"]);
  assert.deepEqual(fog.paints,[[0,0,1300,900]]);
  await item._addTilesToScene([]);
  assert.equal(fog.paints.length,1);
  net.width=8192;
  await item._addTilesToScene([]);
  assert.deepEqual(fog.paints.at(-1),[0,0,4096,450]);
  hooks.createUser({id:"future"});
  await onGMQueue(async()=>{});
  assert.ok(fog.records.has("Net/future"));
  assert.equal(net.walls.filter(w=>w.door).length,0);
  assert.equal(net.walls.filter(w=>get(w,prefix+"generated.kind")==="passage").length,1);
  assert.equal(net.tiles.filter(t=>kind(t)==="arrow").length,0);
});
test("GM startup marks an existing NET explored for offline players without rebuilding its active run",async()=>{
  const {net,body}=fixture();
  const fog=fogFixture();
  globalThis.document={createElement:fog.canvas};
  globalThis.CONFIG={FogExploration:{documentClass:fog.Fog}};
  globalThis.fromUuid=async()=>null;
  globalThis.Item=class {};
  game.users=[{id:"runner",active:false},{id:"new"}];
  net.tokenVision=false;
  const run={id:"ongoing"};
  net.flags[ns].run=run;
  fog.records.set("Net/runner",{id:"Net/runner",explored:"partial"});
  const hooks={};globalThis.Hooks={on:(k,fn)=>{hooks[k]=fn;},once:(k,fn)=>{hooks[k]=fn;}};
  registerSceneRebuilds();
  await hooks.ready();
  assert.equal(net.tokenVision,true);
  assert.equal(net.fog.exploration,true);
  assert.equal(net.flags[ns].fullyExplored,true);
  assert.equal(net.flags[ns].run,run);
  assert.equal(net.walls.length,0);
  assert.equal(fog.records.get("Net/runner").explored,"data:image/png;base64,fixture");
  assert.ok(fog.records.has("Net/new"));
  assert.equal(body.fog,undefined);
  const reloads=[];
  globalThis.canvas={ready:true,scene:net,fog:{load:async()=>{reloads.push(net.id);}}};
  hooks.updateScene(net,{flags:{[ns]:{fullyExplored:true}}});
  hooks.updateScene(body,{flags:{[ns]:{fullyExplored:true}}});
  assert.deepEqual(reloads,["Net"]);
  const paints=fog.paints.length;
  await hooks.userConnected();
  assert.equal(fog.paints.length,paints);
});
test("GM repairs inherited object portraits in place without touching custom art, ICE or the shared actor",async()=>{
  const {net}=fixture();
  const hooks={};
  globalThis.Hooks={on:(key,fn)=>{hooks[key]=fn;},once:(key,fn)=>{hooks[key]=fn;}};
  globalThis.fromUuid=async()=>null;
  globalThis.Item=class {};
  for(const scene of game.scenes) if(scene.flags[ns].links) scene.flags[ns].fullyExplored=true;
  const baseActor={flags:{[ns]:{objectTemplate:true}},img:"icons/svg/item-bag.svg"};
  const updates=[];
  const add=(src,extra={})=>{
    const delta={};
    const actor={isToken:true,img:baseActor.img,async update(data){updates.push(data);Object.assign(this,data);Object.assign(delta,data);}};
    net.tokens.push({baseActor,actor,delta,texture:{src},actorLink:false,flags:{[ns]:{generatedObject:{kind:"file"}}},...extra});
  };
  add("ledger.webp");
  add("custom.webp",{delta:{img:"chosen.webp"}});
  add("linked.webp",{actorLink:true});
  add("movie.webm");
  add("ice.webp",{flags:{[ns]:{generatedIce:{}}}});
  add("manual.webp",{baseActor:{flags:{}}});
  const run=net.flags[ns].run={id:"live"};
  registerSceneRebuilds();
  await hooks.ready();
  await hooks.userConnected();
  assert.deepEqual(updates,[{img:"ledger.webp"}]);
  assert.equal(baseActor.img,"icons/svg/item-bag.svg");
  assert.equal(net.flags[ns].run,run);
});

const kind=t=>get(t,prefix+"generatedObject.kind") ?? get(t,prefix+"generated.kind");
const rootIn=scene=>scene.tokens.find(t=>get(t,prefix+"generatedRoot.kind")==="root");

test("WebM artwork survives save and rebuild without assigning videos to actor portraits",async()=>{
  const {arch,net}=fixture();
  const rootArt="worlds/test/root.webm", node="worlds/test/node.WEBM?rev=2", file="worlds/test/file.webm";
  game.settings={get:(_id,key)=>key==="objectCatalog"?{rootArt,custom:[],overrides:{file:{art:file}}}:undefined};
  const draft=readArchitecture(arch);
  draft.floors[0].objects[0].kind="controlnode";
  draft.floors[0].objects[0].properties.artwork=node;
  await saveArchitecture(arch,draft);
  await rebuildNetSpaceScene(net,arch);
  for(const [token,path] of [[rootIn(net),rootArt],[net.tokens.find(t=>kind(t)==="controlnode"),node],[net.tokens.find(t=>kind(t)==="file"),file]]){
    assert.equal(token.texture.src,path);
    assert.equal(token.delta.img,undefined);
  }
  assert.ok(game.actors.every(actor=>!actor.img.toLowerCase().includes(".webm")));
});

test("saving preserves active runs and open gates until an explicit rebuild, which preserves manually placed actors",async()=>{
  const {arch,net,other,body}=fixture();
  const ice=actor(1,12), demon=actor(0,17), physical=actor(2,12);
  net.tokens.push({actor:ice},{actor:ice},{actor:{system:{}}});
  other.tokens.push({actor:demon});body.tokens.push({actor:physical});
  const decoration={id:"decor",texture:{src:"worlds/office/painting.webp"}};
  const legacy={id:"old",texture:{src:"systems/cyberpunk-red-core/tiles/netarch/WebP/PasswordDV6.webp"},x:200,y:200,width:300,height:300};
  net.tiles.push(decoration,legacy);
  const hooks={};globalThis.Hooks={on:(k,fn)=>{hooks[k]=fn;},once:(k,fn)=>{hooks[k]=fn;}};
  globalThis.ui={notifications:{error:msg=>assert.fail(msg)}};
  registerSceneRebuilds();
  let draft=readArchitecture(arch);
  draft.floors[0].objects[0].properties.artwork="worlds/office/lock.webp";
  draft=await saveArchitecture(arch,draft);
  assert.ok(net.tiles.includes(legacy));
  await rebuildNetSpaceScene(net,arch);
  await rebuildNetSpaceScene(other,arch);
  assert.ok(net.tiles.includes(decoration));assert.ok(!net.tiles.includes(legacy));
  assert.equal(net.tokens.find(t=>kind(t)==="password").texture.src,"worlds/office/lock.webp");
  assert.equal(passwordInfo(net),null);
  assert.equal(net.tokens.find(t=>kind(t)==="file").hidden,false);
  const firstRoot=rootIn(net);
  const lock=net.tokens.find(t=>kind(t)==="password"), file=net.tokens.find(t=>kind(t)==="file");
  assert.equal(lock.actorId,file.actorId);
  assert.equal(lock.delta.img,"worlds/office/lock.webp");
  assert.equal(file.delta.img,file.texture.src);
  assert.equal(firstRoot.delta.img,firstRoot.texture.src);
  assert.notEqual(file.delta.img,lock.delta.img);
  assert.equal(firstRoot.hidden,false);
  assert.equal(firstRoot.actorId,rootIn(other).actorId);
  assert.equal(game.actors.filter(a=>get(a,prefix+"rootTemplate")).length,1);
  assert.ok(!net.tiles.some(t=>kind(t)==="root"));
  assert.equal(ice.system.stats.rez.value,1);assert.equal(demon.system.stats.rez.value,0);
  assert.equal(physical.system.stats.rez.value,2);assert.equal(body.tiles.length,0);
  const passage=net.walls.find(w=>get(w,prefix+"generated.kind")==="passage");
  assert.equal(passage.move,20);
  assert.equal(net.tokenVision,true);
  assert.ok(net.tokens.filter(t=>kind(t)).every(t=>t.width===1 && t.height===1 && t.sight.enabled===false));
  assert.deepEqual(Array.from(net.tiles),[decoration]);
  assert.ok(!net.tiles.some(t=>kind(t)==="arrow"));
  const password=net.tokens.find(t=>kind(t)==="password");
  await net.updateEmbeddedDocuments("Wall",passageMovementUpdates(net,[password.id]));
  assert.equal(passage.move,0);
  assert.equal(passage.sight,20);
  net.walls.push({id:"manual"});
  const guard={id:"resident",actorLink:true,actor:{system:{hp:13}},x:300,y:200};
  net.tokens.push(guard);
  net.flags[ns].ownerTokenId=guard.id;
  const first=net.tokens.find(t=>kind(t)==="password").id;
  const token={id:"avatar",flags:{[ns]:{runId:"session"}},async delete(){net.tokens.splice(net.tokens.indexOf(this),1);}};
  net.tokens.push(token);
  net.flags[ns].run={id:"session",avatarId:"avatar",opened:true,grants:[],watchers:[]};
  ice.system.stats.rez.value=3;
  draft.name="Revised";
  draft=await saveArchitecture(arch,draft);
  assert.equal(needsRebuild(net,arch),false);
  draft.floors[0].objects[0].dv="12";
  await saveArchitecture(arch,draft);
  assert.equal(needsRebuild(net,arch),true);
  assert.notEqual(net.flags[ns].builtLayout.floors[0].objects[0].dv,"12");
  assert.equal(net.tokens.includes(token),true);
  assert.equal(net.flags[ns].run.id,"session");
  assert.equal(passage.move,0);
  assert.ok(net.tokens.has(first));
  assert.equal(hooks.updateItem,undefined);
  await rebuildNetSpaceScene(net,arch);
  assert.equal(needsRebuild(net,arch),false);
  assert.equal(needsRebuild(other,arch),true);
  assert.equal(net.flags[ns].builtLayout.floors[0].objects[0].dv,"12");
  assert.equal(net.tokens.includes(token),false);assert.equal(net.flags[ns].run,undefined);
  assert.equal(net.tokens.get(net.flags[ns].ownerTokenId),guard);
  assert.deepEqual([guard.actor.system.hp,guard.x,guard.y],[13,300,200]);
  assert.ok(net.walls.has("manual"));
  assert.equal(net.walls.filter(w=>w.door).length,0);
  assert.equal(net.walls.find(w=>get(w,prefix+"generated.kind")==="passage").move,20);
  assert.equal(net.tokens.has(first),false);assert.equal(ice.system.stats.rez.value,3);
  assert.equal(net.tokens.has(firstRoot.id),false);
  assert.equal(rootIn(net).actorId,firstRoot.actorId);
  assert.equal(net.tokens.filter(t=>kind(t)==="file").length,1);
});

test("custom objects, multiple slots, and the Root on a fork come from the saved architecture; failed builds can retry",async()=>{
  const {net,arch}=fixture();const d=readArchitecture(arch);
  game.settings={get:(_module,key)=>key==="objectCatalog" ? {custom:[],overrides:{"ice-asp":{actorUuid:"Actor.asp"}}} : undefined};
  const source={uuid:"Actor.asp",type:"blackIce",img:"asp.webp",getTokenDocument:async options=>({
    toObject:()=>({...options,actorId:"asp",texture:{src:"asp.webp",scaleX:-1,scaleY:1}})
  })};
  game.actors=[source];
  const branch=addFloor(d,d.floors[0].id,"branch");
  d.rootId=branch.id;
  branch.objects.push(...["demon-imp","ice-asp"].map((kind,i)=>({id:"placement"+i,kind,dv:"N/A",description:"",blackice:"--",properties:{}})));
  await saveArchitecture(arch,d);
  const create=net.createEmbeddedDocuments;
  net.createEmbeddedDocuments=async function(type,docs){return create.call(this,type,type==="Token"?docs.slice(0,1):docs);};
  await assert.rejects(rebuildScene(net,arch,"one"),/every NET token/);
  assert.equal(get(net,prefix+"builtRevision"),undefined);
  net.createEmbeddedDocuments=async function(type,docs) {
    const created=await create.call(this,type,docs);
    if (type==="Token") for (const token of created) if (get(token,prefix+"generatedIce")) token.actor=actor(1,12);
    return created;
  };
  await rebuildScene(net,arch,"one");
  const imp=net.tokens.find(t=>kind(t)==="demon-imp"),asp=net.tokens.find(t=>get(t,prefix+"generatedIce.kind")==="ice-asp");
  assert.equal(asp.actorLink,false);
  assert.equal(asp.actor.system.stats.rez.value,12);
  assert.equal(asp.actorId,"asp");
  assert.equal(asp.width,1);
  assert.equal(asp.height,1);
  assert.deepEqual(asp.texture,{src:"asp.webp",scaleX:-0.9,scaleY:0.9});
  assert.equal(asp.delta?.img,undefined);
  assert.equal(net.tiles.some(t=>kind(t)==="ice-asp"),false);
  game.actors=[];
  await assert.rejects(rebuildScene(net,arch,"missing"),/Object Catalog/);
  assert.ok(net.tokens.has(asp.id));
  game.actors=[source];
  await rebuildScene(net,arch,"again");
  assert.equal(net.tokens.length,5);
  assert.equal(net.tokens.has(asp.id),false);
  assert.equal(imp.x,asp.x);
  assert.equal(imp.y+imp.height*net.grid.size,asp.y);
  const root = rootIn(net);
  assert.equal(get(root,prefix+"generatedRoot.floorId"),branch.id);
  assert.equal(get(net,prefix+"runMap.rootFloorId"),branch.id);
  assert.equal(roomAt(net,root.x+net.grid.size/2,root.y+net.grid.size/2)?.id,branch.id);
  assert.ok([imp,asp].every(object=>object.x!==root.x || object.y!==root.y));
  assert.equal(net.tokens.filter(t=>kind(t)==="password").length,1);
  assert.equal(net.tiles.length,0);
  assert.equal(passwordInfo(net),null);
});

test("NET floor Regions preserve surviving behaviors and remove the old Root chamber",async()=>{
  const {net,arch}=fixture();
  net.width=2100;
  const manual=regionData({id:"manual",shapes:[{x:0,y:0,width:2100,height:900}]});
  const chamber=regionData({id:"old-root",shapes:[{x:1800,y:300,width:220,height:330}],flags:{[ns]:{floorId:"root"}}});
  net.regions.push(manual,chamber);
  const draft=readArchitecture(arch);
  await saveArchitecture(arch,draft);
  await rebuildScene(net,arch,"regions-first");
  const {rooms}=get(net,prefix+"runMap");
  const [entry,end]=rooms;
  assert.equal(rooms.length,2);
  assert.equal(net.regions.length,3);
  assert.equal(net.regions.get(chamber.id),undefined);
  assert.equal(get(net,prefix+"runMap.rootFloorId"),end.id);
  for (const room of rooms) {
    assert.equal(room.bounds,undefined);
    assert.equal(roomAt(net,room.x+net.grid.size/2,room.y+net.grid.size/2)?.id,room.id);
  }
  const entryRegion=net.regions.get(entry.regionId);
  const behavior={id:"entry-behavior"};
  entryRegion.behaviors=[behavior];
  const lastShape=net.regions.get(end.regionId).shapes[0];
  assert.equal(roomAt(net,lastShape.x+lastShape.width+25,end.y+net.grid.size/2),undefined);
  entryRegion.shapes[0].y+=300;
  assert.equal(roomAt(net,entry.x+50,entry.y+50),undefined);
  await rebuildScene(net,arch,"regions-repair");
  assert.equal(roomAt(net,entry.x+50,entry.y+50)?.id,entry.id);
  assert.equal(net.regions.get(entry.regionId).behaviors[0],behavior);
  const revised=readArchitecture(arch);
  removeFloor(revised,end.id);
  await saveArchitecture(arch,revised);
  await rebuildScene(net,arch,"regions-remove");
  assert.equal(net.regions.get(end.regionId),undefined);
  assert.equal(get(net,prefix+"runMap.rootFloorId"),entry.id);
  const root = rootIn(net);
  assert.equal(roomAt(net,root.x+net.grid.size/2,root.y+net.grid.size/2)?.id,entry.id);
  assert.ok(root.x!==entry.x || root.y!==entry.y);
  assert.equal(net.regions.get(entry.regionId).behaviors[0],behavior);
  assert.equal(net.regions.get("manual"),manual);
  assert.equal(net.regions.length,2);
});

test("upgrading a generated scene captures its baseline without ending the run",async()=>{
  const {net,arch}=fixture();
  globalThis.Item=class {};
  Object.setPrototypeOf(arch,Item.prototype);
  globalThis.fromUuid=async uuid=>uuid===arch.uuid ? arch : null;
  const hooks={};
  globalThis.Hooks={on:(key,fn)=>{hooks[key]=fn;},once:(key,fn)=>{hooks[key]=fn;}};
  globalThis.ui={notifications:{error:msg=>assert.fail(msg)}};
  registerSceneRebuilds();
  await rebuildNetSpaceScene(net,arch);
  delete net.flags[ns].builtLayout;
  net.flags[ns].run={id:"live"};
  await hooks.ready();
  assert.equal(needsRebuild(net,arch),false);
  assert.equal(net.flags[ns].run.id,"live");
  const draft=readArchitecture(arch);
  draft.floors[0].objects[0].dv="12";
  await saveArchitecture(arch,draft);
  await hooks.userConnected();
  assert.equal(needsRebuild(net,arch),true);
});

test("adding a manual Black ICE token saves and tags it in place, then rebuilds it once",async()=>{
  const {net,arch}=fixture();
  globalThis.Item=class {};
  Object.setPrototypeOf(arch,Item.prototype);
  globalThis.fromUuid=async uuid=>uuid===arch.uuid ? arch : null;
  const hooks={};
  globalThis.Hooks={on:(name,callback)=>{hooks[name]=callback;},once(){}};
  registerSceneRebuilds();
  const actor={id:"wisp",uuid:"Actor.wisp",type:"blackIce",img:"wisp.webp",
    async getTokenDocument(options) {
      return {toObject:()=>({...options,actorId:this.id,texture:{scaleX:1,scaleY:1,src:this.img,...options.texture}})};
    }};
  game.actors.push(actor);
  game.settings={get:(_module,key)=>key==="objectCatalog" ? {custom:[],overrides:{"ice-wisp":{actorUuid:actor.uuid}}} : undefined};
  const draft=readArchitecture(arch);
  await saveArchitecture(arch,draft);
  const revision=get(arch,prefix+"rebuildRevision");
  await rebuildScene(net,arch,revision);
  const floor=mapFor(net).rooms[1];
  const manual={id:"manual-wisp",parent:net,actor,actorId:actor.id,actorLink:true,name:"Side Wisp",x:floor.x,y:floor.y,
    width:1,height:1,sight:{enabled:false},flags:{other:{keep:true}},texture:{src:"custom-wisp.webp"},
    get _source(){return this;},
    getCenterPoint({x,y}){return {x:x+net.grid.size/2,y:y+net.grid.size/2,elevation:0};},
    toObject(){return {_id:this.id,actorId:this.actorId,flags:this.flags,x:this.x,y:this.y};},update};
  net.tokens.push(manual);
  net.flags[ns].run={members:[{id:"live",userId:"runner",avatarId:"runner-token"}],opened:false,watchers:[],grants:[],baseline:[]};
  let fail=true;
  arch.update=async function(changes,options) {
    if (fail) throw Error("Save failed");
    return update.call(this,changes);
  };
  await assert.rejects(addTokenToNetFloor(manual),/Save failed/);
  assert.equal(get(manual,prefix+"generatedIce"),undefined);
  assert.equal(manual.actorLink,true);
  assert.deepEqual(net.flags[ns].run.baseline,[]);
  fail=false;
  await addTokenToNetFloor(manual);
  const placed=get(manual,prefix+"generatedIce");
  assert.equal(placed.floorId,floor.id);
  assert.equal(manual.actorLink,false);
  assert.equal(manual.flags.other.keep,true);
  assert.equal(net.flags[ns].run.baseline[0]._id,manual.id);
  assert.equal(get(arch,prefix+"rebuildRevision"),revision);
  const row=readArchitecture(arch).floors.find(candidate=>candidate.id===floor.id).objects.find(candidate=>candidate.id===placed.objectId);
  assert.deepEqual(row.properties,{name:"Side Wisp",artwork:"custom-wisp.webp"});
  await assert.rejects(addTokenToNetFloor(manual),/manually placed/);

  delete net.flags[ns].run;
  await rebuildScene(net,arch,"after-adoption");
  assert.equal(net.tokens.has(manual.id),false);
  const rebuilt=net.tokens.filter(token=>get(token,prefix+"generatedIce.objectId")===placed.objectId);
  assert.equal(rebuilt.length,1);
  assert.equal(rebuilt[0].name,"Side Wisp");
  assert.equal(rebuilt[0].texture.src,"custom-wisp.webp");
});

test("NET builds cap an inherited oversized grid and use the capped geometry",async()=>{
  const {net,arch}=fixture();
  net.grid.size=192;
  const native={id:"native",x:384,y:384,width:576,height:576,
    texture:{src:"systems/cyberpunk-red-core/tiles/netarch/WebP/PasswordDV8.webp"}};
  net.tiles.push(native);
  await rebuildScene(net,arch,"capped-grid");
  assert.equal(net.grid.size,110);
  assert.equal(net.tiles.has(native.id),false);
  assert.ok(net.tokens.every(token=>token.width===1 && token.height===1));
  const map=get(net,prefix+"runMap");
  for (const room of map.rooms) {
    assert.equal(roomAt(net,room.x+55,room.y+55)?.id,room.id);
    assert.equal(net.regions.get(room.regionId).shapes[0].width,220);
  }
  const draft=readArchitecture(arch);
  for (let count=0;count<3;count++) addFloor(draft,draft.floors.at(-1).id,"continue");
  const expanded=await saveArchitecture(arch,draft);
  await rebuildScene(net,arch,"more-floors");
  assert.ok(net.grid.size<110 && net.grid.size>CONST.GRID_MIN_SIZE);
  assert.equal(net.width,1300);
  assert.ok(net.tokens.every(token=>token.width===1 && token.height===1));
  for (let count=0;count<3;count++) removeFloor(expanded,expanded.floors.at(-1).id);
  await saveArchitecture(arch,expanded);
  await rebuildScene(net,arch,"fewer-floors");
  assert.equal(net.grid.size,110);
  net.width=300;
  await rebuildScene(net,arch,"minimum-grid");
  assert.equal(net.grid.size,CONST.GRID_MIN_SIZE);
  assert.ok(net.width>300);
});

test("background selection applies on rebuild with the preset's layout and preserves legacy settings",async()=>{
  const {net,arch,body}=fixture();
  net.background.src="worlds/test/manual.webp";
  const draft=readArchitecture(arch);
  draft.entranceSide="right";
  draft.gridColor="#aa0000";
  await saveArchitecture(arch,draft);
  await rebuildScene(net,arch,"legacy");
  assert.equal(net.background.src,"worlds/test/manual.webp");
  assert.equal(net.grid.color,"#aa0000");
  const legacy=mapFor(net);
  assert.ok(legacy.rooms[0].x>legacy.rooms[1].x);
  const selected=readArchitecture(arch);
  selected.background={id:"studio",name:"Studio",src:"worlds/test/studio.webm"};
  addFloor(selected,selected.floors[0].id,"branch");
  await saveArchitecture(arch,selected);
  await rebuildScene(net,arch,"selected");
  assert.equal(net.background.src,"worlds/test/studio.webm");
  assert.equal(mapFor(net).floorColor,null);
  const edgeMargin=205;
  game.settings={get:(_ns,key)=>key==="sceneBackgrounds"?[{...selected.background,src:"worlds/test/revised.webp",
    entranceSide:"top",gridColor:"#336699",floorColor:"#ff9a32",edgeMargin}]:undefined};
  await rebuildScene(net,arch,"updated-preset");
  assert.equal(net.background.src,"worlds/test/revised.webp");
  assert.equal(net.grid.color,"#336699");
  assert.equal(mapFor(net).floorColor,"#ff9a32");
  assert.equal(net.grid.size,61);
  assert.equal(net.width,1300);
  assert.equal(net.height,900);
  const rooms=mapFor(net).rooms;
  assert.ok(rooms[0].y<rooms[1].y);
  for (const room of rooms) {
    const {x:left,y:top,width,height}=net.regions.get(room.regionId).shapes[0];
    const right=left+width, bottom=top+height;
    assert.ok(left>=edgeMargin && top>=edgeMargin && right<=net.width-edgeMargin && bottom<=net.height-edgeMargin);
    for (const coordinate of [left,top,right,bottom]) assert.equal(coordinate%net.grid.size,0);
  }
  game.settings={get:(_ns,key)=>key==="sceneBackgrounds"?[{...selected.background,entranceSide:"top",floorColor:null}]:undefined};
  await rebuildScene(net,arch,"reset-floor-color");
  assert.equal(mapFor(net).floorColor,null);
  assert.equal(body.background.src,"");
});
test("the Meatspace Background choice follows the linked image on rebuild and clears its effect when changed",async()=>{
  const {meatspaceBackground,meatspaceBackgroundFlag,archiveBackground}=await import("../dist/scripts/architecture-backgrounds.js");
  const {net,body,arch}=fixture();
  body.background.src="worlds/test/street.webp";
  const draft=readArchitecture(arch);
  draft.background=meatspaceBackground;
  await saveArchitecture(arch,draft);
  await rebuildScene(net,arch,"street");
  assert.equal(net.background.src,body.background.src);
  assert.equal(get(net,meatspaceBackgroundFlag),"worlds/test/street.webp");
  body.background.src="worlds/test/backroom.webp";
  await rebuildScene(net,arch,"backroom");
  assert.equal(net.background.src,"worlds/test/backroom.webp");
  assert.equal(get(net,meatspaceBackgroundFlag),"worlds/test/backroom.webp");
  body.background.src="";
  await rebuildScene(net,arch,"missing-image");
  assert.equal(net.background.src,archiveBackground.src);
  assert.equal(get(net,meatspaceBackgroundFlag),null);
  body.background.src="worlds/test/street.webp";
  await rebuildScene(net,arch,"restored-image");
  const next=readArchitecture(arch);
  next.background={id:"custom",name:"Custom",src:"worlds/test/net.webp"};
  await saveArchitecture(arch,next);
  await rebuildScene(net,arch,"custom");
  assert.equal(net.background.src,"worlds/test/net.webp");
  assert.equal(get(net,meatspaceBackgroundFlag),null);
  assert.equal(body.background.src,"worlds/test/street.webp");
});
test("Link here creates a missing NET map, reuses a generated map and preserves existing links", async()=>{
  const {linkArchitectureHere,clearLinks,linksFor}=await import("../dist/scripts/run.js");
  const {arch,net,other,body}=fixture();
  globalThis.CONST.GRID_TYPES={SQUARE:1};
  globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS={NONE:0};
  game.scenes=new Collection(body);
  let created=0;
  globalThis.Scene={async createDocuments([data]){
    created++;
    Object.assign(net,data);
    game.scenes.push(net);
    return [net];
  }};
  await Promise.all([linkArchitectureHere(body,arch),linkArchitectureHere(body,arch)]);
  assert.equal(created,1);
  assert.deepEqual(linksFor(net),{architectureUuid:arch.uuid,meatspaceSceneUuid:body.uuid});
  assert.ok(net.tokens.length && net.walls.length);
  assert.equal(net.tiles.length,0);
  assert.equal(net.navigation,false);
  assert.equal(net.active,false);
  assert.equal(net.background.src,"modules/pneuma-nettools/assets/S0L-TheNet-Archive-192px-4k.webp");
  other.flags={};
  game.scenes.push(other);
  await assert.rejects(linkArchitectureHere(other,arch),/already linked/);
  await clearLinks(net);
  assert.equal(linksFor(net),null);
  await linkArchitectureHere(other,arch);
  assert.equal(linksFor(net).meatspaceSceneUuid,other.uuid);
  assert.equal(created,1);
});

test("Create NetArch numbers item and scene together, inherits the folder and rolls back a failed link",async()=>{
  const {createNetArch,clearLinks,linksFor}=await import("../dist/scripts/run.js");
  const {arch,body}=fixture();
  body.name="HQ [B]";
  body.folder={id:"downtown"};
  game.scenes=new Collection(body);
  game.items=new Collection();
  CONST.GRID_TYPES={SQUARE:1};
  CONST.DOCUMENT_OWNERSHIP_LEVELS={NONE:0};
  let failLink=false;
  globalThis.Item={async create(data){
    const item={...arch,...data,uuid:"Item."+ ++serial,async delete(){game.items.splice(game.items.indexOf(this),1);}};
    game.items.push(item);
    return item;
  }};
  globalThis.Scene={async createDocuments([data]){
    const id=String(++serial);
    const net={...body,...data,id,uuid:"Scene."+id,tiles:new Collection(),walls:new Collection(),tokens:new Collection(),regions:new Collection(),
      async update(changes){
        if(failLink && changes[prefix+"links"]) throw Error("Link failed");
        return update.call(this,changes);
      },
      async delete(){game.scenes.splice(game.scenes.indexOf(this),1);}
    };
    game.scenes.push(net);
    return [net];
  }};
  const created=await Promise.all([createNetArch(body),createNetArch(body)]);
  assert.deepEqual(created,Array.from(game.items,item=>item.uuid));
  const first=game.scenes[1], second=game.scenes[2];
  assert.deepEqual(Array.from(game.items,i=>i.name),["HQ [B]-NetArch(1)","HQ [B]-NetArch(2)"]);
  for(const [i,net] of [first,second].entries()){
    assert.equal(net.name,game.items[i].name);
    assert.equal(net.folder,"downtown");
    assert.equal(net.active,false);
    assert.ok(rootIn(net));
    assert.deepEqual(linksFor(net),{architectureUuid:game.items[i].uuid,meatspaceSceneUuid:body.uuid});
  }
  await assert.rejects(createNetArch(first),/meatspace/);
  await assert.rejects(createNetArch(body,"   "),/Enter a name/);
  game.items.push({name:"HQ [B]-NetArch(5)"});
  body.folder=null;
  failLink=true;
  await assert.rejects(createNetArch(body),/Link failed/);
  assert.equal(game.scenes.length,3);
  assert.equal(game.items.length,3);
  failLink=false;
  await createNetArch(body);
  assert.equal(game.scenes.at(-1).name,"HQ [B]-NetArch(6)");
  assert.equal(game.scenes.at(-1).folder,null);
  await createNetArch(body,"  Security Vault  ");
  const named=game.scenes.at(-1);
  assert.equal(named.name,"Security Vault");
  assert.equal(game.items.at(-1).name,named.name);
  assert.equal(linksFor(named).architectureUuid,game.items.at(-1).uuid);
  await clearLinks(first);
  assert.equal(linksFor(first),null);
  assert.equal(linksFor(second).meatspaceSceneUuid,body.uuid);
  assert.equal(linksFor(named).meatspaceSceneUuid,body.uuid);
  game.user.isGM=false;
  await assert.rejects(createNetArch(body),/Only a GM/);
});

test("each starting side centers the entrance and sends the main branch inward on a padded scene", async()=>{
  for (const [side,dx,dy] of [["left",1,0],["top",0,1],["right",-1,0],["bottom",0,-1]]) {
    const {net,arch:item}=fixture();
    net.dimensions={sceneX:200,sceneY:300};
    net.width=2310;net.height=1650;
    const draft=readArchitecture(item);
    assert.equal(draft.entranceSide,"left");
    draft.entranceSide=side;
    await saveArchitecture(item,draft);
    assert.equal(readArchitecture(item).entranceSide,side);
    await rebuildScene(net,item,"build-"+side);
    const map=mapFor(net);
    const floor=map.rooms.find(room=>room.id===map.entryId);
    const entry={x:floor.x+net.grid.size/2,y:floor.y+net.grid.size/2};
    const midX=200+net.width/2,midY=300+net.height/2;
    if (dx) {
      assert.equal(entry.y,midY);
      assert.equal(entry.x,dx>0 ? 200+2.5*net.grid.size : 200+net.width-2.5*net.grid.size);
    } else {
      assert.equal(entry.x,midX);
      assert.equal(entry.y,dy>0 ? 300+2.5*net.grid.size : 300+net.height-2.5*net.grid.size);
    }
    const root=rootIn(net);
    const rootFloor=roomAt(net,root.x+net.grid.size/2,root.y+net.grid.size/2);
    const file=net.tokens.find(t=>kind(t)==="file");
    assert.equal(rootFloor.id,get(file,prefix+"generatedObject.floorId"));
    assert.ok(root.x!==rootFloor.x || root.y!==rootFloor.y);
    assert.ok(root.x!==file.x || root.y!==file.y);
    assert.deepEqual([rootFloor.x-floor.x,rootFloor.y-floor.y],[dx*2*net.grid.size,dy*2*net.grid.size]);
  }
});

test("Root uses the bottom-right square in every orientation, including expanded and full floors",async()=>{
  const {floorPlan,roomDocuments}=await import("../dist/scripts/architecture-rooms.js");
  fixture();
  const main={id:"main",parentId:null,depth:1,branch:"a",objects:[]};
  const fork={id:"fork",parentId:"main",depth:2,branch:"b",objects:[]};
  for (const side of ["left","right","top","bottom"]) {
    for (const rootId of ["main","fork"]) {
      main.objects=[]; fork.objects=[];
      const rootFloor=rootId==="main"? main : fork;
      rootFloor.objects=["password","file","controlnode"].map(kind=>({id:kind,kind,properties:{}}));
      const draft={floors:[main,fork],rootId,entranceSide:side};
      const {root,rooms,objects}=roomDocuments(floorPlan(draft),100,50,80);
      const room=rooms.find(candidate=>candidate.id===rootId);
      const [left,top,right,bottom]=room.bounds;
      assert.deepEqual([root.x,root.y],[right-100,bottom-100]);
      const positions=[root,room,...objects].map(({x,y})=>[x,y]);
      assert.equal(new Set(positions.map(position=>position.join())).size,positions.length);
      assert.ok(positions.every(([x,y])=>x>=left && x<right && y>=top && y<bottom));
      assert.deepEqual(objects.map(object=>object.slot),[0,1,2]);
    }
  }
});

test("a failed map publication rolls back, and interrupted cleanup resumes the published generation",async()=>{
  const {net,arch}=fixture();
  await rebuildScene(net,arch,"first");
  const old=net.tokens.map(token=>token.id),oldWalls=net.walls.map(wall=>wall.id);
  const updateScene=net.update;
  net.update=async function(changes,...options) {
    if (changes[prefix+"builtRevision"]==="veto") return;
    if (changes[prefix+"builtRevision"]) throw Error("map update failed");
    return updateScene.call(this,changes,...options);
  };
  await assert.rejects(rebuildScene(net,arch,"second"),/map update failed/);
  await assert.rejects(rebuildScene(net,arch,"veto"),/did not publish/);
  assert.deepEqual(net.tokens.map(token=>token.id),old);
  assert.deepEqual(net.walls.map(wall=>wall.id),oldWalls);
  assert.equal(get(net,prefix+"builtRevision"),"first");
  net.update=updateScene;
  const remove=net.deleteEmbeddedDocuments;
  net.deleteEmbeddedDocuments=async function(type,ids) {
    if (type==="Wall") throw Error("wall cleanup failed");
    return remove.call(this,type,ids);
  };
  await assert.rejects(rebuildScene(net,arch,"second"),/wall cleanup failed/);
  assert.equal(get(net,prefix+"builtRevision"),"second");
  const replacement=net.tokens.map(token=>token.id);
  net.deleteEmbeddedDocuments=remove;
  await rebuildScene(net,arch,"second");
  assert.deepEqual(net.tokens.map(token=>token.id),replacement);
  assert.ok(oldWalls.every(id=>!net.walls.has(id)));
  assert.equal(get(net,prefix+"rebuildCleanup"),undefined);
});

test("passage refresh skips Region checks for non-password objects on a 60-floor map",()=>{
  const {net}=fixture();
  let checks=0;
  const rooms=Array.from({length:60},(_,i)=>({id:String(i),regionId:"r"+i}));
  set(net,prefix+"runMap",{rooms});
  for (const [i,room] of rooms.entries()) {
    net.regions.push({id:room.regionId,testPoint:({x})=>{checks++;return Math.floor(x/100)===i;}});
    net.tokens.push({id:"file"+i,x:i*100,y:0,get _source(){return this;},getCenterPoint:()=>({x:i*100+50,y:50}),
      flags:{[ns]:{generatedObject:{kind:"file",floorId:room.id}}}});
    if (i) net.walls.push({id:"wall"+i,move:20,flags:{[ns]:{generated:{kind:"passage",source:String(i-1)}}}});
  }
  assert.equal(passageMovementUpdates(net,[]).length,59);
  assert.equal(checks,0);
});

test("effect cleanup indexes once, tracks new effects, and skips unrelated actors on later ticks",async()=>{
  fixture();
  const {registerNetEffects}=await import("../dist/scripts/net-effects.js");
  const hooks={};
  globalThis.Hooks={on:(name,fn)=>{hooks[name]=fn;},once:(name,fn)=>{hooks[name]=fn;}};
  globalThis.Actor=class {
    constructor(id){this.uuid=id;this.current=[];this.reads=0;}
    get effects(){this.reads++;return this.current;}
    async deleteEmbeddedDocuments(_type,ids){this.current=this.current.filter(effect=>!ids.includes(effect.id));}
  };
  const actors=Array.from({length:1000},(_,i)=>new Actor("Actor."+i));
  game.actors=actors;game.time={worldTime:0};
  const target=actors[999];
  const effect={id:"timed",parent:target,flags:{[ns]:{netEffect:{untilTime:1}}}};
  registerNetEffects();
  await hooks.ready();
  const before=actors[0].reads;
  target.current.push(effect);
  hooks.createActiveEffect(effect);
  game.time.worldTime=2;
  await hooks.updateWorldTime();
  await hooks.updateWorldTime();
  assert.deepEqual(target.effects,[]);
  assert.equal(actors[0].reads,before);
});

test("Combat Tools indexes NET effects and only the active GM expires them",async()=>{
  fixture();
  const hooks=new Map();
  globalThis.Hooks={on:(name,fn)=>hooks.set(name,fn),once:(name,fn)=>hooks.set(name,fn)};
  const actor={uuid:"Actor.runner",effects:[
    {id:"vrizzbolt",flags:{[ns]:{netEffect:{untilTime:2}}}},
    {id:"other",flags:{}},
  ],async deleteEmbeddedDocuments(type,ids){
    assert.equal(type,"ActiveEffect");
    this.effects=this.effects.filter(effect=>!ids.includes(effect.id));
  }};
  let collects=0;
  game.modules=new Map([["pneuma-combattools",{active:true,api:{registerExpiryIndex(matches){
    assert.equal(matches(actor),true);
    assert.equal(matches({effects:[]}),false);
    return ()=>{collects++;return [actor];};
  }}}]]);
  game.time={worldTime:3};
  const {registerNetEffects}=await import("../dist/scripts/net-effects.js");
  registerNetEffects();
  assert.equal(hooks.has("createActiveEffect"),false);
  game.user.isActiveGM=false;
  await hooks.get("updateWorldTime")();
  assert.equal(collects,0);
  game.user.isActiveGM=true;
  await hooks.get("userConnected")();
  assert.equal(collects,1);
  assert.deepEqual(actor.effects.map(effect=>effect.id),["other"]);
});
