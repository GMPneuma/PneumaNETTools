import assert from "node:assert/strict";
import test from "node:test";
import { registerNetFloorDisplay, registerNetObjectDetection } from "../dist/scripts/net-floor-display.js";
import { onGMQueue } from "../dist/scripts/run-channel.js";
import { netTokenVisibility } from "../dist/scripts/net-view.js";
import { spectatorSight } from "../dist/scripts/run-party.js";

class Container {
  children=[];
  addChild(child){this.children.push(child);child.parent=this;return child;}
  destroy(){this.destroyed=true;this.parent.children=this.parent.children.filter(child=>child!==this);}
}
class Graphics extends Container {
  rectangles=[];
  strokes=[];
  fills=[];
  position={set:(x,y)=>{this.x=x;this.y=y;}};
  scale={set:(value)=>{this.displayScale=value;}};
  lineStyle(...style){this.strokes.push(style);return this;}
  beginFill(...style){this.fills.push(style);return this;}
  endFill(){return this;}
  drawRoundedRect(...dimensions){this.rectangles.push(dimensions);return this;}
  drawCircle(){return this;}
  moveTo(){return this;}
  lineTo(){return this;}
}
class Text {
  width=65;
  get height(){return 14*this.text.split("\n").length;}
  position={set(){}};
  constructor(text){this.text=text;}
}

class TokenPlaceable {
  constructor(document){this.document=document;}
}
class TokenDocument {
  _prepareDetectionModes(){this.detectionModes=[{id:"basicSight"}];}
}
class DetectionMode {
  static DETECTION_TYPES={OTHER:3};
  constructor(config){Object.assign(this,config);}
  _canDetect(){return true;}
}

test("players, spectators and GM preview share exploration and Pathfinder while GM overview sees all",async()=>{
  globalThis.PIXI={Container,Graphics,Text,Filter:class {}};
  globalThis.foundry={
    utils:{getProperty:(doc,path)=>path.split(".").reduce((parent,key)=>parent?.[key],doc)},
    canvas:{
      primary:{PrimaryGraphics:Graphics},
      groups:{PrimaryCanvasGroup:{BACKGROUND_ELEVATION:0,SORT_LAYERS:{DRAWINGS:600,TOKENS:700}}},
      perception:{DetectionMode}
    }
  };
  const hooks={};
  globalThis.Hooks={on:(name,callback)=>{hooks[name]=callback;}};
  const ns="pneuma-nettools";
  const member={id:"run",avatarId:"avatar",userId:"runner"};
  const other={id:"other-run",avatarId:"other-avatar",userId:"other-runner"};
  const rooms=[["entry",1,0],["second",2,300],["terminal",3,600]].map(([id,depth,x])=>({
    id,depth,x,y:0,branch:"a",regionId:id+"-region"
  }));
  const scene={
    id:"net",width:1000,height:300,grid:{size:100,distance:2},tokens:new Map(),
    flags:{[ns]:{run:{members:[member,other],opened:false,watchers:["spectator"],grants:[]},runMap:{rooms,rootFloorId:"terminal"}}},
    async update(changes){
      for (const [path,value] of Object.entries(changes)) this.flags[ns].run[path.split(".").at(-1)]=value;
      hooks.updateScene(this,changes);
    },
    regions:new Map(rooms.map(room=>[room.regionId,{
      bounds:{left:room.x,top:0,right:room.x+200,bottom:300},
      testPoint:({x,y})=>x>=room.x && x<room.x+200 && y>=0 && y<300
    }]))
  };
  const avatar={
    id:"avatar",parent:scene,x:0,_source:{x:0,y:0,elevation:0,width:1,height:1,shape:0},
    flags:{[ns]:{runId:"run",visitedFloors:["entry"]}},
    getCenterPoint(position={}){return {x:(position.x??this.x)+50,y:(position.y??0)+50,elevation:position.elevation??0};},
    async update(changes) {
      this.flags[ns].visitedFloors=changes["flags."+ns+".visitedFloors"];
      hooks.updateToken(this,changes);
      return this;
    }
  };
  scene.tokens.set(avatar.id,avatar);
  const otherAvatar={...avatar,id:other.avatarId,_source:{...avatar._source},flags:{[ns]:{runId:"other-run",visitedFloors:["entry"]}}};
  scene.tokens.set(other.avatarId,otherAvatar);
  const passage={id:"passage",c:[200,0,200,300],flags:{[ns]:{generated:{kind:"passage",source:"entry",destination:"second"}}}};
  const onward={id:"onward",c:[500,0,500,300],flags:{[ns]:{generated:{kind:"passage",source:"second",destination:"terminal"}}}};
  scene.walls=Object.assign([passage,onward],{get(id){return this.find(wall=>wall.id===id);}});
  const unrevealedMesh={renderable:true};
  scene.tiles=new Map();
  const netFile={id:"file",x:300,y:0,width:100,height:100,elevation:0,
    flags:{[ns]:{generated:{kind:"file",floorId:"second"}}},object:{mesh:unrevealedMesh}};
  scene.tiles.set(netFile.id,netFile);
  // Foundry collections iterate their documents rather than [key, value] pairs.
  scene.tiles[Symbol.iterator]=scene.tiles.values;
  globalThis.CONFIG={Canvas:{detectionModes:{}},Token:{objectClass:TokenPlaceable,documentClass:TokenDocument}};
  registerNetObjectDetection();
  for (const token of [avatar,otherAvatar]) TokenDocument.prototype._prepareDetectionModes.call(token);
  const [mode]=Object.values(CONFIG.Canvas.detectionModes);
  assert.equal(mode.walls,false);
  assert.equal(mode.angle,false);
  const filter=mode.constructor.getDetectionFilter();
  assert.ok(filter instanceof PIXI.Filter);
  assert.equal(mode.constructor.getDetectionFilter(),filter);
  assert.deepEqual(avatar.detectionModes,[{id:"basicSight"},{id:mode.id,enabled:true,range:22}]);
  const netObject={id:"obj",parent:scene,_source:{x:300,y:0,elevation:0},getCenterPoint:avatar.getCenterPoint,
    flags:{[ns]:{generatedObject:{kind:"file",floorId:"second"}}}};
  const wisp=(id,floorId,x)=>({...netObject,id,_source:{x,y:0,elevation:0},
    flags:{[ns]:{generatedIce:{kind:"ice-wisp",floorId}}}});
  const lobbyWisp=wisp("lobby-wisp","entry",100);
  const branchWisp=wisp("branch-wisp","second",300);
  const shade={...wisp("branch-shade","second",300),actor:{type:"blackIce"},
    flags:{[ns]:{generatedIce:{kind:"ice-shade",floorId:"second"}}}};
  const detects=(source=avatar,target=netObject)=>
    mode._canDetect({object:new TokenPlaceable(source)},new TokenPlaceable(target));
  const view=new Container();
  const primary=new Container();
  let visionUpdates=0;
  globalThis.canvas={scene,primary,interface:view,ready:true,perception:{update(){visionUpdates++;}}};
  globalThis.game={user:{id:"runner",isActiveGM:false}};
  registerNetFloorDisplay();
  const labels=()=>view.children.flatMap(layer=>layer.children
    .filter(child=>child instanceof Text).map(child=>[child.text,child.alpha]));
  const markers=()=>view.children.flatMap(layer=>layer.children.filter(child=>child instanceof Graphics)
    .map(({x,y,rotation})=>[x,y,rotation]));
  hooks.canvasReady();
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",1]]);
  assert.equal(view.children[0].eventMode,"none");
  assert.deepEqual(markers(),[[200,150,0]]);
  assert.equal(detects(),false);
  assert.equal(detects(avatar,lobbyWisp),true);
  assert.equal(detects(avatar,branchWisp),false);
  assert.equal(unrevealedMesh.renderable,false);
  assert.equal(primary.children.length,1);
  assert.equal(primary.children[0].sortLayer,600);
  assert.equal(primary.children[0].elevation,0);
  assert.equal(primary.children[0].rectangles.length,2);
  assert.deepEqual(primary.children[0].rectangles[0],[2,2,196,296,3]);
  assert.equal(primary.children[0].rectangles[1][3],38);

  assert.equal(visionUpdates,1);
  const passwordPlaceable=Object.assign(new Container(),{w:100,h:100,mesh:{alpha:0.8}});
  const password={...netObject,id:"pass",hidden:false,object:passwordPlaceable,
    flags:{[ns]:{generatedObject:{kind:"password",floorId:"entry"}}}};
  scene.tokens.set(password.id,password);
  assert.equal(passwordPlaceable.children.length,0);
  hooks.updateScene(scene,{["flags."+ns+".run.members"]:[member,other]});
  scene.flags[ns].run.shared={unlocked:["pass"]};
  hooks.updateScene(scene,{["flags."+ns+".run.shared.unlocked"]:["pass"]});
  await Promise.resolve();
  const [badge]=passwordPlaceable.children;
  assert.equal(badge.name,"pneuma-nettools-broken-password");
  assert.equal(badge.eventMode,"none");
  assert.deepEqual([badge.x,badge.y,badge.displayScale],[50,50,Math.min(100,100)*0.58]);
  assert.equal(passwordPlaceable.mesh.alpha,0.8*0.52);
  game.user={id:"spectator"};
  hooks.updateScene(scene,{["flags."+ns+".run.watchers"]:["spectator"]});
  await Promise.resolve();
  assert.equal(passwordPlaceable.children[0],badge);
  game.user={id:"runner"};
  scene.flags[ns].run.shared={unlocked:[]};
  hooks.updateScene(scene,{["flags."+ns+".run.shared.unlocked"]:[]});
  await Promise.resolve();
  assert.equal(passwordPlaceable.children.length,0);
  assert.equal(passwordPlaceable.mesh.alpha,0.8);
  const defender={...netObject,id:"defender",object:{mesh:{alpha:1}},
    actor:{type:"blackIce",system:{stats:{rez:{value:0}}}}};
  scene.tokens.set(defender.id,defender);
  hooks.updateActor(defender.actor,{"system.stats.rez.value":0});
  await Promise.resolve();
  assert.equal(defender.object.mesh.alpha,0.52);
  defender.actor.system.stats.rez.value=5;
  hooks.updateActor(defender.actor,{"system.stats.rez.value":5});
  await Promise.resolve();
  assert.equal(defender.object.mesh.alpha,1);
  const tilePlaceable=new Container();
  const legacy={id:"gate",x:0,y:0,width:100,height:100,object:tilePlaceable,
    texture:{src:"systems/cyberpunk-red-core/tiles/netarch/WebP/PasswordDV8.webp"}};
  scene.tiles.set(legacy.id,legacy);
  scene.flags[ns].obstacle={password:legacy.id,file:netFile.id};
  scene.flags[ns].run.opened=true;
  hooks.updateScene(scene,{["flags."+ns+".run.opened"]:true});
  await Promise.resolve();
  assert.equal(tilePlaceable.children[0].name,"pneuma-nettools-broken-password");
  scene.flags[ns].run.opened=false;
  hooks.updateScene(scene,{["flags."+ns+".run.opened"]:false});
  await Promise.resolve();
  assert.equal(tilePlaceable.children.length,0);
  assert.equal(visionUpdates,1,"a session update with unchanged visibility does not initialize vision");
  scene.flags[ns].run.revealedFloors=["second"];
  hooks.updateScene(scene,{["flags."+ns+".run.revealedFloors"]:["second"]});
  await Promise.resolve();
  assert.equal(visionUpdates,2,"revealing a new floor initializes vision once");
  hooks.updateToken(avatar,{["flags."+ns+".visitedFloors"]:["entry"]});
  assert.equal(visionUpdates,2);
  assert.equal(detects(),true);
  assert.deepEqual(markers(),[[200,150,0]]);
  assert.equal(detects(avatar,{...netObject,hidden:true}),false);
  assert.equal(detects(avatar,{...netObject,flags:{}}),false);
  assert.equal(detects(avatar,{...netObject,parent:{}}),false);
  assert.equal(detects({...avatar,id:"unrelated"}),false);
  game.user={id:"other-runner"};
  assert.equal(detects(otherAvatar),true);
  hooks.updateScene(scene,{["flags."+ns+".run.revealedFloors"]:["second"]});
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",1],["FLOOR\n2A",0.82]]);
  game.user={id:"spectator"};
  assert.equal(detects(otherAvatar),true);
  hooks.updateScene(scene,{["flags."+ns+".run.watchers"]:["spectator"]});
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",0.82],["FLOOR\n2A",0.82]]);
  assert.equal(netTokenVisibility(branchWisp),true);
  assert.equal(netTokenVisibility(shade),false,"ordinary floor scouting does not reveal Shade");
  assert.equal(detects(otherAvatar,shade),false);
  member.session={detectedShades:[shade.id]};
  hooks.updateScene(scene,{["flags."+ns+".run.members"]:[member,other]});
  await Promise.resolve();
  assert.equal(netTokenVisibility(shade),true,"the party shares a successful Shade detection");
  assert.equal(detects(otherAvatar,shade),true);
  delete member.session;
  assert.equal(netTokenVisibility({...netObject,hidden:true}),false);
  assert.equal(netTokenVisibility(wisp("root","terminal",600)),false);
  assert.equal(netTokenVisibility(avatar),true);
  game.user={id:"unregistered"};
  assert.equal(detects(otherAvatar),false);
  assert.equal(netTokenVisibility(branchWisp),false);

  // Foundry delivers the same positional updates to the active GM.
  game.user={id:"gm",isGM:true,isActiveGM:true};
  avatar._source.x=300;hooks.moveToken(avatar);
  avatar._source.x=600;hooks.updateToken(avatar,{x:600});
  avatar._source.x=500;hooks.updateToken(avatar,{x:500});
  await onGMQueue(async()=>{});
  assert.deepEqual(avatar.flags[ns].visitedFloors,["entry","second","terminal"]);
  assert.deepEqual(scene.flags[ns].run.enteredFloors,["entry","second","terminal"]);
  assert.equal(detects(avatar,branchWisp),true);
  assert.equal(detects(avatar,shade),true,"entering the floor reveals Shade normally");

  game.user={id:"runner",isActiveGM:false};
  assert.equal(detects(avatar,lobbyWisp),true);
  assert.equal(detects(avatar,branchWisp),true);
  branchWisp._source.x=500;
  assert.equal(detects(avatar,branchWisp),true);
  hooks.canvasTearDown();
  assert.equal(primary.children.length,0);
  assert.equal(view.children.length,0);
  hooks.canvasReady();
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",0.82],["FLOOR\n2A",0.82],["FLOOR\n3A / ROOT",0.82]]);
  assert.equal(unrevealedMesh.renderable,true);
  // The document source is on the first square while the displayed token is still crossing the corridor.
  avatar.x=200;
  avatar._source.x=300;hooks.updateToken(avatar,{x:300});
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",0.82],["FLOOR\n2A",1],["FLOOR\n3A / ROOT",0.82]]);
  assert.deepEqual(markers(),[[200,150,Math.PI],[500,150,0]]);
  const standard=primary.children[0];
  assert.deepEqual(standard.strokes.filter(stroke=>stroke.length>1).map(stroke=>stroke[1]),
    [0x71efff,0x71efff,0x71efff,0xffca80]);
  const map=scene.flags[ns].runMap;
  map.floorColor="#ff9a32";
  hooks.updateScene(scene,{["flags."+ns+".runMap.floorColor"]:map.floorColor});
  await Promise.resolve();
  assert.equal(standard.destroyed,true);
  const tinted=primary.children[0];
  assert.deepEqual(tinted.strokes.filter(stroke=>stroke.length>1).map(stroke=>stroke[1]),Array(4).fill(0xff9a32));
  assert.deepEqual(tinted.fills.filter(fill=>fill[0]===0xff9a32).map(fill=>fill[1]),[0.08,0.16,0.08]);
  map.floorColor=null;
  hooks.updateScene(scene,{["flags."+ns+".runMap.floorColor"]:null});
  await Promise.resolve();
  assert.equal(tinted.destroyed,true);
  assert.deepEqual(primary.children[0].strokes,standard.strokes);
  game.user={id:"spectator"};
  hooks.canvasReady();
  await Promise.resolve();
  assert.equal(labels().length,3);
  assert.deepEqual(markers(),[[200,150,0],[500,150,0]]);
  game.user={id:"other-runner"};
  hooks.canvasReady();
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",1],["FLOOR\n2A",0.82],["FLOOR\n3A / ROOT",0.82]]);
  scene.flags[ns].run.members=[other];
  game.user={id:"runner"};
  hooks.updateScene(scene,{["flags."+ns+".run.members"]:[other]});
  await Promise.resolve();
  assert.deepEqual(labels(),[]);
  game.user={id:"spectator"};
  hooks.canvasReady();
  await Promise.resolve();
  assert.equal(detects(otherAvatar),true);
  assert.deepEqual(markers(),[[200,150,0],[500,150,0]]);

  // The owner knows the layout before anyone jacks in, without scouting for intruders.
  delete scene.flags[ns].run;
  game.user={id:"gm",isGM:true,isActiveGM:true};
  const owner={...avatar,id:"guard",actorId:"world-guard",flags:{},detectionModes:[],_source:{...avatar._source,x:600}};
  scene.tokens.set(owner.id,owner);
  scene.flags[ns].ownerActorIds=[owner.actorId];
  hooks.updateScene(scene,{["flags."+ns+".ownerActorIds"]:[owner.actorId]});
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",0.82],["FLOOR\n2A",0.82],["FLOOR\n3A / ROOT",1]]);
  assert.equal(markers().length,2);
  assert.equal(detects(owner,branchWisp),true);
  assert.equal(owner.detectionModes[0].id,mode.id);
  scene.flags[ns].run={members:[other,{id:"resident",netOwner:true,userId:"gm",avatarId:owner.id}],watchers:[],grants:[]};
  scene.flags[ns].run.watchers.push("viewer");
  otherAvatar.sight=owner.sight={enabled:true};
  assert.equal(spectatorSight(owner,{id:"viewer"}),false);
  assert.equal(spectatorSight(otherAvatar,{id:"viewer"}),true);
  assert.equal(spectatorSight(owner,{id:"gm",isGM:true}),undefined);
  owner._source.x=300;
  hooks.updateToken(owner,{x:300});
  await Promise.resolve();
  assert.equal(labels()[1][1],1);
  assert.equal(scene.flags[ns].run.enteredFloors,undefined);
  const selection=new TokenPlaceable(otherAvatar);
  canvas.tokens={controlled:[selection]};
  hooks.controlToken(selection,true);
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",1]]);
  assert.equal(unrevealedMesh.renderable,false);
  assert.equal(netTokenVisibility(branchWisp),false);
  assert.equal(netTokenVisibility(owner),false);
  assert.equal(detects(owner,branchWisp),false);
  assert.equal(detects(otherAvatar,lobbyWisp),true);
  canvas.tokens.controlled=[];
  hooks.controlToken(selection,false);
  await Promise.resolve();
  assert.equal(labels().length,3);
  assert.equal(unrevealedMesh.renderable,true);
  assert.equal(netTokenVisibility(branchWisp),true);
  const remote={...avatar,id:"remote",actorId:"remote-owner",_source:{...avatar._source,x:600},flags:{[ns]:{runId:"remote-run"}}};
  scene.tokens.set(remote.id,remote);
  scene.flags[ns].run.members.push({id:"remote-run",avatarId:remote.id,userId:"remote-user",netOwner:true,resident:false});
  hooks.moveToken(remote);
  await onGMQueue(async()=>{});
  assert.equal(scene.flags[ns].run.enteredFloors,undefined);
  game.user={id:"remote-user"};
  hooks.canvasReady();
  await Promise.resolve();
  assert.equal(labels().length,3);
  assert.equal(detects(remote,branchWisp),true);
  assert.equal(spectatorSight(remote,{id:"viewer"}),false);
  game.user={id:other.userId};
  hooks.canvasReady();
  await Promise.resolve();
  assert.deepEqual(labels(),[["FLOOR\n1A",1]]);
  assert.deepEqual(markers(),[[200,150,0]]);
  assert.equal(detects(otherAvatar,branchWisp),false);
  game.user={id:"gm",isGM:true,isActiveGM:true};
  delete scene.flags[ns].ownerActorIds;
  delete scene.flags[ns].run;
  hooks.updateScene(scene,{["flags."+ns+".-=ownerActorIds"]:null});
  await Promise.resolve();
  assert.equal(labels().length,3);
  assert.equal(detects(owner,branchWisp),false);
});
