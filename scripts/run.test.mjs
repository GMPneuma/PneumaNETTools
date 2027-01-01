import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const context = new AsyncLocalStorage();
const as = (user, fn) => context.run(user, fn);
const flag = (doc, path) => path.split(".").reduce((v, k) => v?.[k], doc);

function write(doc, path, value) {
  const parts = path.split("."), key = parts.pop();
  for (const p of parts) doc = doc[p] ??= {};
  if (key.startsWith("-=")) delete doc[key.slice(2)];
  else doc[key] = structuredClone(value);
}

class Collection extends Map {
  constructor(rows = []) { super(rows.map(row => [row.id, row])); }
  get contents() { return [...this.values()]; }
  [Symbol.iterator]() { return this.values(); }
  find(f) { return this.contents.find(f); }
  some(f) { return this.contents.some(f); }
  filter(f) { return this.contents.filter(f); }
  map(f) { return this.contents.map(f); }
}

function documentUpdate(changes) {
  assert.equal(game.user.isGM, true, "world mutations require the GM");
  for (const [key,value] of Object.entries(changes)) write(this, key, value);
}

function scene(id) {
  const value = { id, name:id, uuid: "Scene."+id, active:false, flags:{}, tokenVision:true, ownership:{default:0},
    tokens:new Collection(), tiles:new Collection(), walls:new Collection(),
    grid:{size:100, distance:2, units:"m", measurePath([a,b]){return {distance:Math.hypot(a.x-b.x,a.y-b.y)/50};}},
    update: documentUpdate, testUserPermission(user,level) {
      return user.isGM || (this.ownership[user.id] ?? this.ownership.default) >= CONST.DOCUMENT_OWNERSHIP_LEVELS[level];
    },
    async deleteEmbeddedDocuments(type,ids) {assert.equal(type,"Token"); for(const id of ids)this.tokens.delete(id);},
    async createEmbeddedDocuments(type,docs,options={}) {
      assert.equal(game.user.isGM,true); assert.equal(type,"Token");
      return docs.map(d => {
        const token = {...d, id:options.keepId ? d._id : foundry.utils.randomID(), parent:this, actor:game.actors.get(d.actorId)};
        token.getCenterPoint = tokenCenter;
        Object.defineProperty(token,"_source",{get(){return this;}});
        token.update = documentUpdate;
        token.uuid = this.uuid+".Token."+token.id;
        token.delete = async () => {assert.equal(game.user.isGM,true); this.tokens.delete(token.id);};
        this.tokens.set(token.id,token); return token;
      });
    },
    async updateEmbeddedDocuments(type, changes) {
      assert.equal(game.user.isGM,true);
      const collection=type==="Wall" ? this.walls : this.tiles;
      for (const row of changes) Object.assign(collection.get(row._id),row);
    },
  };
  return value;
}

function tokenCenter(position={}) {
  return {x:(position.x??this.x)+50,y:(position.y??this.y)+50,elevation:position.elevation??this.elevation??0};
}

function floorRegion(id,left,right) {
  return {id,testPoint:({x,y})=>x>=left && x<right && y>=100 && y<400};
}

const nativeRollModule="data:text/javascript,"+encodeURIComponent(`
  export class CPRInterfaceRoll {
    static create(rollType,roleName,roleValue,statName,statValue) {
      return new this({rollType,roleName,roleValue,statName,statValue});
    }
    constructor(data) {
      Object.assign(this,{mods:[],additionalMods:[],luck:0},data);
    }
    addMod(mods) { this.mods.push(...mods); }
    async handleRollDialog(event,actor,item) {
      const values=await globalThis.nativeInterfaceDialog(this,event,actor,item);
      if (!values) return false;
      this.additionalMods=[values.modifier];
      this.luck=values.luck;
      this.mods.push(...(values.mods ?? []));
      return true;
    }
  }
`);

async function fixture(t, useCombat=true) {
  // Give each browser its own pending requests/command queue while all clients share server documents.
  const root = await mkdtemp(join(tmpdir(),"nettools-run-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  const clients = new Map(), hooks = new Map(), localHooks = new Map(), log = [], rolls = [];
  let sequence=0, nextRoll=7, cancelRoll=false, afterRoll;
  const gm = {id:"gm", isGM:true, isActiveGM:true, active:true};
  const runner = {id:"runner", isGM:false, isActiveGM:false, active:true};
  const solo = {id:"solo", isGM:false, isActiveGM:false, active:true};
  const users = new Collection([gm, runner, solo]);
  users.activeGM=gm;
  globalThis.CONST = {DOCUMENT_OWNERSHIP_LEVELS:{NONE:0,LIMITED:1,OBSERVER:2,OWNER:3},WALL_DOOR_STATES:{OPEN:1},
    WALL_MOVEMENT_TYPES:{NONE:0,NORMAL:20},WALL_SENSE_TYPES:{LIMITED:10,NORMAL:20}};
  globalThis.CONFIG={Token:{movement:{actions:{displace:{teleport:true,walls:null,measure:false,visualize:false,
    getAnimationOptions:()=>({duration:0}),canSelect:()=>false}}}}};
  globalThis.game = {get user(){return context.getStore();}, users, scenes:new Collection(), combats:new Collection(), actors:new Collection()};
  globalThis.Hooks = { once(name,fn) {localHooks.set(name,fn);},on(name,fn) {
    if (name==="updateUser") hooks.set(game.user.id,fn);
    else if (game.user===gm) localHooks.set(name,fn);
  }};
  globalThis.ui = {notifications:{info() {},warn() {}}};
  globalThis.Actor=class {};
  globalThis.fromUuidSync=uuid=>[...game.scenes].flatMap(doc=>[...doc.tokens]).find(doc=>doc.actor?.uuid===uuid)?.actor;
  globalThis.foundry = { applications:{api:{DialogV2:{wait:async()=>({modifier:0,luck:0})}}},utils:{
    getProperty:flag, deepClone:structuredClone, randomID:()=>"id"+(++sequence),
    // The test wall spans the midpoint of the path. Production uses Foundry's segment intersection.
    lineSegmentIntersects:(a,b,c,d) => Math.min(a.x,b.x)<=c.x && c.x<=Math.max(a.x,b.x) && Math.min(c.y,d.y)<=a.y && a.y<=Math.max(c.y,d.y),
    getRoute:path=>path.endsWith("/cpr-rolls.js") ? nativeRollModule
      : "data:text/javascript,export default {async RenderRollCard(roll){globalThis.observeNETRoll(roll)}}",
  } };
  globalThis.nativeInterfaceDialog=(roll,event)=>{
    assert.equal(event.type,"pneuma-net-interface");
    return foundry.applications.api.DialogV2.wait({window:{title:roll.rollTitle}});
  };
  globalThis.observeNETRoll = roll => {rolls.push(roll.resultTotal); afterRoll?.();};
  const emit = (target,changes,author) => {
    for (const user of users) as(user, () => hooks.get(user.id)?.(target,changes,{},author.id));
  };
  for (const user of users) {
    hooks.set(user.id,undefined);
    user.flags = {};
    user.update = async changes => {
      const author = game.user;
      assert.ok(author.isGM || author.id===user.id, "a player may only write their own User");
      const delta = {};
      for (const [key,value] of Object.entries(changes)) {write(user,key,value);write(delta,key,value);}
      log.push({author:author.id, target:user.id, changes:delta});
      emit(user,delta,author);
      return user;
    };
    const client = join(root,user.id);
    await cp(new URL("../dist/scripts/",import.meta.url),client,{recursive:true});
    await writeFile(join(client,"package.json"),'{"type":"module"}');
    const run = await import(pathToFileURL(join(client,"run.js")).href);
    const channel = await import(pathToFileURL(join(client,"run-channel.js")).href);
    const initiative = await import(pathToFileURL(join(client,"jack-initiative.js")).href);
    const ice = await import(pathToFileURL(join(client,"black-ice.js")).href);
    as(user,()=>run.registerRun());
    const index=await import(pathToFileURL(join(client,"run-index.js")).href);
    clients.set(user.id,{...run,...channel,...ice,...index,...initiative});
  }
  const meat = scene("meat"), net = scene("net");
  meat.active=true;
  net.ownership.solo=1;
  game.scenes.set(meat.id,meat);game.scenes.set(net.id,net);
  const role = {id:"role",type:"role",system:{rank:4}};
  const deck = {id:"deck",type:"cyberdeck",system:{equipped:"equipped"},
    createRoll(type,actor,opts) {
      if (opts.interfaceAbility!=="backdoor") return null;
      assert.equal(type,"interfaceAbility"); assert.equal(opts.interfaceAbility,"backdoor");
      assert.equal(game.user.id,runner.id); assert.equal(actor.uuid,"Actor.runner");
      return {luck:0, resultTotal:0, handleRollDialog:async()=>!cancelRoll, async roll(){this.resultTotal=nextRoll;}};
    },
    async confirmRoll(r){return r;},
  };
  const actor = {id:"runner",uuid:"Actor.runner", items:new Collection([role,deck]), system:{roleInfo:{activeNetRole:role.id}},
    testUserPermission(user){return user.isGM || user.id==="runner";},get isOwner(){return this.testUserPermission(game.user);},
    getEquippedCyberdeck:()=>deck};
  game.actors.set(actor.id,actor);
  const body = {id:"body",uuid:"Scene.meat.Token.body",parent:meat,name:"Runner",actor,actorId:actor.id,actorLink:true,
    update:documentUpdate,x:100,y:100,elevation:0,texture:{src:"runner.webp"},disposition:1,getCenterPoint(){return {x:this.x+50,y:this.y+50};}};
  const ap = {...body,id:"ap",uuid:"Scene.meat.Token.ap",actor:null,x:200,
    flags:{"pneuma-nettools":{accessPoint:true, netarch:"Item.arch", discovery:{revealed:true,users:["runner"]}}}};
  meat.tokens.set(body.id,body);meat.tokens.set(ap.id,ap);
  const tile = (id,name,x,y,size) => ({id,texture:{src:"systems/cyberpunk-red-core/tiles/netarch/WebP//"+name+".webp"},
    x,y,width:size,height:size,rotation:0,hidden:false});
  net.tiles = new Collection([tile("p","PasswordDV6",220,220,330),tile("f","FileDV6",660,220,330),tile("a","Arrow",550,330,110)]);
  const arch = {id:"arch",uuid:"Item.arch",type:"netarch",system:{floors:["password","file"].map((name,i)=>({
    floor:String(i+1),branch:"a",content:"CPR.netArchitecture.floor.options."+name,dv:"6",
  }))}};
  const row = {id:"runnerRow",token:body,flags:{},update:documentUpdate};
  const next = {id:"soloRow",token:{uuid:"Scene.meat.Token.solo"},flags:{},update:documentUpdate};
  const combat = {id:"fight",round:1,turn:0,scene:meat,active:true,started:true,combatant:row,combatants:new Collection([row,next]),
    nextTurn() {this.turn=1-this.turn;this.combatant=this.turn?next:row;if(!this.turn)this.round++;}};
  if (useCombat) game.combats.set(combat.id,combat);
  const client = user => clients.get(user.id);
  const call = (user,fn,...args) => as(user,()=>client(user)[fn](...args));
  const command = (user,action,...args) => call(user,"runCommand",net,action,...args);
  net.flags["pneuma-nettools"]={sourceArchitecture:arch.uuid};
  await call(gm,"linkArchitectureHere",meat,arch);
  const emitNetHook=(name,...args)=>as(gm,async()=>{
    localHooks.get(name)?.(...args);
    await client(gm).onGMQueue(async()=>{});
  });
  const emitLocal=(user,name,...args)=>as(user,()=>localHooks.get(name)?.(...args));
  return {gm,runner,solo,meat,net,arch,actor,body,ap,combat,row,log,rolls,call,command,emit,emitNetHook,emitLocal,
    get run(){return client(gm).runFor(net);},get remaining(){return client(runner).remainingActions(net);},
    set roll(total){nextRoll=total;},set cancel(v){cancelRoll=v;},set afterRoll(callback){afterRoll=callback;}};
}

test("Jack In explains missing ownership, role and deck",async t=>{
  const f=await fixture(t);
  const {entryBlockReason}=await import("../dist/scripts/access.js");
  assert.equal(entryBlockReason(f.body,f.runner),undefined);
  assert.match(entryBlockReason(f.body,f.solo),/control/);
  f.actor.items.delete(f.actor.getEquippedCyberdeck().id);
  assert.match(entryBlockReason(f.body,f.runner),/Equip a cyberdeck/);
  f.actor.system.roleInfo.activeNetRole=null;
  assert.match(entryBlockReason(f.body,f.runner),/NET role/);
});

test("CombatTools EMP blocks entry and forces the equipped deck offline off turn",async t=>{
  const f=await fixture(t);
  const cards=[];
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>cards.push(data)};
  const deck=f.actor.getEquippedCyberdeck();
  deck.actor=f.actor;
  let disabled=true;
  game.modules=new Map([["pneuma-combattools",{active:true,api:{empDisabled:deck=>disabled && deck.id==="deck"}}]]);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/disabled/);
  disabled=false;
  await f.command(f.runner,"join",f.body,f.ap);
  const avatar=f.run.avatarId;
  const delta={flags:{"pneuma-combattools":{empCombats:[f.combat.id]}}};
  await f.emitNetHook("updateItem",deck,delta);
  assert.ok(f.run,"resisted EMP does not eject the runner");
  disabled=true;
  await assert.rejects(f.command(f.runner,"backdoor"),/disabled/);
  assert.equal(f.remaining,2);
  f.combat.nextTurn();
  await f.emitNetHook("updateItem",{...deck,id:"spare"},delta);
  await f.emitNetHook("updateItem",{...deck,actor:{getEquippedCyberdeck:()=>deck,uuid:"Actor.other"}},delta);
  await f.emitNetHook("updateItem",deck,{name:"New name"});
  assert.ok(f.run);
  await f.emitNetHook("updateItem",deck,delta);
  assert.ok(!f.run);
  assert.equal(f.net.tokens.has(avatar),false);
  assert.equal(f.row.flags["pneuma-nettools"].actions.spent,1);
  assert.equal(f.combat.combatant.id,"soloRow");
  assert.match(cards[0].content,/Unsafe Jack Out.*EMP/);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/disabled/);
});

for (const deleted of [false,true])
test("timed EMP queues unsafe exit once, waits for pending checks and resolves encountered ICE"+(deleted ? " after chat deletion" : ""),async t=>{
  const f=await fixture(t);
  const deck=f.actor.getEquippedCyberdeck();
  deck.actor=f.actor;
  deck.name="Kirama Advanced Deck";
  let disabled=false;
  game.modules=new Map([["pneuma-combattools",{active:true,api:{empDisabled:()=>disabled}}]]);
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"card-"+game.messages.size,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  await f.command(f.runner,"join",f.body,f.ap);
  const id=f.run.id;
  const state={unlocked:[],identified:[],nodeControls:[],programs:[],used:{},turnUses:{},exchange:{
    messageId:"initial",activity:{id:"zap"},title:"Zap",attacker:"Runner",target:"ICE",attack:8}};
  f.net.flags["pneuma-nettools"].run.members[0].session=state;
  f.actor.system.derivedStats={hp:{value:20}};
  f.actor.update=documentUpdate;
  globalThis.Roll=class {async evaluate(){return {total:4};}};
  const ice={id:"raven",name:"Raven",actor:{type:"blackIce",system:{stats:{rez:{value:10}}}},
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-raven"},iceSeen:[id]}}};
  f.net.tokens.set(ice.id,ice);
  disabled=true;
  const delta={"flags.pneuma-combattools.timedDisables.test":{source:"microwaver"}};
  await f.emitNetHook("updateItem",deck,delta);
  await f.emitNetHook("updateItem",deck,delta);
  assert.equal(f.run.exiting,true);
  assert.equal(game.messages.size,1);
  disabled=false;
  await f.call(f.gm,"respondToNetAttack",f.net,id,"initial",true);
  const card=game.messages.contents.at(-1);
  assert.equal(card.flags["pneuma-nettools"].pendingDamage.exchange.activity.id,"ice-exit");
  assert.equal(f.run.id,id);
  await f.call(f.gm,"netDamageAction",f.net,id,card.id,true);
  assert.equal(f.actor.system.derivedStats.hp.value,20);
  if (deleted) {
    game.messages.delete(card.id);
    const [missing]=f.call(f.gm,"missingCards",f.net);
    assert.match(missing.label,/Unsafe exit hit/);
    await as(f.gm,missing.dismiss);
    assert.equal(f.actor.system.derivedStats.hp.value,20);
  } else {
    await f.call(f.runner,"netDamageAction",f.net,id,card.id,false);
    assert.equal(f.actor.system.derivedStats.hp.value,16);
  }
  assert.equal(f.run,null);
});

for(const action of ["join","joinStealth"])test(action+" starts with a clean deck and preserves active programs on a duplicate join",async t=>{
  const f=await fixture(t);
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={create:async()=>({})};
  const programs=["booster","defender","antipersonnelattacker","blackice"].map((type,i)=>({
    id:"p"+i,name:i===1?"Reflector":"Program "+i,system:{class:type,isRezzed:true,rez:{value:2}},update:documentUpdate
  }));
  const idle={id:"idle",system:{isRezzed:false},update:()=>assert.fail("already inactive")};
  const spare={id:"spare",type:"program",system:{isRezzed:true}};
  f.actor.items.set(spare.id,spare);
  f.actor.getEquippedCyberdeck().getInstalledItems=type=>type==="program"?[...programs,idle]:[];
  await f.command(f.runner,action,f.body,f.ap);
  assert.ok(programs.every(p=>!p.system.isRezzed && p.system.rez.value===2));
  assert.equal(spare.system.isRezzed,true);
  assert.equal(f.remaining,action==="join"?2:1);
  programs[0].system.isRezzed=true;
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/Jack out/);
  assert.equal(programs[0].system.isRezzed,true);
  await f.command(f.runner,"out");
  f.combat.nextTurn();f.combat.nextTurn();
  programs[0].system.isRezzed=true;
  await f.command(f.runner,action,f.body,f.ap);
  assert.equal(programs[0].system.isRezzed,false,"rejoining starts fresh");
});

test("failed Jack In restores the old deck and rejects a cancelled program write",async t=>{
  const f=await fixture(t);
  const first={id:"a",system:{isRezzed:true},update:documentUpdate};
  const second={id:"b",system:{isRezzed:true},update:async()=>{}};
  f.actor.getEquippedCyberdeck().getInstalledItems=type=>type==="program"?[first,second]:[];
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/isRezzed/);
  assert.equal(first.system.isRezzed,true);
  assert.equal(f.run,null);
  second.update=documentUpdate;
  f.net.update=async()=>{};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/did not save/);
  assert.ok(first.system.isRezzed && second.system.isRezzed);
  assert.equal(f.net.tokens.size,0);
  assert.equal(flag(f.row,"flags.pneuma-nettools.actions"),undefined);
});

test("Hummingbird grants one extra NET Action on each turn",async t=>{
  const f=await fixture(t);
  f.actor.getEquippedCyberdeck().name="Hummingbird";
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.remaining,3);
  f.combat.nextTurn();f.combat.nextTurn();
  assert.equal(f.remaining,4);
});

test("Warrior activates Armor free once, Swifty Clean keeps the best Cloak and charges once",async t=>{
  const f=await fixture(t);
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"1",rooms:[{
    id:"1",parentId:null,depth:1,branch:"a",x:100,y:100,bounds:[100,100,300,400]
  }]});
  const deck=f.actor.getEquippedCyberdeck();
  const armor={id:"armor",name:"Armor",system:{class:"defender",isRezzed:false},update:documentUpdate};
  const superballs=["balls1","balls2"].map(id=>({id,name:"Superballs",system:{class:"booster",isRezzed:false},update:documentUpdate}));
  deck.name="Microtech Warrior";
  deck.getInstalledItems=type=>type==="program"?[armor,...superballs]:type==="itemUpgrade"?[{id:"swifty",name:"Swifty Clean"}]:[];
  const totals=[15,7];
  deck.createRoll=()=>({async roll(){this.resultTotal=totals.shift();}});
  game.settings={get:(_module,key)=>key==="netActions"?[{name:"Cloak",description:"Cloak"}]:
    key==="programs"?[{name:"Armor",description:"Armor"}]:undefined};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"card-"+game.messages.size,async update(changes){documentUpdate.call(this,changes);}};
    game.messages.set(card.id,card);return card;
  }};
  await f.command(f.runner,"join",f.body,f.ap);
  const card=game.messages.contents.find(m=>m.flags?.["pneuma-nettools"]?.entryBonus);
  const bonus=()=>f.call(f.runner,"sendCommand",{action:"entryBonus",sceneId:f.net.id,runId:f.run.id,
    messageId:card.id,levels:1,turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
  await bonus();
  assert.equal(armor.system.isRezzed,true);
  assert.equal(f.remaining,2);
  await assert.rejects(bonus(),/expired/);
  const superballsCard=game.messages.contents.find(m=>m.flags?.["pneuma-nettools"]?.entryBonus?.programs);
  const activateCopy=program=>f.call(f.runner,"sendCommand",{action:"entryBonus",sceneId:f.net.id,runId:f.run.id,
    messageId:superballsCard.id,levels:1,activity:{id:"activate-program",program},turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
  await assert.rejects(activateCopy("armor"),/unavailable/);
  await activateCopy("balls2");
  assert.equal(superballs[0].system.isRezzed,false);
  assert.equal(superballs[1].system.isRezzed,true);
  assert.equal(f.run.session.used.balls2,1);
  assert.equal(f.remaining,2);
  const cloak=()=>f.call(f.runner,"runActivity",f.net,{id:"cloak"});
  await assert.rejects(f.call(f.gm,"runActivity",f.net,{id:"cloak"}),/Only the connected runner/);
  await assert.rejects(f.call(f.solo,"runActivity",f.net,{id:"cloak"},f.run.id),/Only the connected runner/);
  await f.call(f.gm,"runActivity",f.net,{id:"cloak"},f.run.id);
  assert.equal(f.run.session.cloak,15);
  assert.equal(f.remaining,1);
  await assert.rejects(cloak(),/Swifty Clean/);
  assert.equal(f.remaining,1);
});

test("movement past the original AP range disconnects off turn, even when another AP is close",async t=>{
  const f=await fixture(t);
  const notices=[];
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>notices.push(data)};
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.accessPointUuid,f.ap.uuid);
  f.combat.nextTurn();
  f.body.x=500;
  await f.emitNetHook("updateToken",f.body,{x:500});
  assert.ok(f.run,"exactly six meters is still connected");
  f.meat.tokens.set("second",{...f.ap,id:"second",uuid:"Scene.meat.Token.second",x:500});
  f.body.elevation=2;
  f.actor.getEquippedCyberdeck().getInstalledItems=type=>type==="hardware" ? [{name:"Range Upgrade"}] : [];
  await f.emitNetHook("updateToken",f.body,{elevation:2});
  assert.ok(f.run,"a Range Upgrade keeps the runner connected past six meters");
  f.body.x=600;
  await f.emitNetHook("updateToken",f.body,{x:600});
  assert.equal(f.run,null);
  assert.match(notices[0].content,/out of access point range/);
  assert.equal(f.combat.combatant.id,"soloRow");
});

test("manual unsafe exit asks for confirmation and bypasses the safe exit budget",async t=>{
  const f=await fixture(t);
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>{}};
  await f.command(f.runner,"join",f.body,f.ap);
  write(f.row,"flags.pneuma-nettools.actions",{spent:3,round:1});
  await assert.rejects(f.command(f.runner,"out"),/No NET Actions/);
  foundry.applications.api.DialogV2.wait=async()=>"cancel";
  await f.command(f.runner,"unsafeOut");
  assert.ok(f.run);
  foundry.applications.api.DialogV2.wait=async()=>"confirm";
  await assert.rejects(f.command(f.solo,"unsafeOut"),/connected runner/);
  await f.command(f.runner,"unsafeOut");
  assert.equal(f.run,null);
});

test("three clients share one meatspace turn, one native Backdoor roll per attempt, and restricted spectator access", async t => {
  const f = await fixture(t);
  const expected = {meatspaceSceneUuid:f.meat.uuid, combatId:"fight"};
  assert.deepEqual(await f.call(f.runner,"getCombatContext",f.net),expected);
  await assert.rejects(f.command(f.solo,"join",f.body,f.ap),/own/);
  await f.command(f.runner,"join",f.body,f.ap);
  const id = f.run.id;
  assert.equal(f.run.combatantId,f.row.id); assert.equal(f.remaining,2);
  assert.equal(f.run.userId,"runner"); assert.equal(f.net.ownership.runner,2);
  assert.equal(f.meat.tokens.get("body"),f.body); assert.equal(f.net.tokens.size,1); assert.equal(f.combat.combatants.size,2);
  assert.equal(f.net.tiles.get("f").hidden,true);
  await assert.rejects(f.command(f.solo,"watch"),/visible to players/);
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  f.ap.flags["pneuma-nettools"].discovery.revealed=false;
  await assert.rejects(f.command(f.solo,"watch"),/not visible/);
  f.ap.flags["pneuma-nettools"].discovery.revealed=true;
  await f.command(f.solo,"watch");
  assert.equal(f.net.ownership.solo,2,"shared discovery allows spectators even when the AP is private");
  await f.command(f.solo,"leaveWatch");
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.solo,"watch"); assert.deepEqual(f.run.watchers,["solo"]); assert.equal(f.net.ownership.solo,2);
  assert.deepEqual(await f.call(f.solo,"getCombatContext",f.net),expected);
  await assert.rejects(f.command(f.solo,"backdoor"),/No available Password/);
  await assert.rejects(f.command(f.solo,"out"),/Only the connected runner/);
  await f.command(f.solo,"leaveWatch"); assert.equal(f.net.ownership.solo,1); assert.deepEqual(f.run.watchers,[]);
  await f.command(f.solo,"watch");
  f.cancel=true; await f.command(f.runner,"backdoor"); f.cancel=false; assert.equal(f.remaining,2);
  f.roll=6; await f.command(f.runner,"backdoor"); assert.equal(f.remaining,1); assert.equal(f.run.opened,false);
  f.roll=7; await f.command(f.runner,"backdoor"); assert.equal(f.remaining,0); assert.equal(f.run.opened,true);
  assert.deepEqual(f.rolls,[6,7]); assert.equal(f.net.tiles.get("f").hidden,false);
  assert.match(f.call(f.runner,"jackOutReason",f.net,id),/available NET Action/);
  await assert.rejects(f.command(f.runner,"out"),/No NET Actions/);
  f.combat.nextTurn();
  assert.equal(f.run.id,id);assert.equal(f.remaining,0);assert.equal(f.run.combatId,f.combat.id);
  await assert.rejects(f.command(f.runner,"out"),/runner's turn/);
  f.combat.nextTurn();assert.equal(f.remaining,3);
  assert.equal(f.call(f.runner,"jackOutReason",f.net,id),"");
  await f.command(f.runner,"out");
  assert.equal(f.run,null);assert.equal(f.net.tokens.size,0);
  assert.equal(f.net.ownership.solo,1);
  await f.call(f.gm,"setPlayerVisibility",f.net,false);
  assert.equal(f.net.ownership.solo,1);assert.equal(f.net.ownership.runner,undefined);
  assert.equal(f.net.tiles.get("f").hidden,true);assert.deepEqual([f.body.x,f.body.y],[100,100]);
  await f.command(f.runner,"join",f.body,f.ap);assert.equal(f.remaining,1,"leaving and rejoining cannot refresh the turn's budget");
  assert.ok(f.log.some(line => line.author==="runner" && line.target==="runner" && flag(line.changes,"flags.pneuma-nettools.request")));
  assert.ok(f.log.some(line => line.author==="gm" && line.target==="runner" && flag(line.changes,"flags.pneuma-nettools.reply")));
});

test("native Backdoor checks the Password Region before rolling and before opening",async t=>{
  const f=await fixture(t);
  f.net.regions=new Collection([floorRegion("entrance-region",100,500),floorRegion("file-region",600,1000)]);
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"entrance",rooms:[
    {id:"entrance",parentId:null,x:220,y:220,regionId:"entrance-region"},
    {id:"file",parentId:"entrance",x:660,y:220,regionId:"file-region"},
  ]});
  await f.command(f.runner,"join",f.body,f.ap);
  const avatar=f.net.tokens.get(f.run.avatarId);
  avatar.x=660;
  await assert.rejects(f.command(f.runner,"backdoor"),/Password on the runner's floor/);
  assert.equal(f.rolls.length,0);
  avatar.x=220;
  f.afterRoll=()=>{avatar.x=660;};
  await assert.rejects(f.command(f.runner,"backdoor"),/Password on the runner's floor/);
  assert.equal(f.run.opened,false);
  assert.equal(f.remaining,2);
});

test("Require AP separates discovery, range and permission to Jack In",async t=>{
  const {architectureDiscovered,entryOptions,requiresAccessPoint}=await import("../dist/scripts/access.js");
  const f=await fixture(t,false);
  assert.equal(requiresAccessPoint(f.net),true);
  f.body.x=1600;
  assert.equal(architectureDiscovered(f.net,f.runner),true);
  assert.deepEqual(entryOptions(f.body,f.runner),[{netScene:f.net,accessPoint:f.ap,blockedSight:false,outOfRange:true}]);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/connection range/);
  f.ap.flags["pneuma-nettools"].discovery.revealed=false;
  assert.equal(architectureDiscovered(f.net,f.runner),false);
  await assert.rejects(f.command(f.runner,"join",f.body),/discovered access point/);
  await assert.rejects(f.call(f.runner,"setAccessPointRequired",f.net,false),/Only a GM/);
  await f.call(f.gm,"setAccessPointRequired",f.net,false);
  assert.equal(architectureDiscovered(f.net,f.runner),true);
  assert.deepEqual(entryOptions(f.body,f.runner),[{netScene:f.net}]);
  await f.call(f.gm,"setJackInAllowed",f.net,false);
  await assert.rejects(f.command(f.runner,"join",f.body),/closed/);
  await f.call(f.gm,"setJackInAllowed",f.net,true);
  await f.command(f.runner,"join",f.body);
  assert.equal(f.run.bodyUuid,f.body.uuid);
  await f.command(f.runner,"out");
  await f.call(f.gm,"setAccessPointRequired",f.net,true);
  await assert.rejects(f.command(f.runner,"join",f.body),/discovered access point/);
});

test("access-point ownership, discovery, wall, elevation and range gates are checked on the GM", async t => {
  const f = await fixture(t);
  f.ap.flags["pneuma-nettools"].discovery.revealed=false;
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/discovered/);
  f.ap.flags["pneuma-nettools"].discovery.revealed=true;
  f.ap.x=550;
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/connection range/);
  f.ap.x=200;f.ap.elevation=7;
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/connection range/);
  f.ap.elevation=0;
  f.meat.walls.set("door",{id:"door",c:[200,100,200,300],door:1,ds:0,move:1,sight:20});
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/connection range/);
  f.meat.walls.get("door").sight=0;
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.remaining,2);
});

test("the world switch blocks stealth entry on the player and the GM while ordinary entry works", async t=>{
  const f=await fixture(t,false);
  game.settings={get:(_module,key)=>key==="allowStealthNetrunning" ? false : undefined};
  await assert.rejects(f.command(f.runner,"joinStealth",f.body,f.ap),/disabled Stealth Netrunning/);
  assert.equal(f.log.length,0,"The player does not submit a disabled action.");
  await assert.rejects(f.call(f.runner,"sendCommand",{
    sceneId:f.net.id,action:"joinStealth",bodyUuid:f.body.uuid,accessPointUuid:f.ap.uuid,runId:null,turnKey:"",total:null,
  }),/disabled Stealth Netrunning/);
  assert.equal(f.run,null);
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.bodyUuid,f.body.uuid);
});

test("revealed access points behind sight-only walls cannot be used until the sight line clears",async t=>{
  const {architectureDiscovered,entryOptions}=await import("../dist/scripts/access.js");
  const f=await fixture(t,false);
  const wall={id:"curtain",c:[200,100,200,200],door:1,ds:0,move:0,sight:20};
  f.meat.walls.set(wall.id,wall);
  assert.equal(architectureDiscovered(f.net,f.runner),true);
  assert.deepEqual(entryOptions(f.body,f.runner),[{netScene:f.net,accessPoint:f.ap,blockedSight:true}]);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/line of sight/);
  wall.ds=1;
  assert.equal(entryOptions(f.body,f.runner)[0].blockedSight,false);
  const previousCanvas=globalThis.canvas, previousConfig=globalThis.CONFIG;
  try {
    globalThis.canvas={ready:true,scene:f.meat};
    let nativeBlocked=false;
    globalThis.CONFIG={Canvas:{polygonBackends:{sight:{testCollision(start,end,options){
      assert.deepEqual([start.x,end.x],[150,250]);
      assert.deepEqual(options,{type:"sight",mode:"any",useThreshold:true});
      return nativeBlocked;
    }}}}};
    wall.ds=0;
    assert.equal(entryOptions(f.body,f.runner)[0].blockedSight,true,"A current wall blocks even if canvas edges miss it.");
    await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/line of sight/);
    wall.ds=1;
    nativeBlocked=true;
    assert.equal(entryOptions(f.body,f.runner)[0].blockedSight,true);
    await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/line of sight/);
  } finally {
    globalThis.canvas=previousCanvas;
    globalThis.CONFIG=previousConfig;
  }
  await f.command(f.runner,"join",f.body,f.ap);
  await f.command(f.runner,"out");
  wall.ds=0;
  await f.call(f.gm,"setAccessPointRequired",f.net,false);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/line of sight/);
  await f.command(f.runner,"join",f.body);
  assert.ok(f.run);
});

test("a changed round or ended run rejects stale commands, including a native roll finished after a turn change", async t => {
  const f = await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const old = {sceneId:f.net.id,runId:f.run.id,action:"backdoor",turnKey:"fight/1/0/runnerRow",total:15,bodyUuid:null,accessPointUuid:null};
  f.afterRoll=()=>f.combat.nextTurn();
  await assert.rejects(f.command(f.runner,"backdoor"),/turn changed/i); assert.equal(f.run.opened,false);
  assert.deepEqual(flag(f.row,"flags.pneuma-nettools.actions"),{round:1,spent:1});
  await assert.rejects(f.call(f.runner,"sendCommand",old),/turn changed/i);
  await f.command(f.gm,"out"); assert.equal(f.run,null);
  await assert.rejects(f.call(f.runner,"sendCommand",old),/run changed/i);
  assert.deepEqual(f.rolls,[7]);
});

test("outside-combat play stays on its original context and GM can clean up the run", async t => {
  const f = await fixture(t,false);
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.combatId,null); assert.equal(f.remaining,Infinity);
  game.combats.set(f.combat.id,f.combat);
  assert.equal((await f.call(f.runner,"getCombatContext",f.net)).combatId,f.combat.id);
  assert.equal(f.run.combatId,null,"displaying a fight does not spend this runner's out-of-combat budget");
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.solo,"watch");
  f.net.ownership.solo=3; // An explicit GM change during the run must survive cleanup.
  await f.command(f.runner,"backdoor"); assert.equal(f.run.opened,true);
  await f.command(f.gm,"out");
  assert.equal(f.net.ownership.solo,3); assert.equal(f.run,null);
  await f.call(f.gm,"clearLinks",f.net);
  assert.equal(await f.call(f.gm,"getCombatContext",f.net),undefined);
  assert.equal(f.net.tokenVision,true);assert.equal(f.net.tiles.get("f").hidden,false);
});

test("an ended encounter does not adopt the new fight; original users can leave without spending an action in it", async t => {
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.solo,"watch");
  f.combat.active=false;f.combat.started=false;
  const replacement={...f.combat,id:"new",active:true,started:true};
  game.combats.set(replacement.id,replacement);
  assert.equal((await f.call(f.runner,"getCombatContext",f.net)).combatId,f.combat.id);
  assert.equal(f.remaining,0);
  assert.equal(f.call(f.runner,"jackOutReason",f.net),"");
  await assert.rejects(f.command(f.runner,"backdoor"),/available NET Action/);
  await f.command(f.runner,"out");
  assert.equal(f.run,null);assert.equal(f.net.tokens.size,0);
  await f.call(f.gm,"setPlayerVisibility",f.net,false);
  assert.equal(f.net.ownership.solo,1);assert.equal(f.net.ownership.runner,undefined);
});

test("a deleted combatant no longer traps its runner in an active architecture",async t=>{
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const avatarId=f.run.avatarId;
  f.combat.nextTurn();
  f.combat.combatants.delete(f.row.id);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/Jack out of the current run/);
  assert.equal(f.call(f.runner,"jackOutReason",f.net),"");
  await f.command(f.runner,"out");
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.has(avatarId),false);
  f.combat.combatants.set(f.row.id,f.row);
  f.combat.nextTurn();
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.userId,f.runner.id);
});

for (const missing of ["body","avatar"]) test(`the runner can clear a connection with a missing ${missing}`,async t=>{
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const avatarId=f.run.avatarId;
  if (missing==="body") f.meat.tokens.delete(f.body.id);
  else f.net.tokens.delete(avatarId);
  f.combat.nextTurn();
  assert.equal(f.call(f.runner,"jackOutReason",f.net),"");
  await f.command(f.runner,"out");
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.has(avatarId),false);
  assert.equal(f.net.ownership.runner,undefined);
});

test("failed scene write rolls back Jack In, and a spoofed User update cannot initiate a runner action", async t => {
  const f=await fixture(t);
  f.emit(f.runner,{flags:{"pneuma-nettools":{request:JSON.stringify({id:"spoof",sceneId:f.net.id,runId:null,action:"join",bodyUuid:f.body.uuid,accessPointUuid:f.ap.uuid,turnKey:"fight/1/0/runnerRow"})}}},f.solo);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.run,null);assert.equal(f.log.length,0);
  const update=f.net.update;
  f.net.update=function(changes) {
    if ("flags.pneuma-nettools.run" in changes) throw new Error("simulated write failure");
    return update.call(this,changes);
  };
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/simulated write failure/);
  assert.equal(f.net.tokens.size,0);assert.equal(f.net.ownership.runner,undefined);
  assert.equal(flag(f.row,"flags.pneuma-nettools.actions"),undefined);
  f.net.update=async()=>undefined;
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/did not save/);
  assert.equal(f.net.tokens.size,0);
  assert.equal(flag(f.body,"flags.pneuma-nettools.meatspaceBlind"),undefined);
  assert.equal(flag(f.row,"flags.pneuma-nettools.actions"),undefined);
  f.net.update=update;
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.remaining,2);
});

test("hiding a public architecture preserves the runner and removes public spectator access",async t=>{
  const f=await fixture(t);
  f.net.ownership.editor=3;
  await assert.rejects(f.call(f.solo,"setPlayerVisibility",f.net,true),/Only a GM/);
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  assert.equal(f.net.ownership.default,0);
  await assert.rejects(f.command(f.solo,"watch"),/No run is active/);
  await f.command(f.runner,"join",f.body,f.ap);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.solo,"watch");
  const avatar=f.run.avatarId;
  await f.call(f.gm,"setPlayerVisibility",f.net,false);
  assert.equal(f.run.avatarId,avatar);
  assert.deepEqual(f.run.watchers,[]);
  assert.deepEqual(f.net.ownership,{default:0,solo:1,editor:3,runner:2});
  await assert.rejects(f.command(f.solo,"watch"),/visible to players/);
  await f.command(f.runner,"out");
  assert.equal(f.net.ownership.runner,undefined);
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  await f.call(f.gm,"clearLinks",f.net);
  assert.deepEqual(f.net.ownership,{default:0,solo:1,editor:3});
});

test("one architecture cannot link to two meatspace scenes; a scene accepts distinct architectures",async t=>{
  const f=await fixture(t);
  const other=scene("other"), next=scene("next");
  game.scenes.set(other.id,other);game.scenes.set(next.id,next);
  await assert.rejects(f.call(f.gm,"linkArchitectureHere",other,f.arch),/already linked/);
  next.flags["pneuma-nettools"]={sourceArchitecture:"Item.other"};
  await f.call(f.gm,"linkArchitectureHere",f.meat,{...f.arch,uuid:"Item.other"});
  assert.equal(f.net.flags["pneuma-nettools"].links.meatspaceSceneUuid,f.meat.uuid);
  assert.equal(next.flags["pneuma-nettools"].links.meatspaceSceneUuid,f.meat.uuid);
});

test("upgrading a listed map restores baseline access and retains temporary grants for an active run",async t=>{
  const f=await fixture(t);
  const flags=f.net.flags["pneuma-nettools"];
  const oldPublish=()=>{flags.visibility={previous:{default:0,solo:1}};f.net.ownership.default=2;f.net.ownership.solo=2;};
  oldPublish();
  await f.call(f.gm,"migratePublicViews");
  assert.deepEqual(f.net.ownership,{default:0,solo:1});
  assert.equal(flags.playerListed,true);
  assert.equal(flags.visibility,undefined);
  oldPublish();
  await f.command(f.runner,"join",f.body,f.ap);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.solo,"watch");
  await f.call(f.gm,"migratePublicViews");
  assert.deepEqual(f.net.ownership,{default:0,solo:2,runner:2});
  await f.command(f.runner,"out");
  assert.deepEqual(f.net.ownership,{default:0,solo:1});
  assert.equal(flags.playerListed,true);
});

for (const fault of ["","target","scene","missing","card"])
test("generated maps allow contextual checks, block locked routes and share the action budget"+(fault ? " with "+fault+" failure" : ""),async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  const object=(id,kind,floorId)=>({id,x:100,y:100,width:1,height:1,hidden:false,getCenterPoint:tokenCenter,
    get _source(){return this;},flags:{"pneuma-nettools":{generatedObject:{kind,floorId,slot:0}}}});
  f.net.tiles.clear();
  for (const token of [object("gate","password","entrance"),object("file","file","next")]) f.net.tokens.set(token.id,token);
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"entrance",rooms:[
    {id:"entrance",parentId:null,depth:1,branch:"a",x:100,y:100,bounds:[100,100,300,400]},
    {id:"next",parentId:"entrance",depth:2,branch:"a",x:300,y:100,bounds:[300,100,500,400]},
  ]});
  globalThis.Item=class {};
  Object.setPrototypeOf(f.arch,Item.prototype);
  globalThis.fromUuid=async uuid=>uuid===f.arch.uuid ? f.arch : null;
  f.actor.getEquippedCyberdeck().createRoll=()=>null;
  game.settings={get:(_module,key)=>key==="netActions" ? ["Backdoor","Eye-Dee","Activate Program","Deactivate Program","Zap"].map(name=>({name,description:name})) : undefined};
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  const cards=[];
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"card-"+cards.length,update:documentUpdate};
    cards.push(card);game.messages.set(card.id,card);return card;
  }};
  const act=(user,id,target)=>f.call(user,"runActivity",f.net,{id,target});
  await f.command(f.runner,"join",f.body,f.ap);
  const avatar=f.net.tokens.get(f.run.avatarId);
  assert.equal(avatar.x,100);
  await assert.rejects(act(f.solo,"backdoor","gate"),/connected runner/);
  await assert.rejects(act(f.runner,"eye-dee","file"),/runner's floor/);
  await assert.rejects(act(f.runner,"move","next"),/Backdoor/);
  assert.equal(f.remaining,2);
  await act(f.runner,"backdoor","gate");
  assert.equal(f.remaining,1);
  assert.deepEqual(f.run.session.unlocked,["gate"]);
  assert.equal(cards.at(-1).flags["pneuma-nettools"].visual.kind,"backdoor");
  await act(f.runner,"move","next");
  assert.equal(avatar.x,300);
  assert.equal(f.remaining,1);
  f.net.regions=new Collection([floorRegion("entrance-region",100,300),floorRegion("next-region",300,500)]);
  const map=flag(f.net,ns+"runMap");
  write(f.net,ns+"runMap",{...map,rooms:map.rooms.map(({bounds,...room})=>({...room,regionId:room.id+"-region"}))});
  await assert.rejects(act(f.runner,"eye-dee","file"),/runner's floor/);
  f.net.tokens.get("file").x=300;
  f.net.tokens.get("file").name="Payroll";
  const journalPageUuid="JournalEntry.records.JournalEntryPage.ledger";
  const ledger={id:"ledger",ownership:{default:-1,solo:1},update:documentUpdate,
    testUserPermission(user,level){return this.ownership[user.id]>=CONST.DOCUMENT_OWNERSHIP_LEVELS[level];}};
  const sibling={id:"other",ownership:{default:-1}};
  const journal={id:"records",ownership:{default:0},pages:new Collection([ledger,sibling])};
  game.journal=new Collection([journal]);
  f.arch.system.floors[1].index=1;
  write(f.arch,ns+"architecture",{version:2,floors:[
    {id:"next",depth:2,branch:"a",slots:[{index:1,id:"file-slot",properties:{journalPageUuid}}]}
  ]});
  f.arch.system.floors[1].dv="15";
  await act(f.runner,"eye-dee","file");
  assert.deepEqual(ledger.ownership,{default:-1,solo:1},"failed Eye-Dee grants no access");
  assert.match(cards.at(-1).content,/Failure/);
  assert.equal(cards.at(-1).flags["pneuma-nettools"].header.defenseLabel,"DV 15");
  assert.equal(cards.at(-1).flags["pneuma-nettools"].visual.success,false);
  assert.equal(f.run.session.files,undefined);
  f.combat.nextTurn();f.combat.nextTurn();
  f.arch.system.floors[1].dv="6";
  const {readArchitecture,buildLayout}=await import("../dist/scripts/architecture-model.js");
  write(f.net,ns+"builtLayout",buildLayout(f.arch.uuid,readArchitecture(f.arch)));
  f.arch.system.floors[1].dv="15";
  flag(f.arch,ns+"architecture").floors[0].slots[0].properties.journalPageUuid="JournalEntry.records.JournalEntryPage.other";
  await f.call(f.gm,"runActivity",f.net,{id:"eye-dee",target:"file"},f.run.id);
  assert.match(cards.at(-1).content,/Success.*Identified Payroll/);
  assert.doesNotMatch(cards.at(-1).content,/\d+ vs \d+/);
  assert.equal(cards.at(-1).flags["pneuma-nettools"].header.defenseLabel,"DV 6");
  assert.deepEqual(f.run.session.files,[{id:"file",title:"Payroll",journalPageUuid}]);
  assert.deepEqual(ledger.ownership,{default:-1,solo:1,runner:2});
  assert.deepEqual(journal.ownership,{default:0});
  assert.deepEqual(sibling.ownership,{default:-1});
  await act(f.runner,"eye-dee","file");
  ledger.ownership.runner=3;
  await act(f.runner,"eye-dee","file");
  assert.equal(ledger.ownership.runner,3,"existing Owner access is preserved");
  assert.deepEqual(f.run.session.files,[{id:"file",title:"Payroll",journalPageUuid}]);
  assert.deepEqual(f.run.session.identified,["file"]);
  assert.equal(f.remaining,0);
  assert.equal(cards.length,5);

  f.combat.nextTurn();f.combat.nextTurn();
  const nativeCalls=[];
  const deck=f.actor.getEquippedCyberdeck();
  const booster={id:"booster",name:"Native booster",system:{class:"booster",isRezzed:false}};
  deck.getInstalledItems=()=>[booster];
  deck.rezProgram=async(program,token)=>{assert.equal(token,avatar);program.system.isRezzed=true;nativeCalls.push("rez");};
  deck.derezProgram=async program=>{program.system.isRezzed=false;nativeCalls.push("derez");};
  deck.createRoll=(type,_actor,details)=>{
    assert.equal(type,"interfaceAbility");assert.equal(details.interfaceAbility,"zap");
    return {resultTotal:16,async roll(){nativeCalls.push("attack");}};
  };
  const foe={id:"ice",x:360,y:120,getCenterPoint:tokenCenter,name:"Guard ICE",actor:{uuid:"Actor.ice",type:"blackIce",items:new Collection(),
    system:{stats:{def:3,rez:{value:6}}},testUserPermission:user=>user===f.solo,update:documentUpdate,
    createStatRoll(stat){assert.equal(stat,"def");nativeCalls.push("defense");return {resultTotal:8,async roll(){}};}}};
  Object.setPrototypeOf(foe.actor,Actor.prototype);
  Object.defineProperty(foe,"_source",{get(){return this;}});
  f.net.tokens.set(foe.id,foe);
  await f.call(f.runner,"runActivity",f.net,{id:"activate-program",program:booster.id});
  assert.equal(booster.system.isRezzed,true);
  globalThis.Roll=class {async evaluate(){return {total:3};}};
  f.actor.system.stats={luck:{value:3}};
  f.actor.update=documentUpdate;
  const originalDialog=globalThis.nativeInterfaceDialog;
  globalThis.nativeInterfaceDialog=async(roll,event,roller,item)=>{
    assert.equal(roll.roleName,"Interface");
    assert.equal(roll.roleValue,4);
    assert.equal(event.type,"pneuma-net-interface");
    assert.equal(roller,f.actor);
    assert.equal(item,deck);
    return null;
  };
  await act(f.runner,"zap","ice");
  assert.equal(f.actor.system.stats.luck.value,3);
  assert.equal(f.remaining,2);
  globalThis.nativeInterfaceDialog=originalDialog;
  foundry.applications.api.DialogV2.wait=async()=>({modifier:-1,luck:2,mods:[{source:"Situational",value:2}]});
  const stealthAvatar=f.net.tokens.get(f.run.avatarId);
  write(stealthAvatar,"flags.pneuma-nettools.stealthUserId",f.runner.id);
  await act(f.runner,"zap","ice");
  assert.equal(flag(stealthAvatar,"flags.pneuma-nettools.stealthUserId"),undefined);
  foundry.applications.api.DialogV2.wait=async()=>({modifier:0,luck:0});
  const pending=f.run.session.exchange;
  assert.equal(pending.attack,19);
  assert.match(pending.attackBreakdown,/Situational 2/);
  assert.match(pending.attackBreakdown,/Modifier −1.*Luck 2/);
  assert.equal(f.actor.system.stats.luck.value,1);
  assert.equal(foe.actor.system.stats.rez.value,6);
  assert.equal(f.remaining,1);
  const card=game.messages.get(pending.messageId);
  assert.equal(card.flags["pneuma-nettools"].space,"netspace");
  assert.equal(card.flags["pneuma-nettools"].header.title,"Zap");
  assert.equal(card.flags["pneuma-nettools"].visual,undefined,"no effect while waiting for damage");
  assert.equal(card.flags["pneuma-nettools"].header.action,"Zap");
  assert.equal(card.flags["pneuma-nettools"].header.defenseLabel,"DEF");
  assert.equal(card.flags["pneuma-nettools"].pendingDamage.defense.total,8,"Black ICE rolls its own DEF without attacker Luck or modifiers");
  assert.match(card.content,/Attack.*19.*Defense.*8.*Hit/);
  assert.doesNotMatch(card.content,/Waiting for damage/);
  assert.deepEqual(nativeCalls,["rez","attack","defense"]);
  const damage=(user,roll)=>f.call(user,"netDamageAction",f.net,f.run.id,pending.messageId,roll);
  assert.equal(foe.actor.system.stats.rez.value,6,"defending only reveals the result");
  await assert.rejects(damage(f.solo,true),/attacker or GM/);
  await damage(f.runner,true);
  assert.doesNotMatch(card.content,/Awaiting application/);
  assert.equal(foe.actor.system.stats.rez.value,6,"rolling damage is separate from applying it");
  await assert.rejects(damage(f.runner,true),/already been rolled/);
  await assert.rejects(damage(f.runner,false),/target owner or GM/);
  if (fault) {
    if (fault==="missing") {
      game.messages.delete(pending.messageId);
      assert.deepEqual(f.call(f.runner,"missingCards",f.net),[]);
      const [missing]=f.call(f.gm,"missingCards",f.net);
      await as(f.gm,missing.dismiss);
      assert.equal(f.run.session.exchange,null);
      assert.equal(f.remaining,1);
      await f.command(f.runner,"out");
      assert.equal(f.run,null);
    } else {
      const doc={target:foe.actor,scene:f.net,card}[fault];
      doc.update=async()=>undefined;
      await assert.rejects(damage(f.solo,false),/did not save/);
      assert.equal(f.run.session.exchange.messageId,pending.messageId);
      assert.equal(card.flags["pneuma-nettools"].pendingDamage.rolls[0].total,3);
      assert.doesNotMatch(card.content,/lost 3 REZ/);
    }
    assert.equal(foe.actor.system.stats.rez.value,6);
    return;
  }
  await damage(f.solo,false);
  await assert.rejects(damage(f.solo,false),/no longer pending/);
  assert.equal(f.run.session.exchange,null);
  assert.equal(card.flags["pneuma-nettools"].space,"netspace");
  assert.equal(card.flags["pneuma-nettools"].header.defenderName,foe.name);
  assert.deepEqual(card.flags["pneuma-nettools"].visual,{scene:f.net.id,source:f.run.avatarId,target:"ice",kind:"zap",success:true,brain:false});
  assert.equal(foe.actor.system.stats.rez.value,3);
  assert.match(game.messages.get(pending.messageId).content,/Attack.*19.*Defense.*8.*Hit/);
  assert.match(game.messages.get(pending.messageId).content,/REZ Damage.*1d6.*3/);
  assert.match(card.content,/lost 3 REZ/);
  assert.doesNotMatch(card.content,/Application result|REZ 6|REZ remaining|\(success\)/);
  assert.equal(f.remaining,1);
  await assert.rejects(f.call(f.solo,"respondToNetAttack",f.net,f.run.id,pending.messageId,false),/no longer pending/);
  await f.command(f.runner,"out");
  assert.equal(ledger.ownership.runner,3);
  assert.equal(booster.system.isRezzed,false);
  assert.deepEqual(nativeCalls,["rez","attack","defense","derez"]);
});

test("Pathfinder scouts past a beaten DV without releasing Password movement gates",async t=>{
  const f=await fixture(t);
  delete f.net.flags["pneuma-nettools"].obstacle;
  const generated=value=>({"pneuma-nettools":{generated:value}});
  const gate={id:"gate",x:300,y:100,width:1,height:1,hidden:false,
    flags:{"pneuma-nettools":{generatedObject:{kind:"password",floorId:"2",slot:0}}}};
  f.net.tiles.clear();
  f.net.tokens.set(gate.id,gate);
  const entry={id:"entry-passage",move:0,sight:20,flags:generated({kind:"passage",source:"1",destination:"2"})};
  const exit={id:"exit-passage",move:20,sight:20,flags:generated({kind:"passage",source:"2",destination:"3"})};
  f.net.walls=new Collection([entry,exit]);
  f.arch.system.floors=f.arch.system.floors.map(row=>({...row,floor:String(Number(row.floor)+1)}));
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"1",rooms:["1","2","3"].map((id,i)=>({
    id,parentId:i ? String(i) : null,depth:i+1,branch:"a",x:100+200*i,y:100,bounds:[100+200*i,100,300+200*i,400]
  }))});
  globalThis.Item=class {};
  Object.setPrototypeOf(f.arch,Item.prototype);
  globalThis.fromUuid=async uuid=>uuid===f.arch.uuid ? f.arch : null;
  const page={id:"notes",uuid:"JournalEntry.records.JournalEntryPage.notes",ownership:{},update:documentUpdate,
    testUserPermission(user,level){return this.ownership[user.id]>=CONST.DOCUMENT_OWNERSHIP_LEVELS[level];}};
  const sibling={id:"private",ownership:{}};
  const journal={id:"records",uuid:"JournalEntry.records",ownership:{},pages:new Collection([page,sibling])};
  game.journal=new Collection([journal]);
  game.settings={get:(_module,key)=>key==="netActions" ? ["Backdoor","Pathfinder"].map(name=>({name,description:name})) :
    key==="pathfinderDiscovery" ? [{architectureUuid:f.arch.uuid,journalPageUuid:page.uuid,dv:5}] : undefined};
  let total=5;
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:total,async roll(){}});
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"card-"+game.messages.size,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  await f.command(f.runner,"join",f.body,f.ap);
  const act=(id,target)=>f.call(f.runner,"runActivity",f.net,{id,target});
  const reveal=(user,levels)=>f.call(user,"sendCommand",{action:"revealPathfinder",sceneId:f.net.id,runId:f.run.id,
    messageId:game.messages.contents.at(-1).id,levels,turnKey:"",bodyUuid:null,accessPointUuid:null,total:null});
  const shade={id:"shade",parent:f.net,name:"Shade",actor:{type:"blackIce",system:{stats:{rez:{value:15}}}},
    _source:{x:300,y:100,elevation:0},getCenterPoint:tokenCenter};
  f.net.tokens.set(shade.id,shade);
  await act("pathfinder");
  assert.deepEqual(journal.ownership,{});
  assert.deepEqual(page.ownership,{});
  assert.equal(f.run.session.discoveryPageUuid,undefined);
  assert.deepEqual(f.run.session.scoutedFloors??[],[]);
  await assert.rejects(reveal(f.runner),/Only a GM/);
  await reveal(f.gm);
  await assert.rejects(reveal(f.gm,2),/no longer pending/);
  assert.deepEqual(f.run.session.scoutedFloors,["2"]);
  assert.equal(f.run.session.detectedShades,undefined);
  assert.deepEqual(flag(f.net,"flags.pneuma-nettools.run.revealedFloors"),["1","2"]);
  assert.deepEqual(flag(f.net,"flags.pneuma-nettools.run.enteredFloors"),["1"]);
  total=14;
  await act("pathfinder");
  assert.equal(page.ownership[f.runner.id],2);
  assert.equal(f.run.session.discoveryPageUuid,page.uuid);
  assert.deepEqual(journal.ownership,{});
  assert.deepEqual(sibling.ownership,{});
  const link=game.messages.contents.find(card=>card.content.includes("@UUID["+page.uuid+"]"));
  assert.ok(link.whisper.includes(f.runner.id) && !link.whisper.includes(f.solo.id));
  assert.deepEqual(f.run.session.pendingScouts[0].raw,["2","3"]);
  const scoutCard=game.messages.contents.at(-1);
  assert.equal(f.run.session.pendingScouts[0].messageId,scoutCard.id);
  game.messages.delete(scoutCard.id);
  const [pending]=f.call(f.gm,"missingCards",f.net);
  assert.match(pending.label,/Pathfinder/);
  game.messages.set(scoutCard.id,scoutCard);
  await assert.rejects(as(f.gm,pending.dismiss),/missing card/);
  await assert.rejects(reveal(f.gm,-1),/whole number/);
  await reveal(f.gm,2);
  assert.deepEqual(f.run.session.detectedShades,[shade.id]);
  f.net.tokens.delete(shade.id);
  assert.equal(f.run.session.discoveryPageUuid,page.uuid);
  assert.deepEqual(f.run.session.scoutedFloors,["2","3"]);
  assert.deepEqual(flag(f.net,"flags.pneuma-nettools.run.revealedFloors"),["1","2","3"]);
  assert.deepEqual(flag(f.net,"flags.pneuma-nettools.run.enteredFloors"),["1"]);
  assert.equal(exit.move,20);
  await act("move","2");
  await assert.rejects(act("move","3"),/Backdoor/);
  await act("move","1");
  await act("move","2");
  f.combat.nextTurn();f.combat.nextTurn();
  total=7;
  await act("backdoor","gate");
  assert.equal(exit.move,0);
  assert.equal(exit.sight,20);
  await f.command(f.runner,"out");
  assert.equal(exit.move,20);
  assert.equal(entry.move,0);
});

test("lying-in-wait ICE rolls Speed once, joins first, pursues and rolls one attack on its turn",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  f.combat.scene=null;
  f.row.sceneId=f.meat.id;
  globalThis.Combat={create:async()=>assert.fail("An unlinked Meatspace encounter must not be duplicated")};
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"1",rooms:["1","2","3"].map((id,i)=>({
    id,parentId:i ? String(i) : null,depth:i+1,branch:"a",x:100+200*i,y:100,bounds:[100+200*i,100,300+200*i,400],
  }))});
  f.row.initiative=12;
  const turns=()=>[...f.combat.combatants].sort((a,b)=>(b.initiative??0)-(a.initiative??0));
  Object.defineProperty(f.combat,"turns",{get:turns});
  f.combat.nextTurn=async function(){this.combatant=turns()[++this.turn];};
  f.combat.update=async({turn})=>{f.combat.turn=turn;f.combat.combatant=turns()[turn];};
  f.combat.createEmbeddedDocuments=async(type,data)=>{
    assert.equal(type,"Combatant");
    return data.map(row=>{
      const entry={...row,id:"ice-row"};
      f.combat.combatants.set(entry.id,entry);
      f.combat.combatant=turns()[f.combat.turn];
      return entry;
    });
  };
  f.combat.deleteEmbeddedDocuments=async(_type,ids)=>{for (const id of ids) f.combat.combatants.delete(id);};
  const relocations=[];
  const pursuitWall={id:"pursuit-wall",c:[300,200,700,200],move:CONST.WALL_MOVEMENT_TYPES.NORMAL};
  f.net.walls.set(pursuitWall.id,pursuitWall);
  const ice={id:"ice",x:400,y:100,width:1,height:1,name:"Wisp",actorId:"wisp",hidden:false,update:documentUpdate,getCenterPoint:tokenCenter,
    texture:{scaleX:-0.9,scaleY:1},
    async move({x,y,action,snapped},options){
      assert.equal(snapped,true);
      assert.equal(options.showRuler,false);
      const movement=CONFIG.Token.movement.actions[action];
      if (movement?.walls!==null && f.net.walls.has(pursuitWall.id)) return false;
      assert.equal(movement.teleport,true);
      assert.equal(movement.measure,false);
      assert.equal(movement.canSelect(),false);
      assert.deepEqual(movement.getAnimationOptions(),{movementSpeed:10});
      await this.update({x,y});
      relocations.push([x,y]);
      return true;
    },
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"2"}}},
    actor:{uuid:"Actor.wisp",type:"blackIce",name:"Wisp",items:new Collection(),system:{stats:{spd:4,atk:4,per:4,rez:{value:15}}}}};
  Object.defineProperty(ice,"_source",{get(){return this;}});
  ice.toObject=()=>({id:ice.id,x:ice.x,y:ice.y,flags:structuredClone(ice.flags)});
  f.net.tokens.set(ice.id,ice);
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  const cards=[];
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"ice-card-"+cards.length,update:documentUpdate};
    cards.push(card);game.messages.set(card.id,card);return card;
  }};
  f.actor.system.stats={luck:{value:3}};
  f.actor.system.derivedStats={hp:{value:20}};
  f.actor.update=documentUpdate;
  f.actor.effects=[];
  f.actor.createEmbeddedDocuments=async(_type,data)=>data.map(effect=>{
    const document={...effect,id:"wisp-effect"};
    f.actor.effects.push(document);
    return document;
  });
  f.row.actor=f.actor;
  Object.setPrototypeOf(f.actor,Actor.prototype);
  await f.call(f.gm,"registerBlackICE");
  await f.call(f.gm,"registerNetMovementRestriction");
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.combatId,f.combat.id);
  assert.equal(f.call(f.runner,"getCombatContext",f.net).combatId,f.combat.id);
  const waiting={id:"ice-row",token:ice,initiative:8,update:documentUpdate};
  f.combat.combatants.set(waiting.id,waiting);
  f.combat.turn=turns().indexOf(waiting);
  f.combat.combatant=waiting;
  await f.emitNetHook("updateCombat",f.combat,{turn:f.combat.turn});
  assert.equal(f.combat.combatant.id,"soloRow","a waiting defender skips its turn");
  assert.equal(f.combat.combatants.get(waiting.id),waiting);
  await f.combat.update({turn:0});
  assert.equal(cards.length,0);
  const avatar=f.net.tokens.get(f.run.avatarId);
  const preMove=(user,x,via)=>f.emitLocal(user,"preMoveToken",avatar,{
    origin:{x:avatar.x,y:avatar.y},destination:{x,y:avatar.y},
    pending:{waypoints:via===undefined ? [] : [{x:via,y:avatar.y}]},
  });
  assert.equal(preMove(f.runner,300),undefined);
  await as(f.gm,()=>avatar.update({x:300,y:100}));
  assert.equal(cards.length,0,"the GM has not opened the attack card yet");
  assert.equal(preMove(f.runner,500),false,"an immediate second drag cannot leave an unchecked ICE floor");
  await assert.rejects(f.call(f.runner,"runActivity",f.net,{id:"move",target:"3"}),/pending Black ICE check/);
  await f.emitNetHook("updateToken",avatar,{x:avatar.x});
  assert.equal(cards.length,1);
  assert.equal(turns()[0].initiative,13);
  assert.equal(turns()[0],waiting,"the ambush reuses the waiting defender's entry");
  assert.equal(f.combat.combatant,f.row);
  assert.match(cards[0].content,/Waiting for.*Speed/);
  assert.doesNotMatch(cards[0].content,/11/);
  assert.equal(preMove(f.gm,100),false,"GM-controlled runners also wait for defense before changing floors");
  assert.equal(preMove(f.runner,300,500),false,"a path cannot leave the floor and return during defense");
  assert.equal(preMove(f.runner,400),undefined,"movement within the floor remains available");
  assert.equal(f.emitLocal(f.runner,"preUpdateToken",avatar,{x:100}),false,"direct updates cannot bypass pending defense");
  await f.emitNetHook("updateToken",avatar,{x:avatar.x});
  assert.equal(cards.length,1);
  foundry.applications.api.DialogV2.wait=async()=>({modifier:1,luck:1});
  await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[0].id,false);
  assert.equal(f.actor.system.stats.luck.value,2);
  assert.match(cards[0].content,/Runner Speed.*13/);
  const header=cards[0].flags["pneuma-nettools"].header;
  assert.deepEqual([header.title,header.action,header.defenseLabel],["Ambush","Ambush","Speed"]);
  assert.equal(f.combat.combatant,f.row,"a reactive ambush cannot end the runner's turn");
  assert.doesNotMatch(cards[0].content,/Brain Damage/);
  assert.equal(preMove(f.runner,500),undefined,"resolving the check unlocks floor movement");
  const obstacles=[{x:600,y:100,hidden:true},{x:500,y:200,width:2},{x:500,y:300},{x:600,y:300}];
  for (const [i,position] of obstacles.entries()) {
    const token={id:"occupant-"+i,width:1,height:1,...position,getCenterPoint:tokenCenter};
    Object.defineProperty(token,"_source",{get(){return this;}});
    f.net.tokens.set(token.id,token);
  }
  await f.call(f.runner,"runActivity",f.net,{id:"move",target:"3"});
  assert.deepEqual(relocations,[],"a full floor leaves the ICE in place");
  assert.deepEqual(ice.texture,{scaleX:-0.9,scaleY:1});
  f.net.tokens.delete("occupant-3");
  f.combat.round=2; f.combat.turn=0; f.combat.combatant=turns()[0];
  await f.emitNetHook("updateCombat",f.combat,{round:2,turn:0});
  assert.deepEqual(relocations,[[600,300]],"the ICE crosses the wall to the only open square");
  assert.ok(Math.abs(ice.texture.scaleX+0.72)<1e-12);
  assert.equal(ice.texture.scaleY,0.8);
  assert.deepEqual([ice.width,ice.height],[1,1]);
  await f.call(f.gm,"recheckIceFloor",avatar);
  assert.deepEqual(relocations,[[600,300]],"the ICE stays put while the runner is on the same floor");
  assert.equal(cards.length,2);
  assert.match(cards[1].content,/Wisp Attack/);
  await f.emitNetHook("updateCombat",f.combat,{round:2,turn:0});
  assert.equal(cards.length,2);
  foundry.applications.api.DialogV2.wait=async()=>({modifier:0,luck:0});
  f.actor.bonuses={brainDamageReduction:1};
  globalThis.Roll=class {async evaluate(){return {total:2};}};
  await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[1].id,false);
  assert.equal(f.actor.system.derivedStats.hp.value,20);
  assert.equal(f.actor.effects.length,0);
  assert.equal(preMove(f.runner,300),false);
  const dice=[];
  game.dice3d={async showForRoll(...args){dice.push(args);}};
  await f.call(f.gm,"netDamageAction",f.net,f.run.id,cards[1].id,true);
  assert.equal(f.combat.combatant.id,"ice-row","rolling damage does not end the turn");
  assert.equal(f.actor.system.derivedStats.hp.value,20);
  assert.equal(dice.length,1);
  assert.deepEqual(dice[0].slice(1),[f.gm,true,null,false]);
  await f.call(f.runner,"netDamageAction",f.net,f.run.id,cards[1].id,false);
  assert.equal(dice.length,1);
  assert.equal(f.actor.system.derivedStats.hp.value,19);
  assert.equal(f.actor.system.stats.hp,undefined);
  assert.match(cards[1].content,/Brain Damage.*1d6.*2/);
  assert.match(cards[1].content,/lost 1 HP/);
  assert.equal(f.actor.effects[0].flags["pneuma-nettools"].netEffect.actions.amount,-1);

  assert.equal(f.combat.combatant,f.row,"applied damage and effects end the ICE turn");
  f.actor.getEquippedCyberdeck().createRoll=()=>null;
  game.settings={get:(_module,key)=>key==="netActions" ? [{name:"Slide",description:"Slide"}] : undefined};
  const slideDice=[2,9,7,2];
  globalThis.Roll=class {async evaluate(){return {total:slideDice.shift()};}};
  const slide=()=>f.call(f.runner,"runActivity",f.net,{id:"slide",target:ice.id});
  await slide();
  await assert.rejects(slide(),/use limit for this turn/);
  const superballs={id:"superballs",name:"Superballs",system:{class:"booster",isRezzed:true,rez:{value:4}},update:documentUpdate};
  f.actor.getEquippedCyberdeck().getInstalledItems=()=>[superballs];
  await slide();
  assert.equal(superballs.system.isRezzed,false);
  assert.deepEqual(slideDice,[],"Slide automatically rolls the pursuing ICE's PER");
  assert.match(cards[3].content,/Escaped/);
  assert.match(cards[3].content,/Superballs allowed an extra Slide/);
  globalThis.Roll=class {async evaluate(){return {total:2};}};
  const lastPosition=ice.x;
  await f.call(f.runner,"runActivity",f.net,{id:"move",target:"2"});
  assert.equal(ice.x,lastPosition,"a successful Slide leaves the ICE where pursuit ended");
  assert.deepEqual(ice.texture,{scaleX:-0.9,scaleY:1});
  assert.equal(f.combat.combatants.has("ice-row"),false);

  // A forced exit can owe damage from several previously encountered ICE.
  const otherIce={...ice,id:"other-ice",name:"Second Wisp"};
  f.net.tokens.set(otherIce.id,otherIce);
  const run=f.run;
  foundry.applications.api.DialogV2.wait=async()=>"confirm";
  await f.command(f.runner,"unsafeOut");
  assert.equal(f.run.exiting,true);
  await assert.rejects(f.command(f.runner,"out"),/in progress/);
  for (const hp of [18,17]) {
    const card=cards.at(-1);
    assert.match(card.content,/Unsafe Jack Out/);
    assert.equal(f.run.id,run.id);
    await f.call(f.gm,"netDamageAction",f.net,run.id,card.id,true);
    assert.equal(f.actor.system.derivedStats.hp.value,hp+1);
    await f.call(f.runner,"netDamageAction",f.net,run.id,card.id,false);
    assert.equal(f.actor.system.derivedStats.hp.value,hp);
    assert.match(card.content,/Brain Damage/);
    assert.doesNotMatch(card.content,/brain damage \(|HP \d+/);
  }
  assert.equal(f.run,null);
});

for (const target of ["personnel","program"]) test("custom "+target+" ICE applies the saved profile through the damage card",async t=>{
  const f=await fixture(t);
  const kind="custom-regression";
  const profile={target,damage:"5",destroyAtZero:true,effects:target==="personnel" ? [
    {kind:"stats",stats:["tech","cool","will","body","emp"],amount:"-1d6",minimum:1,duration:"hours",time:"1"},
    {kind:"program",action:"destroy",target:"installed",count:1,includeIce:false},
    {kind:"manual",text:"Trigger the silent alarm."},
  ] : []};
  const custom={id:kind,label:"Custom ICE",art:"ice.webp",group:"Custom",template:"blackice",fields:[],iceProfile:profile};
  game.settings={get:(_module,key)=>key==="objectCatalog" ? {overrides:{},custom:[custom]} : undefined};
  game.time={worldTime:100};
  game.messages=new Collection();
  CONST.ACTIVE_EFFECT_MODES={ADD:2};
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  globalThis.ChatMessage={create:async data=>{
    const card={...data,id:"custom-card",author:f.gm,update:documentUpdate};
    game.messages.set(card.id,card);
    return card;
  }};
  const rolls=[];
  globalThis.Roll=class {
    constructor(formula){this.formula=formula;}
    async evaluate(){rolls.push(this.formula);return {formula:this.formula,total:this.formula==="-1d6" ? -3 : Number(this.formula)};}
  };
  f.actor.system.derivedStats={hp:{value:16}};
  const stats={tech:{value:2},cool:{value:6},will:{value:6},body:{value:8},emp:{value:3}};
  f.actor.system.stats=stats;
  f.actor.update=documentUpdate;
  f.actor.effects=[];
  f.actor.createEmbeddedDocuments=async(_type,data)=>{f.actor.effects.push(...data); return data;};
  let programs=[];
  const defender={id:"test-defender",name:"Test Defender",system:{class:"defender",isRezzed:target==="program",rez:{value:4}},
    effects:[],update:documentUpdate,async delete(){programs=programs.filter(item=>item!==this);}};
  programs.push(defender);
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=type=>type==="program" ? programs : [];
  deck.reduceRezProgram=async(item,damage)=>item.update({"system.rez.value":Math.max(0,item.system.rez.value-damage)});
  deck.derezProgram=async item=>item.update({"system.isRezzed":false});
  await f.command(f.runner,"join",f.body,f.ap);
  const ice={id:"custom-ice",name:"Custom ICE",parent:f.net,actorId:"ice-actor",hidden:false,x:100,y:100,
    width:1,height:1,getCenterPoint:tokenCenter,
    actor:{type:"blackIce",system:{class:"antipersonnel",stats:{rez:{value:12}}}},
    flags:{"pneuma-nettools":{generatedIce:{kind,floorId:"a"},iceSeen:[f.run.id]}}};
  Object.defineProperty(ice,"_source",{get(){return this;}});
  f.net.tokens.set(ice.id,ice);
  if (target==="program") {
    defender.system.isRezzed=false;
    const avatar=f.net.tokens.get(f.run.avatarId);
    write(f.net,"flags.pneuma-nettools.runMap",{entryId:"a",rooms:[
      {id:"a",parentId:null,x:100,y:100,bounds:[0,0,1000,1000]},
    ]});
    await f.call(f.gm,"recheckIceFloor",avatar);
    assert.equal(ice.flags["pneuma-nettools"].iceEngagement,undefined);
    assert.equal(game.messages.size,0,"Anti-Program ICE only wakes for an eligible rezzed program");
    defender.system.isRezzed=true;
  }
  const runId=f.run.id;
  assert.equal(await f.call(f.gm,"unsafeIceExit",f.net,f.run,{id:"source"}),true);
  const card=game.messages.get("custom-card");
  assert.equal(card.flags["pneuma-nettools"].pendingDamage.specs[0].label,target==="personnel" ? "Brain Damage" : "REZ Damage");
  custom.iceProfile={target:"personnel",damage:"99",destroyAtZero:false,effects:[]};
  await f.call(f.gm,"netDamageAction",f.net,runId,card.id,true);
  await f.call(f.runner,"netDamageAction",f.net,runId,card.id,false);
  assert.equal(f.run,null);
  assert.equal(f.actor.system.derivedStats.hp.value,target==="personnel" ? 11 : 16);
  assert.deepEqual(programs,[]);
  if (target==="personnel") {
    assert.deepEqual(rolls,["5","-1d6"]);
    assert.deepEqual(f.actor.effects[0].changes.map(({key,value})=>[key,value]),[
      ["system.stats.tech.value","-1"],["system.stats.cool.value","-3"],["system.stats.will.value","-3"],
      ["system.stats.body.value","-3"],["system.stats.emp.value","-2"],
    ]);
    assert.match(card.content,/silent alarm/);
  } else {
    assert.deepEqual(rolls,["5"]);
    assert.equal(defender.system.rez.value,0);
  }
});

test("Portal lets one runner cross a closed Password and traps them if it derezzes",async t=>{
  const f=await fixture(t);
  const {netMoveBlock,trappedByPortal}=await import("../dist/scripts/net-session.js");
  const ns="flags.pneuma-nettools.";
  const entry={id:"entry",parentId:null,x:100,y:100,bounds:[0,0,300,300]};
  const beyond={id:"beyond",parentId:"entry",x:400,y:100,bounds:[300,0,600,300]};
  write(f.net,ns+"runMap",{entryId:entry.id,rooms:[entry,beyond]});
  f.net.tiles.clear();
  const portal={id:"portal",name:"Portal",system:{class:"booster",isRezzed:true},update:documentUpdate};
  f.actor.getEquippedCyberdeck().getInstalledItems=()=>[portal];
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(portal.system.isRezzed,false);
  portal.system.isRezzed=true;
  const run=f.run;
  const avatar=f.net.tokens.get(run.avatarId);
  const password={id:"password",x:100,y:100,width:100,height:100,flags:{"pneuma-nettools":{generated:{kind:"password",floorId:entry.id}}}};
  f.net.tiles.set(password.id,password);
  run.session={...run.session,unlocked:[],portals:[{floor:entry.id,obstruction:password.id,owner:run.id,program:portal.id,allowed:[avatar.id]}]};
  assert.equal(netMoveBlock(f.net,run,f.actor,entry,beyond),undefined);
  assert.match(netMoveBlock(f.net,{...run,avatarId:"other"},f.actor,entry,beyond),/Backdoor/);
  avatar.x=400;
  assert.equal(trappedByPortal(f.net,run),false);
  portal.system.isRezzed=false;
  assert.equal(trappedByPortal(f.net,run),true);
  assert.match(netMoveBlock(f.net,run,f.actor,beyond,entry),/Portal closed/);
  run.session.unlocked.push(password.id);
  assert.equal(trappedByPortal(f.net,run),false);
});

test("Reflector absorbs REZ damage and only applies backlash outside Jack Out",async t=>{
  const f=await fixture(t);
  const {activeReflector,changeProgram,nativeRezDamage}=await import("../dist/scripts/native-net.js");
  const reflector={id:"reflector",name:"Reflector",system:{class:"defender",isRezzed:true,rez:{value:4}},update:documentUpdate};
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=()=>[reflector];
  deck.reduceRezProgram=async(item,damage)=>item.update({"system.rez.value":Math.max(0,item.system.rez.value-damage),"system.isRezzed":false});
  f.actor.system.derivedStats={hp:{value:30}};
  f.actor.update=documentUpdate;
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.ChatMessage={getSpeaker:()=>({}),async create(){}};
  assert.equal(activeReflector(f.actor),reflector);
  await as(f.gm,()=>nativeRezDamage(f.actor,reflector,11));
  assert.equal(reflector.system.rez.value,0);
  assert.equal(f.actor.system.derivedStats.hp.value,23,"the 7 HP came from backlash, with no excess Zap damage");
  reflector.system.isRezzed=true;
  await as(f.gm,()=>changeProgram(f.actor,reflector,false,undefined,{jackingOut:true}));
  assert.equal(f.actor.system.derivedStats.hp.value,23);
});

test("Multishot spends once and reserves a free Bolt attack with its ATK modifier",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  write(f.net,ns+"runMap",{entryId:"entry",rooms:[{id:"entry",parentId:null,x:100,y:100,bounds:[0,0,500,500]}]});
  const programs=["Multishot","Hellbolt","Vrizzbolt"].map((name,index)=>({id:"prog"+index,name,system:{class:"antipersonnelattacker",atk:3,isRezzed:false}}));
  f.actor.getEquippedCyberdeck().getInstalledItems=()=>programs;
  const role={id:"target-role",type:"role",system:{rank:4}};
  const target={id:"target",name:"Target",x:200,y:100,hidden:false,getCenterPoint:tokenCenter,
    actor:{uuid:"Actor.target",name:"Target",type:"mook",items:new Collection([role]),system:{roleInfo:{activeNetRole:role.id}}}};
  Object.defineProperty(target,"_source",{get(){return this;}});
  f.net.tokens.set(target.id,target);
  game.settings={get:()=>undefined};
  game.messages=new Collection();
  globalThis.Roll=class {async evaluate(){return {total:5};}};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,id:"multishot-"+game.messages.size,author:f.gm,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  await f.command(f.runner,"join",f.body,f.ap);
  const activate=(program,target)=>f.call(f.runner,"runActivity",f.net,{id:"activate-program",program,target});
  assert.equal(f.remaining,2);
  await activate(programs[0].id);
  assert.equal(f.remaining,1);
  assert.equal(f.run.session.multishot.remaining,2);
  await activate(programs[1].id,target.id);
  assert.equal(f.remaining,1);
  assert.equal(f.run.session.multishot.remaining,1);
  assert.equal(f.run.session.exchange.attackModifier,-2);
  assert.equal(f.run.session.exchange.attack,7);
});

test("Murphy and Gremlin's randomized activation pays once and derezzes a running selection",async t=>{
  const f=await fixture(t);
  const scope="flags.pneuma-nettools.";
  write(f.net,scope+"runMap",{entryId:"entry",rooms:[{id:"entry",parentId:null,x:100,y:100,bounds:[0,0,500,500]}]});
  const balls={id:"balls",name:"Superballs",system:{class:"booster",isRezzed:false},update:documentUpdate};
  f.actor.getEquippedCyberdeck().getInstalledItems=()=>[balls];
  f.combat.turns=[...f.combat.combatants];
  f.actor.effects=[{flags:{"pneuma-nettools":{netEffect:{
    untilTurn:{combatId:f.combat.id,combatantId:f.row.id,round:1,turn:0},onTurn:{randomizeProgram:true,restrictSlide:true},
  }}}}];
  game.settings={get:()=>undefined};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={getSpeaker:()=>({}),async create(){}};
  await f.command(f.runner,"join",f.body,f.ap);
  const activate=()=>f.call(f.runner,"runActivity",f.net,{id:"activate-program",program:balls.id});
  await activate();
  assert.equal(f.remaining,1);
  assert.equal(f.run.session.scrambled.programId,balls.id);
  assert.equal(balls.system.isRezzed,false);
  await activate();
  assert.equal(f.remaining,1);
  assert.equal(balls.system.isRezzed,true);
  await activate();
  assert.equal(f.remaining,0);
  assert.equal(balls.system.isRezzed,false);
});

test("Swarm redirects an activated Booster until the victim's turn and Possessor can copy it on Jack Out",async t=>{
  const f=await fixture(t);
  const {activePossessions,borrowedPrograms,effectivePrograms,expireSwarm,settlePossessions,swarmLocked}=await import("../dist/scripts/progmas.js");
  const getItemData=function(){return {name:this.name,img:this.img,system:structuredClone(this.system)};};
  const possessor={id:"possessor",name:"Possessor",system:{class:"antiprogramattacker",isRezzed:true},
    update:documentUpdate,toObject:getItemData};
  const worm={id:"worm",name:"Worm",system:{class:"booster",isRezzed:true},
    update:documentUpdate,toObject:getItemData,async delete(){this.deleted=true;}};
  f.actor.getEquippedCyberdeck().getInstalledItems=()=>[possessor];
  const deck={id:"victim-deck",type:"cyberdeck",system:{equipped:"equipped"},getInstalledItems:()=>worm.deleted ? [] : [worm]};
  const actor={id:"victim",uuid:"Actor.victim",items:new Collection([deck]),getEquippedCyberdeck:()=>deck};
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(possessor.system.isRezzed,false);
  possessor.system.isRezzed=true;
  const controller=f.run.id;
  const target={id:"victim",uuid:"Scene.net.Token.victim",actor,parent:f.net};
  f.net.tokens.set(target.id,target);
  const party=flag(f.net,"flags.pneuma-nettools.run");
  party.members.push({id:"victim",avatarId:target.id,bodyUuid:target.uuid,userId:f.solo.id,
    combatId:f.combat.id,combatantId:"soloRow",resident:true});
  const swarm={controller,victim:"victim",turn:"fight/1/0/runnerRow",changes:{worm:true},lockRound:1};
  party.shared={...party.shared,swarms:[swarm]};
  const victim=()=>({...party.members[1],session:{...party.shared}});
  assert.equal(borrowedPrograms(f.net,f.run,swarm.turn)[0].item,worm);
  assert.ok(effectivePrograms(f.actor,f.net).includes(worm));
  assert.ok(!effectivePrograms(actor,f.net).includes(worm));
  f.combat.nextTurn();
  await as(f.gm,()=>expireSwarm(f.net,victim(),f.combat));
  assert.equal(worm.system.isRezzed,false);
  assert.equal(swarmLocked(victim(),worm,f.combat),true);
  assert.ok(!effectivePrograms(f.actor,f.net).includes(worm));
  worm.system.isRezzed=true;
  party.shared.possessions=[{controller,victim:"victim",possessor:possessor.id,program:worm.id,recipient:controller}];
  assert.equal(activePossessions(f.net,victim()).length,1);
  assert.equal(await f.call(f.gm,"canDirectIce",f.net,victim(),worm),false,"possession locks Direct even on the victim's turn");
  await as(f.gm,()=>settlePossessions(f.net,victim()));
  assert.equal(worm.deleted,true);
  assert.equal(possessor.name,"Worm");
  assert.equal(possessor.system.isRezzed,false);
});

test("Typhoid Mary destroys the attacking program or falls back to hardware for Zap",async t=>{
  const f=await fixture(t);
  const {maryDetonation}=await import("../dist/scripts/progmas.js");
  const sword={id:"sword",name:"Sword",system:{class:"antiprogramattacker",isRezzed:false},async delete(){this.deleted=true;}};
  const hardware={id:"hardware",name:"Hardware",async delete(){this.deleted=true;}};
  f.actor.getEquippedCyberdeck().getInstalledItems=type=>type==="program" && !sword.deleted ? [sword] :
    type==="itemUpgrade" && !hardware.deleted ? [hardware] : [];
  const mary={parent:f.net,actor:{type:"blackIce",name:"Wisp"},flags:{"pneuma-nettools":{typhoidMary:true}}};
  await as(f.gm,()=>maryDetonation(mary,f.actor,sword));
  assert.equal(sword.deleted,true);
  assert.equal(hardware.deleted,undefined);
  await as(f.gm,()=>maryDetonation(mary,f.actor,undefined,true));
  assert.equal(hardware.deleted,true);
});

test("Shadow clears active Boosters or applies both next-turn restrictions when none are active",async t=>{
  const f=await fixture(t);
  const {netRestricted}=await import("../dist/scripts/net-effects.js");
  const scope="flags.pneuma-nettools.";
  write(f.net,scope+"runMap",{entryId:"entry",rooms:[{id:"entry",parentId:null,x:100,y:100,bounds:[0,0,500,500]}]});
  const shadow={id:"shadow",name:"Shadow",system:{class:"antipersonnelattacker",atk:0,isRezzed:false}};
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=type=>type==="program" ? [shadow] : [];
  deck.createRoll=()=>({resultTotal:16,async roll(){}});
  const booster={id:"booster",name:"Worm",system:{class:"booster",isRezzed:true},update:documentUpdate};
  const otherDeck={id:"other-deck",type:"cyberdeck",system:{equipped:"equipped"},getInstalledItems:()=>[booster]};
  const role={id:"other-role",type:"role",system:{rank:4}};
  const opponent={id:"opponent",uuid:"Actor.opponent",name:"Opponent",type:"mook",items:new Collection([role,otherDeck]),
    system:{roleInfo:{activeNetRole:role.id}},effects:[],getEquippedCyberdeck:()=>otherDeck,testUserPermission:user=>user.isGM || user===f.solo,
    async createEmbeddedDocuments(_type,documents){const created=documents.map(data=>({...data,id:"effect"}));this.effects.push(...created);return created;}};
  const opponentToken={id:"opponent",name:"Opponent",actor:opponent,parent:f.net,x:200,y:100,hidden:false,getCenterPoint:tokenCenter};
  Object.defineProperty(opponentToken,"_source",{get(){return this;}});
  f.net.tokens.set(opponentToken.id,opponentToken);
  game.settings={get:()=>undefined};
  game.messages=new Collection();
  globalThis.Roll=class {async evaluate(){return {total:4};}};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"shadow-"+game.messages.size,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  await f.command(f.runner,"join",f.body,f.ap);
  f.combat.turns=[...f.combat.combatants];
  f.combat.turns[1].actor=opponent;
  const hit=async()=>{
    await f.call(f.runner,"runActivity",f.net,{id:"activate-program",program:shadow.id,target:opponentToken.id});
    const messageId=f.run.session.exchange.messageId;
    await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,messageId,false);
    await f.call(f.gm,"netDamageAction",f.net,f.run.id,messageId,false);
  };
  await hit();
  assert.equal(booster.system.isRezzed,false);
  assert.equal(opponent.effects.length,0);
  f.combat.nextTurn();f.combat.nextTurn();
  await hit();
  assert.equal(opponent.effects.length,1);
  assert.equal(netRestricted(opponent,"restrictExit"),false);
  f.combat.nextTurn();
  assert.equal(netRestricted(opponent,"restrictExit"),true);
  assert.equal(netRestricted(opponent,"restrictIcePrograms"),true);
  f.combat.nextTurn();
  assert.equal(netRestricted(opponent,"restrictExit"),false);
});

test("a live Watcher detects stealth Jack In and its Slide restriction waits until the victim's next turn",async t=>{
  const f=await fixture(t);
  const {netWatchers}=await import("../dist/scripts/net-stealth.js");
  const {netRestricted,planNetEffects}=await import("../dist/scripts/net-effects.js");
  const watcher={id:"watcher",actor:{type:"blackIce",name:"Watcher",system:{stats:{rez:{value:15}}}},parent:f.net};
  f.net.tokens.set(watcher.id,watcher);
  assert.deepEqual(netWatchers(f.net,f.body).map(({rank})=>rank),[5]);
  watcher.actor.system.stats.rez.value=0;
  assert.deepEqual(netWatchers(f.net,f.body),[]);

  f.row.actor=f.actor;
  f.combat.turns=[...f.combat.combatants];
  f.actor.effects=planNetEffects(f.actor,"Watcher",[{
    outcome:{operation:"restrictSlide",target:"netrunner",duration:"nextTurn"},value:0,time:0,
  }],f.combat).data;
  assert.equal(netRestricted(f.actor,"restrictSlide"),false);
  f.combat.nextTurn();
  assert.equal(netRestricted(f.actor,"restrictSlide"),false);
  f.combat.nextTurn();
  assert.equal(netRestricted(f.actor,"restrictSlide"),true);
  f.combat.nextTurn();
  assert.equal(netRestricted(f.actor,"restrictSlide"),false);
});

test("Stealth Jack In costs two NET Actions and successful evasion leaves ICE out of initiative",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  delete f.net.flags["pneuma-nettools"].obstacle;
  f.net.tiles.clear();
  write(f.net,ns+"runMap",{entryId:"entry",rooms:[
    {id:"entry",parentId:null,x:100,y:100,bounds:[100,100,300,400]},
    {id:"guarded",parentId:"entry",x:300,y:100,bounds:[300,100,500,400]},
  ]});
  const watcher={id:"watcher",name:"Hidden Demon",actor:{type:"demon",uuid:"Actor.demon",system:{stats:{interface:3}}}};
  f.net.tokens.set(watcher.id,watcher);
  const ice={id:"ice",x:400,y:100,name:"Wisp",actorId:"wisp",hidden:false,update:documentUpdate,getCenterPoint:tokenCenter,
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"guarded"}}},
    actor:{type:"blackIce",name:"Wisp",system:{stats:{per:4,rez:{value:15}}}},
    toObject(){return {id:this.id,x:this.x,y:this.y,flags:structuredClone(this.flags)};}};
  Object.defineProperty(ice,"_source",{get(){return this;}});
  watcher.x=800;watcher.y=100;watcher.getCenterPoint=tokenCenter;
  Object.defineProperty(watcher,"_source",{get(){return this;}});
  f.net.tokens.set(ice.id,ice);
  const rolls=[8,4,7,9];
  globalThis.Roll=class {async evaluate(){return {total:rolls.shift()};}};
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  const cards=[];
  game.messages=new Collection();
  globalThis.ChatMessage={create:async data=>{
    const card={...data,author:f.gm,id:"stealth-"+cards.length,update:documentUpdate};
    cards.push(card);game.messages.set(card.id,card);return card;
  }};
  write(f.row,ns+"actions",{round:1,spent:2});
  await assert.rejects(f.command(f.runner,"joinStealth",f.body,f.ap),/No NET Actions/);
  assert.equal(cards.length,0);
  write(f.row,ns+"actions",{round:1,spent:0});
  await f.command(f.runner,"joinStealth",f.body,f.ap);
  const avatar=f.net.tokens.get(f.run.avatarId);
  assert.equal(f.remaining,1);
  assert.equal(flag(avatar,ns+"stealthUserId"),f.runner.id);
  assert.match(cards[0].content,/Undetected/);
  assert.deepEqual(cards[0].whisper,[f.gm.id,f.runner.id]);
  await f.call(f.runner,"runActivity",f.net,{id:"move",target:"guarded"});
  assert.match(cards[1].content,/Evade Detection/);
  assert.equal(f.combat.combatants.size,2);
  await assert.rejects(f.call(f.runner,"runActivity",f.net,{id:"move",target:"entry"}),/pending Black ICE check/);
  await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[1].id,false);
  assert.match(cards[1].content,/Undetected/);
  assert.equal(flag(avatar,ns+"stealthUserId"),f.runner.id);
  assert.equal(flag(ice,ns+"iceEngagement"),undefined);
  assert.equal(flag(ice,ns+"iceSeen"),undefined);
  await f.call(f.runner,"runActivity",f.net,{id:"move",target:"entry"});
  assert.equal(avatar.x,100);
});

for (const [mode,title] of [
  ["regular","regular Jack In starts initiative before Speed and hands round one to the runner"],
  ["stealth","detected stealth Jack In resolves the ambush before initiative and starts on the runner"],
  ["cancel","cancelling the opening Speed check stops pursuit and hands round one to the runner"],
  ["empty","regular Jack In starts initiative even without ICE on the floor"],
  ["defenders","regular Jack In rolls a resident and starts round one on the Demon"],
  ["reuse","regular Jack In reuses the existing unlinked Meatspace encounter before it starts"],
]) test(title,async t=>{
  const f=await fixture(t,false);
  const ns="flags.pneuma-nettools.";
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"entry",rooms:[
    {id:"entry",parentId:null,x:100,y:100,bounds:[100,100,300,400]},
    {id:"next",parentId:"entry",x:300,y:100,bounds:[300,100,500,400]},
  ]});
  const ice={id:"ice",x:200,y:100,name:"Wisp",actorId:"wisp",hidden:false,update:documentUpdate,getCenterPoint:tokenCenter,
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"entry"}}},
    actor:{type:"blackIce",name:"Wisp",system:{stats:{spd:4,atk:4,rez:{value:15}}}},
    toObject(){return {id:this.id,flags:this.flags};}};
  Object.defineProperty(ice,"_source",{get(){return this;}});
  if (!["empty","defenders"].includes(mode)) f.net.tokens.set(ice.id,ice);
  if (mode==="defenders") {
    const guard={...f.body,id:"guard",uuid:f.net.uuid+".Token.guard",parent:f.net,x:305,y:100,actorId:"guard",flags:{},
      get _source(){return this;}};
    const demon={...ice,id:"demon",parent:f.net,actorId:"imp",actor:{type:"demon",system:{stats:{rez:{value:15}}}},
      flags:{"pneuma-nettools":{generatedDemon:{floorId:"next"}}}};
    write(f.net,ns+"ownerActorIds",[guard.actorId]);
    f.net.tokens.set(guard.id,guard);
    f.net.tokens.set(demon.id,demon);
  }
  const calls=[], cards=[];
  f.actor.system.derivedStats={hp:{value:20}};
  f.actor.update=documentUpdate;
  f.actor.effects=[];
  f.actor.createEmbeddedDocuments=async(_type,data)=>{f.actor.effects.push(...data);return data;};
  let fight;
  globalThis.Combat={create:async data=>{
    fight={...data,id:"new-fight",scene:f.meat,started:false,round:0,turn:null,combatants:new Collection(),
      get turns(){return this.combatants.contents.sort((a,b)=>(b.initiative??0)-(a.initiative??0));},
      async createEmbeddedDocuments(_name,rows){return rows.map(row=>{
        const doc={...row,id:row.tokenId+"-row",parent:this,initiative:row.initiative??null,
          actor:(row.sceneId===f.net.id ? f.net : f.meat).tokens.get(row.tokenId)?.actor,
          token:(row.sceneId===f.net.id ? f.net : f.meat).tokens.get(row.tokenId),
          get isOwner(){return game.user.id===f.runner.id || game.user.isGM;}};
        this.combatants.set(doc.id,doc);return doc;
      });},
      async updateEmbeddedDocuments(_name,rows){for (const row of rows) this.combatants.get(row._id).initiative=row.initiative;},
      async deleteEmbeddedDocuments(_name,ids){
        for (const id of ids) this.combatants.delete(id);
        if (this.started) this.combatant=this.turns[this.turn];
      },
      async delete(){game.combats.delete(this.id);},
      async rollInitiative(ids){
        calls.push(["initiative",game.user.id,ids]);
        for (const id of ids) this.combatants.get(id).initiative=13;
      },
      async startCombat(){
        const update={round:1,turn:0};
        f.emitLocal(f.gm,"combatStart",this,update);
        Object.assign(this,update,{started:true,combatant:this.turns[update.turn]});
      },
      async nextTurn(){
        this.turn++;
        if (this.turn>=this.turns.length) {this.round++;this.turn=0;}
        this.combatant=this.turns[this.turn];
      },
      update:documentUpdate,
    };
    game.combats.set(fight.id,fight);return fight;
  }};
  const rolls=mode==="stealth" ? [7,9,2,3] : [];
  globalThis.Roll=class {async evaluate(){return {total:rolls.shift() ?? 7};}};
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  game.messages=new Collection();
  globalThis.ChatMessage={create:async data=>{
    const card={...data,author:game.user,id:"new-ice-card-"+game.messages.size,update:documentUpdate};
    if (!flag(card,ns+"initiativeRequest")) cards.push(card);
    game.messages.set(card.id,card);return card;
  }};
  foundry.applications.api.DialogV2.wait=async config=>{
    assert.notEqual(config.window.title,"Roll Initiative");
    return {modifier:0,luck:0};
  };
  await f.call(f.gm,"registerBlackICE");
  if (mode==="reuse") {
    const existing=await as(f.gm,()=>Combat.create({flags:{},active:true}));
    existing.scene=null;
    await existing.createEmbeddedDocuments("Combatant",[{tokenId:f.body.id,sceneId:f.meat.id}]);
    Combat.create=async()=>assert.fail("The existing encounter should be reused");
  }
  await f.command(f.runner,mode==="stealth" ? "joinStealth" : "join",f.body,f.ap);
  if (mode==="stealth") {
    assert.equal(fight,undefined,"Stealth reaches the ICE without starting initiative");
    assert.match(cards[1].content,/Evade Detection/);
    await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[1].id,false);
    assert.equal(f.actor.system.derivedStats.hp.value,20);
    assert.equal(fight,undefined);
    const audience=[];
    game.dice3d={async showForRoll(_roll,_user,sync,whisper){assert.equal(sync,true);audience.push(whisper);}};
    await f.call(f.gm,"netDamageAction",f.net,f.run.id,cards[1].id,true);
    await f.call(f.runner,"netDamageAction",f.net,f.run.id,cards[1].id,false);
    assert.deepEqual(audience,[[f.gm.id,f.runner.id]]);
    assert.match(cards[1].content,/Detected.*Brain Damage/);
    assert.match(cards[1].content,/-1 NET Actions next turn/);
    assert.doesNotMatch(cards[1].content,/3 brain damage|HP 20/);
    assert.equal(f.actor.system.derivedStats.hp.value,17);
  }
  assert.deepEqual(calls,[["initiative",f.gm.id,mode==="defenders" ? ["body-row","guard-row"] : ["body-row"]]]);
  assert.equal(fight.combatants.get("body-row").initiative,13);
  assert.equal(game.messages.some(card=>flag(card,ns+"initiativeRequest")),false);
  f.emitLocal(f.runner,"updateCombat",fight,{});
  await f.emitNetHook("updateCombatant",fight.combatants.get("body-row"),{initiative:13});
  assert.equal(calls.length,1);
  assert.equal(fight.started,true);
  assert.equal(fight.round,1);
  if (mode==="defenders") {
    assert.equal(fight.combatant.id,"demon-row");
    assert.equal(fight.combatant.initiative,20);
    assert.equal(fight.combatants.get("guard-row").initiative,13);
    assert.equal(f.call(f.gm,"runnersFor",f.net).find(member=>member.resident).combatantId,"guard-row");
    f.net.tokens.set(ice.id,ice);
    await f.call(f.gm,"enterIceFloor",f.net.tokens.get(f.run.avatarId),true);
    assert.equal(fight.combatants.get("ice-row").initiative,21);
    assert.equal(fight.combatants.get("demon-row").initiative,20);
    return;
  }
  if (mode==="empty") {
    assert.equal(fight.combatant.id,"body-row");
    assert.equal(cards.length,0);
    return;
  }
  assert.equal(fight.combatants.get("ice-row").initiative,14);
  if (mode==="cancel") {
    await assert.rejects(f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[0].id,true),/Only a GM/);
    await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,cards[0].id,true);
    assert.match(cards[0].content,/cancelled/);
    assert.equal(flag(ice,ns+"iceEngagement"),undefined);
    assert.deepEqual(flag(ice,ns+"iceSeen"),[]);
    assert.equal(fight.combatants.has("ice-row"),false);
    assert.equal(fight.combatant.id,"body-row");
    assert.equal(f.run.combatantId,"body-row");
    await f.call(f.runner,"runActivity",f.net,{id:"move",target:"next"});
    assert.equal(f.net.tokens.get(f.run.avatarId).x,300);
    assert.equal(ice.x,200);
    assert.equal(cards.length,1);
    return;
  }
  if (mode!=="stealth") {
    assert.equal(fight.combatant.id,"ice-row");
    assert.match(cards[0].content,/Waiting for.*Speed/);
    await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards[0].id,false);
  }
  assert.equal(fight.combatant.id,"body-row");
  assert.equal(fight.round,1,"the runner gets a turn in the same round as the ambush");
  assert.equal(f.remaining,mode==="stealth" ? 2 : 3);
  const count=cards.length;
  await f.emitNetHook("updateCombat",fight,{round:1,turn:fight.turn});
  assert.equal(cards.length,count,"ICE does not get another attack during round one");
  await fight.nextTurn();
  await f.emitNetHook("updateCombat",fight,{round:2,turn:fight.turn});
  assert.equal(fight.round,2);
  assert.equal(cards.length,count+1);
  assert.match(cards.at(-1).content,/Wisp Attack/);
  if (mode==="reuse") {
    await fight.nextTurn();
    await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards.at(-1).id,false);
    assert.equal(fight.round,2,"late defense cannot advance another combatant");
    assert.equal(fight.combatant.id,"body-row");
    return;
  }
  await f.call(f.runner,"respondToNetAttack",f.net,f.run.id,cards.at(-1).id,false);
  assert.match(cards.at(-1).content,/Misses/);
  assert.equal(fight.combatant.id,"body-row","a miss ends the turn immediately");
  await fight.nextTurn();
  write(ice,ns+"generatedIce.kind","ice-killer");
  await f.emitNetHook("updateCombat",fight,{round:3,turn:0});
  assert.equal(fight.combatant.id,"body-row","anti-program ICE skips when no programs are active");
  assert.equal(cards.length,count+1);
  await fight.nextTurn();
  delete ice.flags["pneuma-nettools"].iceEngagement;
  await f.emitNetHook("updateCombat",fight,{round:4,turn:0});
  assert.equal(fight.combatant.id,"body-row","waiting ICE skips without leaving initiative");
  assert.equal(fight.combatants.has("ice-row"),true);
  assert.equal(cards.length,count+1);
});

for (const mode of ["turns","checks"]) test("GM sets Virus "+mode+" at Root and progress persists until completion",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"floor",rootFloorId:"floor",rooms:[
    {id:"floor",parentId:null,x:100,y:100,bounds:[100,100,400,400]}
  ]});
  const root={id:"root",name:"Root",x:200,y:100,width:1,height:1,getCenterPoint:tokenCenter,get _source(){return this;},
    flags:{"pneuma-nettools":{generatedRoot:{kind:"root",floorId:"floor"}}}};
  f.net.tokens.set(root.id,root);
  const cards=[],prompts=[],errors=[];
  ui.notifications.error=message=>errors.push(message);
  globalThis.document={createElement(){return {textContent:"",children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML).join("")+"</p>";}};}};
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>cards.push(data)};
  foundry.applications.api.DialogV2.wait=async config=>{
    if (game.user.isGM) {
      prompts.push(config.window.title);
      return {mode,name:"Access logs",required:"2",dv:"8"};
    }
    return {modifier:0,luck:0};
  };
  const dice=[4,7,8];
  globalThis.Roll=class {async evaluate(){return {total:dice.shift()};}};
  await f.command(f.runner,"join",f.body,f.ap);
  const act=()=>f.call(f.runner,"runActivity",f.net,{id:"virus",target:"root"});
  const next=async()=>{f.combat.nextTurn();f.combat.nextTurn();await f.emitNetHook("updateCombat",f.combat,{round:f.combat.round,turn:0});};
  root.hidden=true;
  await assert.rejects(act(),/Root/);
  root.hidden=false;
  await act();
  await f.call(f.gm,"onGMQueue",async()=>{});
  assert.deepEqual(errors,[]);
  assert.equal(prompts.length,1);
  if(mode==="checks"){
    assert.equal(f.remaining,2);
    await act();
    assert.equal(f.run.virus.completed,0,"tying DV fails");
    await assert.rejects(act(),/already attempted/);
    assert.equal(f.remaining,1);
    await next();
    await act();
    assert.equal(f.run.virus.completed,1);
    await next();
    await act();
  } else {
    assert.equal(f.remaining,1);
    assert.equal(f.run.virus.completed,1);
    await f.emitNetHook("updateCombat",f.combat,{turn:0});
    assert.equal(f.run.virus.completed,1);
    await next();
  }
  assert.equal(f.run.virus,undefined);
  assert.match(cards.at(-1).content,/Virus installed/);
  assert.equal(cards.at(-1).flags["pneuma-nettools"].header.action,"Virus");
  assert.doesNotMatch(cards.at(-1).content,/Interface \d+ vs/);
  await f.command(f.runner,"out");
  assert.equal(flag(f.net,ns+"viruses")[0].name,"Access logs");
});

test("Virus targets the generated Root actor only from its own floor",async t=>{
  const {planActivity}=await import("../dist/scripts/net-session.js");
  const f=await fixture(t);
  game.settings={get:(_module,key)=>key==="netActions" ? [{name:"Virus",description:"Install a virus",mechanics:{check:"gm",targets:["architecture"],outcomes:[],actionCost:1}}] : undefined};
  f.net.regions=new Collection([floorRegion("entry-region",100,300),floorRegion("terminal-region",400,600)]);
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"entry",rootFloorId:"terminal",rooms:[
    {id:"entry",parentId:null,x:100,y:100,regionId:"entry-region"},
    {id:"terminal",parentId:"entry",x:400,y:100,regionId:"terminal-region"},
  ]});
  const root={id:"root",name:"Root",x:400,y:100,getCenterPoint:tokenCenter,actor:{type:"container"},hidden:false,
    flags:{"pneuma-nettools":{generatedRoot:{kind:"root",floorId:"terminal"}}}};
  Object.defineProperty(root,"_source",{get(){return this;}});
  f.net.tokens.set(root.id,root);
  await f.command(f.runner,"join",f.body,f.ap);
  assert.deepEqual(flag(f.net.tokens.get(f.run.avatarId),"flags.pneuma-nettools.visitedFloors"),["entry"]);
  const plan=()=>planActivity(f.net,f.run,f.actor,{id:"virus",target:root.id},"",()=>{});
  await assert.rejects(plan(),/Root on the runner's floor/);
  await f.call(f.runner,"runActivity",f.net,{id:"move",target:"terminal"});
  assert.equal(f.net.tokens.get(f.run.avatarId).x,400);
  root.hidden=true;
  await assert.rejects(plan(),/Root on the runner's floor/);
  root.hidden=false;
  assert.equal((await plan()).cost,1);
});

test("the budget distinguishes waiting and spending, and a GM grant expires on the next turn",async t=>{
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const label=()=>f.call(f.runner,"netActionLabel",f.net);
  const avatar=f.net.tokens.get(f.run.avatarId);
  const readout=()=>f.call(f.runner,"getNetActionReadout",avatar);
  assert.match(await label(),/2\/3 remaining/);
  assert.equal(readout().text,"NET Actions 2 / 3");
  assert.equal(f.call(f.solo,"getNetActionReadout",avatar),undefined);
  const current=f.run;
  f.net.tokens.delete(current.avatarId);
  assert.equal(f.call(f.runner,"getRunActionReadout",f.net,current).text,"NET Actions 2 / 3");
  assert.equal(f.call(f.solo,"getRunActionReadout",f.net,current),undefined);
  f.net.tokens.set(current.avatarId,avatar);
  foundry.applications={api:{DialogV2:{wait:async()=>"2"}}};
  await assert.rejects(f.call(f.runner,"grantNetActions",f.net),/Only a GM/);
  await f.call(f.gm,"grantNetActions",f.net);
  assert.match(await label(),/4\/5 remaining.*\+2 bonus/);
  assert.equal(readout().text,"NET Actions 4 / 5");
  f.roll=1;
  for(let i=0;i<4;i++)await f.command(f.runner,"backdoor");
  assert.match(await label(),/0\/5 remaining/);
  assert.equal(readout().empty,true);
  f.combat.nextTurn();
  assert.match(await label(),/waiting for runner.s turn/);
  assert.equal(readout().text,"NET Actions Waiting");
  f.combat.nextTurn();
  assert.match(await label(),/3\/3 remaining/);
});


test("NET Active Effects describe and enforce timed penalties", async () => {
  const {planNetEffects, adjustedActions, netRestricted} = await import("../dist/scripts/net-effects.js");
  globalThis.foundry={utils:{getProperty:(obj,path)=>path.split(".").reduce((o,k)=>o?.[k],obj)}};
  globalThis.CONST={ACTIVE_EFFECT_MODES:{ADD:2}};
  const actor={uuid:"Actor.target",effects:[],system:{stats:{int:{value:7},ref:{value:3},dex:{value:5}}}};
  const row={id:"target",actor}, other={id:"other"};
  const combat={id:"fight",round:1,turn:0,started:true,turns:[other,row],combatants:[other,row]};
  globalThis.game={time:{worldTime:100},combats:new Map([[combat.id,combat]])};
  const stat=subject=>({outcome:{operation:"statModifier",subject,minimum:1,duration:"hours"},value:-4,time:1});
  const nervescrub=planNetEffects(actor,"Nervescrub",["int","ref","dex"].map(stat),combat);
  assert.equal(nervescrub.data.length,1);
  assert.deepEqual(nervescrub.data[0].changes.map(c=>c.value),["-4","-2","-4"]);
  assert.deepEqual(nervescrub.data[0].duration,{startTime:100,seconds:3600});

  const glue=planNetEffects(actor,"Superglue",["restrictMovement","restrictExit"].map(operation=>({
    outcome:{operation,duration:"rounds"},value:0,time:2,
  })),combat);
  const vrizz=planNetEffects(actor,"Vrizzbolt",[{outcome:{operation:"actionModifier",duration:"nextTurn",minimum:2},value:-1,time:0}],combat);
  actor.effects.push(...glue.data,...vrizz.data);
  assert.equal(glue.data.length,1);
  assert.equal(netRestricted(actor,"restrictMovement"),true);
  assert.equal(netRestricted(actor,"restrictExit"),true);
  combat.turn=1;
  assert.equal(adjustedActions(actor,combat,row,3),2);
  assert.equal(adjustedActions(actor,combat,row,2),2);
  combat.round=2;combat.turn=0;
  assert.equal(adjustedActions(actor,combat,row,3),3);
  assert.equal(netRestricted(actor,"restrictExit"),true);
  combat.round=3;
  assert.equal(netRestricted(actor,"restrictExit"),false);
});

test("two runners keep independent turns and a shared architecture until the last visitor leaves",async t=>{
  const f=await fixture(t);
  const guardData={_id:"guard",x:200,y:300,flags:{"pneuma-nettools":{generatedIce:{kind:"ice-asp"}}},delta:{system:{stats:{rez:{value:12}}}}};
  const guard={...structuredClone(guardData),id:"guard",toObject:()=>structuredClone(guardData)};
  f.net.tokens.set(guard.id,guard);
  const actor={items:f.actor.items,system:f.actor.system,getEquippedCyberdeck:f.actor.getEquippedCyberdeck,id:"solo",uuid:"Actor.solo",testUserPermission:user=>user.isGM || user.id==="solo"};
  game.actors.set(actor.id,actor);
  const body={...f.body,id:"solo",uuid:"Scene.meat.Token.solo",name:"Second runner",actorId:actor.id,actor};
  f.meat.tokens.set(body.id,body);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.call(f.gm,"setJackInAllowed",f.net,false);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/closed/);
  await f.call(f.gm,"setJackInAllowed",f.net,true);
  await f.command(f.runner,"join",f.body,f.ap);
  await assert.rejects(f.command(f.solo,"watch"),/visible/);
  await f.call(f.gm,"setPlayerVisibility",f.net,true);
  await f.command(f.solo,"watch");
  await assert.rejects(f.command(f.solo,"join",body,f.ap),/turn/);
  f.roll=12;
  await f.command(f.runner,"backdoor");
  const first=f.call(f.runner,"runFor",f.net);
  f.combat.nextTurn();
  await f.command(f.solo,"join",body,f.ap);
  const second=f.call(f.solo,"runFor",f.net);
  guard.x=600;
  guard.delta.system.stats.rez.value=2;
  assert.notEqual(first.avatarId,second.avatarId);
  assert.equal(second.userId,"solo");
  assert.equal(second.opened,true);
  assert.equal(second.watchers.length,0);
  assert.equal(f.call(f.solo,"getAvatarCombatant",f.net.tokens.get(first.avatarId)).id,"runnerRow");
  assert.equal(f.call(f.gm,"getAvatarCombatant",f.net.tokens.get(second.avatarId)).id,"soloRow");
  assert.equal(f.call(f.solo,"remainingActions",f.net),2);
  assert.equal(f.call(f.runner,"remainingActions",f.net),0);
  await assert.rejects(f.call(f.gm,"grantNetActions",f.net,first.avatarId),/runner.s turn/);
  assert.equal(f.call(f.solo,"remainingActions",f.net),2,"clicking the wrong avatar never grants to the active runner");
  await f.call(f.gm,"setPlayerVisibility",f.net,false);
  await f.call(f.gm,"setJackInAllowed",f.net,false);
  assert.equal(f.net.ownership.solo,2);
  await assert.rejects(f.call(f.solo,"endRunnerConnection",f.net,first.id),/Only a GM/);
  await f.call(f.gm,"endRunnerConnection",f.net,first.id);
  assert.equal(f.net.tokens.has(first.avatarId),false);
  assert.equal(f.net.tokens.has(second.avatarId),true);
  assert.equal(f.net.tokens.get("guard").delta.system.stats.rez.value,2);
  assert.equal(f.net.tiles.get("f").hidden,false);
  assert.equal(f.call(f.solo,"runFor",f.net).opened,true);
  await f.command(f.solo,"out");
  assert.equal(f.run,null);
  assert.equal(f.net.tiles.get("f").hidden,true);
  assert.equal(f.net.tokens.get("guard").delta.system.stats.rez.value,12);
  assert.equal(f.net.tokens.get("guard").x,200);
  assert.equal(f.net.ownership.solo,1);
});

test("confirmed unlink jacks out every runner even when the architecture was deleted",async t=>{
  const f=await fixture(t,false);
  const secondBody={...f.body,id:"solo",uuid:"Scene.meat.Token.solo",actorId:"solo",actor:{
    id:"solo",uuid:"Actor.solo",items:f.actor.items,system:f.actor.system,getEquippedCyberdeck:f.actor.getEquippedCyberdeck,
    testUserPermission:user=>user.isGM || user===f.solo,
  }};
  f.meat.tokens.set(secondBody.id,secondBody);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  await f.command(f.runner,"join",f.body,f.ap);
  await f.command(f.solo,"join",secondBody,f.ap);
  assert.equal(f.net.tokens.size,2);
  globalThis.fromUuid=async()=>null;

  await assert.rejects(f.call(f.gm,"clearLinks",f.net),/Click Unlink again/);
  assert.equal(f.net.tokens.size,2);
  assert.ok(f.call(f.gm,"linksFor",f.net));
  await assert.rejects(f.call(f.runner,"clearLinks",f.net,true),/Only a GM/);

  f.solo.isGM=true;
  await f.call(f.solo,"clearLinks",f.net,true);
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.size,0);
  assert.equal(f.call(f.gm,"linksFor",f.net),null);
  assert.equal(f.net.ownership.runner,undefined);
  assert.equal(f.net.ownership.solo,1);
  assert.equal(f.net.tiles.get("f").hidden,false);
  assert.equal(f.meat.tokens.get(secondBody.id),secondBody);
});

test("Delete ends the selected run and deletes only its linked item and scene", async t=>{
  const f=await fixture(t,false);
  const sibling=scene("sibling");
  game.scenes.set(sibling.id,sibling);
  sibling.flags["pneuma-nettools"]={sourceArchitecture:"Item.sibling"};
  await f.call(f.gm,"linkArchitectureHere",f.meat,{...f.arch,uuid:"Item.sibling"});
  await f.command(f.runner,"join",f.body,f.ap);

  globalThis.Item=class {};
  Object.setPrototypeOf(f.arch,Item.prototype);
  let itemDeleted=false;
  f.arch.delete=async()=>{itemDeleted=true;};
  globalThis.fromUuid=async uuid=>uuid===f.arch.uuid && !itemDeleted ? f.arch : null;
  f.net.delete=async()=>{game.scenes.delete(f.net.id);};

  await assert.rejects(f.call(f.runner,"deleteNetArch",f.net,f.arch.uuid),/Only a GM/);
  await assert.rejects(f.call(f.gm,"deleteNetArch",f.net,"Item.wrong"),/link changed/);
  assert.equal(f.net.tokens.size,1);
  f.solo.isGM=true;
  await f.call(f.solo,"deleteNetArch",f.net,f.arch.uuid);
  assert.equal(itemDeleted,true);
  assert.equal(game.scenes.has(f.net.id),false);
  assert.equal(f.net.tokens.size,0);
  assert.equal(flag(f.body,"flags.pneuma-nettools.meatspaceBlind"),undefined);
  assert.equal(f.call(f.gm,"linksFor",sibling).architectureUuid,"Item.sibling");
  assert.equal(game.scenes.has(f.meat.id),true);
});

test("Jack In blinds only the meatspace body unless the runner has virtuality gear",async t=>{
  const f=await fixture(t,false);
  const flagPath="flags.pneuma-nettools.meatspaceBlind";
  f.body.flags={pneumaUnrelated:{blind:true}};
  await f.command(f.runner,"join",f.body,f.ap);
  assert.deepEqual(flag(f.body,flagPath),{runId:f.run.id,bodyUuid:f.body.uuid});
  assert.equal(flag(f.net.tokens.get(f.run.avatarId),flagPath),undefined);
  assert.equal(flag(f.actor,flagPath),undefined);
  await f.command(f.runner,"out");
  assert.equal(flag(f.body,flagPath),undefined);
  assert.equal(f.body.flags.pneumaUnrelated.blind,true);

  f.actor.items.set("goggles",{id:"goggles",type:"gear",name:"Virtuality Goggles",system:{amount:1,equipped:"owned"}});
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(flag(f.body,flagPath),undefined);
  await f.command(f.runner,"out");
  f.actor.items.delete("goggles");

  const install=id=>{
    f.actor.items.set("eye"+id,{id:"eye"+id,type:"cyberware",system:{type:"cyberEye",isFoundational:true}});
    f.actor.items.set("option"+id,{id:"option"+id,type:"cyberware",name:"Virtuality",system:{isInstalledInActor:true,installedIn:["eye"+id]}});
  };
  install("left");
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(flag(f.body,flagPath)?.runId,f.run.id);
  await f.command(f.gm,"out");
  assert.equal(flag(f.body,flagPath),undefined);
  install("right");
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(flag(f.body,flagPath),undefined);
  await f.command(f.runner,"out");

  f.actor.items.delete("optionright");
  const updateScene=f.net.update;
  f.net.update=async()=>{throw Error("Run write rejected");};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/Run write rejected/);
  assert.equal(flag(f.body,flagPath),undefined);
  assert.equal(f.net.tokens.size,0);
  f.net.update=updateScene;
});

test("token blindness updates vision, effects, and visible artwork without changing other linked tokens",async()=>{
  const {registerMeatspaceBlindness}=await import("../dist/scripts/meatspace-blindness.js");
  const hooks=new Map();
  let visionUpdates=0;
  class TokenDocument {
    hasStatusEffect(id){return id==="blind" && !!this.nativeBlind;}
  }
  class Token {
    constructor(document){
      this.document=document;
      this.mesh={filters:null};
      this.effects={icons:[],addChild(icon){this.icons.push(icon);}};
      this.renderFlags={set:changes=>{this.redraw=changes;}};
    }
    _getVisionBlindedStates(){return {blind:!!this.document.nativeBlind,burrow:false};}
    async _drawEffects(){this.effects.icons=[];}
    async _drawEffect(src){return {src};}
  }
  globalThis.CONFIG={Token:{documentClass:TokenDocument,objectClass:Token},specialStatusEffects:{BLIND:"blind"},
    statusEffects:[{id:"blind",img:"blind.svg"}]};
  globalThis.Hooks={on:(name,callback)=>hooks.set(name,callback),once:()=>{}};
  globalThis.foundry={utils:{getProperty:flag}};
  globalThis.PIXI={filters:{ColorMatrixFilter:class {
    desaturate(){this.desaturated=true;}
  }}};
  registerMeatspaceBlindness();
  globalThis.canvas={ready:true,scene:{},perception:{update:()=>visionUpdates++}};
  const body=Object.assign(new TokenDocument(),{uuid:"body",parent:canvas.scene});
  const linked=Object.assign(new TokenDocument(),{uuid:"linked",parent:canvas.scene});
  body.object=new Token(body);
  linked.object=new Token(linked);
  const tokenFlags={meatspaceBlind:{runId:"run",bodyUuid:"body"}};
  body.flags={"pneuma-nettools":tokenFlags};
  linked.flags=body.flags;
  const existingFilter={};
  body.object.mesh.filters=[existingFilter];
  hooks.get("updateToken")(body,{"flags.pneuma-nettools.meatspaceBlind":tokenFlags.meatspaceBlind});
  const grayscale=body.object.mesh.filters[1];
  assert.equal(grayscale.desaturated,true);
  hooks.get("refreshToken")(body.object);
  assert.deepEqual(body.object.mesh.filters,[existingFilter,grayscale]);
  hooks.get("drawToken")(linked.object);
  assert.equal(linked.object.mesh.filters,null);
  body.object.mesh={filters:[existingFilter]};
  hooks.get("drawToken")(body.object);
  assert.deepEqual(body.object.mesh.filters,[existingFilter,grayscale]);
  assert.equal(body.hasStatusEffect("blind"),true);
  assert.equal(linked.hasStatusEffect("blind"),false);
  assert.equal(body.object._getVisionBlindedStates().blind,true);
  assert.equal(linked.object._getVisionBlindedStates().blind,false);
  await body.object._drawEffects();
  assert.deepEqual(body.object.effects.icons.map(icon=>icon.src),["blind.svg"]);

  delete tokenFlags.meatspaceBlind;
  hooks.get("updateToken")(body,{flags:{"pneuma-nettools":{"-=meatspaceBlind":null}}});
  assert.deepEqual(body.object.redraw,{redrawEffects:true});
  assert.equal(visionUpdates,2);
  assert.deepEqual(body.object.mesh.filters,[existingFilter]);
  await body.object._drawEffects();
  assert.equal(body.object.effects.icons.length,0);
  assert.equal(body.hasStatusEffect("blind"),false);
  body.nativeBlind=true;
  assert.equal(body.hasStatusEffect("blind"),true);
  assert.equal(body.object._getVisionBlindedStates().blind,true);
});

async function controlFixture(t){
  const f=await fixture(t);
  f.device={...f.ap,id:"device",uuid:f.meat.uuid+".Token.device",name:"Camera",flags:{}};
  f.meat.tokens.set(f.device.id,f.device);
  f.combat.createEmbeddedDocuments=async(type,[data])=>{
    assert.equal(type,"Combatant");
    assert.deepEqual([data.sceneId,data.tokenId,data.initiative],[f.meat.id,f.device.id,-10]);
    const entry={...data,id:"deviceRow",token:f.device};
    f.combat.combatants.set(entry.id,entry);
    return [entry];
  };
  f.combat.deleteEmbeddedDocuments=async(type,ids)=>{
    assert.equal(type,"Combatant");
    for (const id of ids) f.combat.combatants.delete(id);
  };
  const ns="flags.pneuma-nettools.";
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"a",rooms:[{id:"a",depth:1,branch:"a",x:100,y:100,bounds:[0,0,500,500]}]});
  globalThis.Item=class {};
  Object.setPrototypeOf(f.arch,Item.prototype);
  globalThis.fromUuid=async uuid=>uuid===f.arch.uuid ? f.arch : null;
  f.arch.system.floors[0].content="CPR.netArchitecture.floor.options.controlnode";
  f.arch.system.floors[0].index=0;
  write(f.arch,ns+"architecture",{version:2,floors:[{id:"a",depth:1,branch:"a",slots:[
    {index:0,id:"slot",properties:{tokenUuid:f.device.uuid}}]}]});
  for(const id of ["node","second"]) f.net.tokens.set(id,{id,x:100,y:100,width:1,height:1,hidden:false,
    getCenterPoint:tokenCenter,get _source(){return this;},flags:{"pneuma-nettools":{generatedObject:{kind:"controlnode",floorId:"a",slot:0}}}});
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>{}};
  game.settings={get:(_module,key)=>key==="netActions" ? ["Control","Zap"].map(name=>({name,description:name})) : undefined};
  return f;
}

function addRunnerBody(f,id="solo",controller=f.gm) {
  const actor={id,uuid:"Actor."+id,items:f.actor.items,system:structuredClone(f.actor.system),
    getEquippedCyberdeck:f.actor.getEquippedCyberdeck,testUserPermission:user=>user.isGM || user===controller};
  const body={...f.body,id,actor,actorId:id,uuid:"Scene.meat.Token."+id,flags:{}};
  game.actors.set(id,actor);
  f.meat.tokens.set(id,body);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  if(id==="solo")f.combat.combatants.get("soloRow").token=body;
  return body;
}

async function ownerFixture(t) {
  const f=await controlFixture(t);
  const ns="flags.pneuma-nettools.";
  const deck={...f.actor.getEquippedCyberdeck(),createRoll:()=>({resultTotal:11,async roll(){}})};
  const actor={id:"guard",uuid:"Actor.guard",name:"Guard",items:new Collection([...f.actor.items]),
    system:structuredClone(f.actor.system),testUserPermission:user=>user.isGM,getEquippedCyberdeck:()=>deck};
  actor.items.set(deck.id,deck);
  game.actors.set(actor.id,actor);
  const token={id:"guard",uuid:"Scene.net.Token.guard",name:"Guard",parent:f.net,actorId:actor.id,actor,actorLink:false,
    x:250,y:100,width:1,height:1,flags:{},get _source(){return this;},getCenterPoint:tokenCenter,update:documentUpdate};
  f.net.tokens.set(token.id,token);
  f.combat.turns=[f.row,f.combat.combatants.get("soloRow")];
  f.combat.createEmbeddedDocuments=async(_,docs)=>docs.map(d=>{
    const token=f.net.tokens.get(d.tokenId);
    const row={...d,id:"row-"+token.id,token,actor:token.actor,update:documentUpdate};
    f.combat.combatants.set(row.id,row);
    f.combat.turns.push(row);
    return row;
  });
  f.combat.deleteEmbeddedDocuments=async(_,ids)=>{for(const id of ids)f.combat.combatants.delete(id);};
  f.combat.rollInitiative=async ids=>{
    for (const id of ids) f.combat.combatants.get(id).initiative=14;
  };
  write(f.net,ns+"ownerActorIds",[actor.id]);
  token.updateSource=data=>Object.assign(token,data);
  f.emitLocal(f.gm,"preCreateToken",token);
  assert.equal(token.actorLink,true);
  return {f,token,actor,ns};
}

async function midCombatFixture(t,otherInitiative=12) {
  const f=await fixture(t);
  const {combat,actor,body,runner}=f;
  combat.combatants.delete(f.row.id);
  const other=combat.combatants.get("soloRow");
  other.initiative=otherInitiative;
  Object.assign(combat,{turns:[other],combatant:other,turn:0,round:3});
  combat.createEmbeddedDocuments=async(type,[data])=>{
    assert.equal(game.user,f.gm);
    assert.equal(type,"Combatant");
    assert.equal(data.tokenId,body.id);
    assert.equal(data.sceneId,body.parent.id);
    assert.equal(combat.combatants.size,1);
    const added={...data,actor,token:body,id:"late",initiative:null,update:documentUpdate};
    combat.combatants.set(added.id,added);
    combat.turns.push(added);
    return [added];
  };
  combat.deleteEmbeddedDocuments=async(_,ids)=>{
    assert.equal(game.user,f.gm);
    for(const id of ids)combat.combatants.delete(id);
    combat.turns=combat.combatants.contents;
  };
  actor.system.stats={luck:{value:4}};
  combat.rollInitiative=async(ids,options)=>{
    assert.equal(game.user,f.gm);
    assert.deepEqual(ids,["late"]);
    assert.equal(options.updateTurn,false);
    combat.combatants.get("late").initiative=15;
    combat.turns.sort((a,b)=>b.initiative-a.initiative);
    combat.turn=combat.turns.indexOf(combat.combatant);
    globalThis.observeNETRoll({resultTotal:15});
  };
  return f;
}

for(const higher of [true,false])test("mid-combat Jack In rolls automatically without Luck and charges the "+(higher?"next":"current")+" round",async t=>{
  const f=await midCombatFixture(t,higher?12:18);
  const {combat}=f;
  await f.command(f.runner,"join",f.body,f.ap);
  const row=combat.combatants.get("late");
  assert.equal(f.run.combatantId,row.id);
  assert.equal(combat.combatant.id,"soloRow");
  assert.equal(combat.turn,higher?1:0);
  assert.equal(row.initiative,15);
  assert.deepEqual(f.rolls,[15]);
  assert.equal(f.actor.system.stats.luck.value,4);
  assert.deepEqual(flag(row,"flags.pneuma-nettools.actions"),{round:higher?4:3,spent:1});
  assert.equal(f.remaining,0);
  Object.assign(combat,{combatant:row,turn:higher?0:1,round:higher?4:3});
  assert.equal(f.remaining,2);
  await f.command(f.runner,"out");
  assert.equal(combat.combatants.get(row.id),row);
  assert.equal(f.run,null);
});

test("failed automatic initiative removes only the pending body and allows retry",async t=>{
  const f=await midCombatFixture(t);
  const roll=f.combat.rollInitiative;
  f.combat.rollInitiative=async()=>{throw Error("Roll failed")};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/Roll failed/);
  assert.deepEqual(f.combat.combatants.map(r=>r.id),["soloRow"]);
  assert.equal(f.run,null);
  f.combat.rollInitiative=roll;
  await f.command(f.runner,"join",f.body,f.ap);
  assert.ok(f.run);
});

test("mid-combat Jack In rechecks the AP after initiative and retains a rolled body",async t=>{
  const f=await midCombatFixture(t);
  f.afterRoll=()=>{f.body.x=4000;};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/connection range/);
  assert.equal(f.run,null);
  const row=f.combat.combatants.get("late");
  assert.equal(row.initiative,15);
  assert.equal(flag(row,"flags.pneuma-nettools.actions"),undefined);
});

test("mid-combat Jack In requested by the GM keeps the player as runner without a prompt",async t=>{
  const f=await midCombatFixture(t);
  await f.command(f.gm,"join",f.body,f.ap);
  assert.equal(f.run.userId,f.runner.id);
  assert.deepEqual(f.rolls,[15]);
  assert.equal(f.log.some(change=>flag(change.changes,"flags.pneuma-nettools.jackInitiative")),false);
});

test("mid-combat Jack In cannot bypass an existing turn",async t=>{
  const f=await midCombatFixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  await f.call(f.gm,"endRunnerConnection",f.net,f.run.id);
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/runner's turn/);
  assert.equal(f.run,null);
  assert.equal(f.combat.combatants.size,2);
  assert.deepEqual(f.rolls,[15]);
});

test("mid-combat Stealth Jack In charges two actions on the first turn",async t=>{
  const f=await midCombatFixture(t);
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.document={createElement:()=>({textContent:"",outerHTML:"<p></p>",append(){},setAttribute(){}})};
  globalThis.ChatMessage={create:async()=>({})};
  await f.command(f.runner,"joinStealth",f.body,f.ap);
  const row=f.combat.combatants.get("late");
  assert.deepEqual(flag(row,"flags.pneuma-nettools.actions"),{round:4,spent:2});
  assert.ok(f.run);
});

test("mid-combat initiative failure or encounter end preserves Luck and removes the unrolled row",async t=>{
  const f=await midCombatFixture(t);
  f.combat.rollInitiative=async()=>{};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/not saved/);
  assert.equal(f.actor.system.stats.luck.value,4);
  assert.equal(f.combat.combatants.size,1);
  f.combat.rollInitiative=async()=>{f.combat.started=false;};
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/encounter changed/i);
  assert.equal(f.combat.combatants.size,1);
  assert.equal(f.run,null);
});

test("mid-combat Jack In restores the action budget on a failed connection",async t=>{
  const f=await midCombatFixture(t);
  const update=f.net.update;
  f.net.update=async function(changes){
    if ("flags.pneuma-nettools.run" in changes) throw Error("Scene update blocked");
    return update.call(this,changes);
  };
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/Scene update blocked/);
  const row=f.combat.combatants.get("late");
  assert.equal(row.initiative,15);
  assert.equal(flag(row,"flags.pneuma-nettools.actions"),undefined);
  assert.equal(f.net.tokens.size,0);
  assert.equal(f.run,null);
});

for (const waiting of [true,false]) test("additional runner joins NET initiative "+(waiting?"while waiting":"after start"),async t=>{
  const f=await controlFixture(t);
  const combat=f.combat;
  const second=addRunnerBody(f);
  combat.combatants.delete("soloRow");
  await f.command(f.runner,"join",f.body,f.ap);
  combat.flags={"pneuma-nettools":{iceEncounter:f.net.id,...(waiting?{iceInitiativePending:f.net.id}:{})}};
  combat.turns=[f.row];
  f.row.initiative=11;
  combat.startCombat=async()=>Object.assign(combat,{started:true,combatant:f.row,turn:0,round:1});
  combat.update=documentUpdate;
  if (waiting) Object.assign(combat,{started:false,combatant:null,turn:null,round:0});
  combat.createEmbeddedDocuments=async(_,data)=>data.map(d=>{
    const row={...d,id:"added",token:second,actor:second.actor,initiative:null,update:documentUpdate};
    combat.combatants.set(row.id,row);
    combat.turns.push(row);
    return row;
  });
  combat.rollInitiative=async ids=>{assert.deepEqual(ids,["added"]);combat.combatants.get("added").initiative=8;};
  combat.deleteEmbeddedDocuments=async(_,ids)=>{for(const id of ids)combat.combatants.delete(id);};
  await f.command(f.gm,"join",second,f.ap);
  const joined=f.call(f.gm,"runFor",f.net);
  assert.equal(joined.combatId,combat.id);
  assert.equal(joined.combatantId,"added");
  const row=combat.combatants.get("added");
  assert.equal(row.initiative,8);
  assert.equal(combat.started,true);
  if(!waiting) {
    assert.equal(combat.combatant,f.row);
    combat.combatant=row;combat.turn=1;
    assert.equal(f.call(f.gm,"remainingActions",f.net),2);
  }
  await f.call(f.gm,"endRunnerConnection",f.net,joined.id);
  assert.equal(combat.combatants.has("added"),false);
  assert.equal(f.run.userId,f.runner.id);
});

test("GM entry for a player grants the player control and prevents a second linked copy",async t=>{
  const f=await controlFixture(t);
  const copy={...f.body,id:"copy",uuid:"Scene.meat.Token.copy"};
  f.meat.tokens.set(copy.id,copy);
  await f.command(f.gm,"join",f.body,f.ap);
  assert.equal(f.run.userId,f.runner.id);
  assert.equal(f.net.ownership.runner,2);
  await assert.rejects(f.command(f.gm,"join",copy,f.ap),/Jack out/);
  await f.command(f.runner,"out");
  assert.equal(f.run,null);
  assert.equal(f.net.ownership.runner,undefined);
});

test("two GM bodies and a resident use selected, current-turn and explicit connections",async t=>{
  const {f,token}=await ownerFixture(t);
  f.actor.testUserPermission=user=>user.isGM;
  const second=addRunnerBody(f);
  await f.command(f.gm,"join",f.body,f.ap);
  const first=f.call(f.gm,"runFor",f.net);
  f.combat.nextTurn();
  await f.command(f.gm,"join",second,f.ap);
  const active=f.call(f.gm,"runFor",f.net);
  assert.equal(active.bodyUuid,second.uuid);
  assert.equal(f.call(f.gm,"remainingActions",f.net),2);
  const old=globalThis.canvas;
  t.after(()=>{globalThis.canvas=old;});
  globalThis.canvas={tokens:{controlled:[{document:token}]}};
  assert.equal(f.call(f.gm,"runFor",f.net).netOwner,true);
  assert.equal(f.call(f.gm,"jackOutReason",f.net,active.id),"");
  await f.command(f.gm,"out",second);
  assert.deepEqual(f.call(f.gm,"runnersFor",f.net).map(r=>r.bodyUuid),[f.body.uuid,token.uuid]);
  await assert.rejects(f.command(f.gm,"out",undefined,undefined,undefined,active.id),/run changed/i);
  f.combat.nextTurn();
  await f.command(f.gm,"out",undefined,undefined,undefined,first.id);
  assert.equal(f.run.avatarId,token.id);
  assert.equal(f.run.combatId,null);
  assert.equal(f.net.tokens.get(token.id),token);
});

test("GM can safely jack out a player from the matching Meatspace token",async t=>{
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const {id,avatarId}=f.run;
  await assert.rejects(f.command(f.solo,"safeOut",f.body,undefined,undefined,id),/as GM/);
  await assert.rejects(f.command(f.gm,"safeOut",{...f.body,uuid:"Scene.meat.Token.other"},undefined,undefined,id),/as GM/);
  f.combat.nextTurn();
  await assert.rejects(f.command(f.gm,"safeOut",f.body,undefined,undefined,id),/runner's turn/);
  f.combat.nextTurn();
  await f.command(f.gm,"safeOut",f.body,undefined,undefined,id);
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.has(avatarId),false);
});

test("GM cannot end a party through one exit and departing targets release pending attacks",async t=>{
  const f=await controlFixture(t);
  const second=addRunnerBody(f,"solo",f.solo);
  await f.command(f.runner,"join",f.body,f.ap);
  const first=f.run;
  f.combat.nextTurn();
  await f.command(f.solo,"join",second,f.ap);
  const other=f.call(f.solo,"runFor",f.net);
  f.net.flags["pneuma-nettools"].run.members[1].session={exchange:{messageId:"card",activity:{id:"zap",target:first.avatarId}}};
  await assert.rejects(f.command(f.solo,"out"),/pending NET attack/);
  await assert.rejects(f.command(f.gm,"out"),/individual runner/);
  await f.command(f.gm,"out",f.body);
  assert.equal(f.run.id,other.id);
  assert.equal(f.run.session.exchange,null);
  await f.command(f.solo,"out");
  assert.equal(f.run,null);
});

test("one player can leave one of two bodies without losing scene access",async t=>{
  const f=await controlFixture(t);
  const second=addRunnerBody(f,"solo",f.runner);
  await f.command(f.runner,"join",f.body,f.ap);
  f.combat.nextTurn();
  await f.command(f.runner,"join",second,f.ap);
  await f.command(f.runner,"out",second);
  assert.equal(f.net.ownership.runner,2);
  assert.equal(f.run.bodyUuid,f.body.uuid);
  f.combat.nextTurn();
  await f.command(f.runner,"out",f.body);
  assert.equal(f.net.ownership.runner,undefined);
});

test("missing avatar during forced unsafe exit releases the connection and allows re-entry",async t=>{
  const f=await controlFixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  f.net.flags["pneuma-nettools"].run.members[0].session={exchange:{messageId:"pending",activity:{id:"zap"}}};
  f.body.x=2000;
  await f.emitNetHook("updateToken",f.body,{x:f.body.x});
  assert.equal(f.run.exiting,true);
  const avatar=f.net.tokens.get(f.run.avatarId);
  f.net.tokens.delete(avatar.id);
  await f.emitNetHook("deleteToken",avatar);
  assert.equal(f.run,null);
  assert.equal(f.net.ownership.runner,undefined);
  f.body.x=100;
  await f.command(f.runner,"join",f.body,f.ap);
  assert.notEqual(f.run.avatarId,avatar.id);
});

test("NetArch owners can defend together from the map and an unlinked Meatspace body",async t=>{
  const {f,token,ns}=await ownerFixture(t);
  const second={...token,id:"backup",uuid:"Scene.net.Token.backup",actorId:"reserve",actor:{...token.actor,id:"reserve"},
    get _source(){return this;},flags:{}};
  const body=addRunnerBody(f);
  body.actorLink=false;
  write(f.net,ns+"ownerActorIds",[token.actorId,second.actorId,body.actorId]);
  const members=()=>f.call(f.gm,"runnersFor",f.net);
  await f.emitNetHook("ready");
  assert.deepEqual(members().map(m=>m.avatarId),[token.id]);
  f.net.tokens.set(second.id,second);
  await f.emitNetHook("createToken",second);
  assert.deepEqual(members().filter(m=>m.resident).map(m=>m.avatarId),[token.id,second.id]);
  assert.ok(members().every(member=>member.combatId===null));
  assert.equal(f.combat.combatants.get("row-guard"),undefined);
  const defenderId=members()[0].id;
  await f.command(f.runner,"join",f.body,f.ap);
  assert.deepEqual(members().filter(m=>m.resident).map(m=>m.avatarId),[token.id,second.id]);
  assert.equal(members().find(member=>member.avatarId===token.id).id,defenderId);
  assert.equal(f.combat.combatants.get("row-guard").initiative,14);
  assert.equal(f.combat.combatants.get("row-backup").initiative,14);
  f.combat.nextTurn();
  await f.command(f.gm,"join",body,f.ap);
  const defender=f.call(f.gm,"runFor",f.net);
  assert.equal(defender.netOwner,true);
  assert.equal(defender.resident,false);
  assert.equal(defender.bodyUuid,body.uuid);
  assert.equal(defender.combatantId,"soloRow");
  assert.equal(f.combat.combatants.get("soloRow").initiative,14);
  const avatar=f.net.tokens.get(defender.avatarId);
  assert.equal(flag(avatar,ns+"visitedFloors"),undefined);
  const ice={id:"native",name:"Wisp",parent:f.net,x:100,y:100,width:1,height:1,update:documentUpdate,
    get _source(){return this;},getCenterPoint:tokenCenter,actor:{type:"blackIce",system:{class:"antipersonnel",stats:{rez:{value:12}}}},
    toObject(){return {_id:this.id,flags:structuredClone(this.flags)};},
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"a"}}}};
  f.net.tokens.set(ice.id,ice);
  await f.call(f.gm,"enterIceFloor",avatar,true,true);
  assert.equal(f.call(f.gm,"pursuingIce",ice,defender),false);
  await f.command(f.gm,"out",body);
  assert.equal(f.net.tokens.has(defender.avatarId),false);
  assert.equal(members().length,3);
  f.combat.nextTurn();
  await f.command(f.runner,"out");
  assert.deepEqual(members().map(m=>[m.avatarId,m.resident,m.combatId]),[[token.id,true,null],[second.id,true,null]]);
  assert.equal(f.net.tokens.get(token.id),token);
  assert.equal(f.net.tokens.get(second.id),second);
  f.net.tokens.delete(token.id);
  await f.emitNetHook("deleteToken",token);
  assert.deepEqual(members().map(m=>m.avatarId),[second.id]);
});

for (const resident of [true,false]) test("Passwalls allow Demons and the "+(resident?"resident":"jacked-in")+" NetArch owner through",async t=>{
  const {f,token,ns}=await ownerFixture(t);
  if (!resident) {
    f.row.initiative=13;
    f.net.tokens.delete(token.id);
    write(f.net,ns+"ownerActorIds",[f.body.actorId]);
  }
  const map=flag(f.net,ns+"runMap");
  map.rooms.push({id:"b",parentId:"a",depth:2,branch:"a",x:600,y:100,bounds:[500,0,900,500]});
  f.net.tokens.set("gate",{id:"gate",x:100,y:100,width:1,height:1,
    flags:{"pneuma-nettools":{generatedObject:{kind:"password",floorId:"a",slot:0}}}});
  const wall={id:"pass",parent:f.net,move:20,flags:{"pneuma-nettools":{generated:{kind:"passage",source:"a",destination:"b"}}}};
  f.net.walls=new Collection([wall]);
  let inclusion;
  CONFIG.Canvas={polygonBackends:{move:class {_testEdgeInclusion(){}}}};
  const oldWrapper=globalThis.libWrapper;
  globalThis.libWrapper={register:(_module,_path,fn)=>{inclusion=fn;}};
  try {await f.call(f.gm,"registerNetMovementRestriction");}
  finally {globalThis.libWrapper=oldWrapper;}
  const collides=(document,edge=wall,type="move")=>inclusion.call(
    {config:{type,source:{object:{document}}}},()=>true,{object:{document:edge}});
  await f.command(f.runner,"join",f.body,f.ap);
  const user=resident ? f.gm : f.runner;
  const owner=f.call(user,"runFor",f.net);
  const avatar=f.net.tokens.get(owner.avatarId);
  assert.equal(owner.netOwner,true);
  assert.equal(collides(avatar),false);
  assert.equal(collides(avatar,wall,"sight"),true);
  assert.equal(collides(avatar,{parent:f.net,id:"normal",flags:{}}),true);
  const imp={id:"imp",parent:f.net,actor:{type:"demon"}};
  assert.equal(collides(imp),false);
  assert.equal(inclusion.call({config:{type:"move",source:{object:{document:imp}}}},
    ()=>true,{type:"wall",id:wall.id}),false,"wall edges can be resolved without a canvas placeable");
  assert.equal(collides(imp,wall,"sight"),true);
  assert.equal(collides(imp,{parent:f.net,id:"normal",flags:{}}),true);
  assert.equal(collides({...imp,actor:{type:"blackice"}}),true);
  write(f.net,ns+"obstacle.doorId","passwall");
  assert.equal(collides(imp,{parent:f.net,id:"passwall",flags:{}}),false);
  delete flag(f.net,ns+"obstacle").doorId;
  if (resident) {
    assert.equal(collides(f.net.tokens.get(f.run.avatarId)),true);
    await assert.rejects(f.call(f.runner,"runActivity",f.net,{id:"move",target:"b"}),/Backdoor/);
    f.combat.combatant=f.combat.combatants.get(owner.combatantId);
    f.combat.turn=1;
  }
  await f.call(user,"runActivity",f.net,{id:"move",target:"b"});
  assert.equal(avatar.x,600);
  assert.equal(wall.move,20);
  assert.deepEqual(f.run.session?.unlocked ?? [],[]);
});

test("NetArch owner joining first keeps its AP session until range loss and reveals no floors",async t=>{
  const f=await controlFixture(t);
  f.row.initiative=13;
  const ns="flags.pneuma-nettools.";
  write(f.net,ns+"ownerActorIds",[f.body.actorId]);
  await f.command(f.runner,"join",f.body,f.ap);
  const owner=f.run;
  assert.equal(owner.netOwner,true);
  assert.deepEqual(flag(f.net,ns+"run.enteredFloors"),[]);
  const other=addRunnerBody(f,"solo",f.solo);
  f.combat.nextTurn();
  await f.command(f.solo,"join",other,f.ap);
  await f.command(f.solo,"out",other);
  assert.equal(f.run.id,owner.id);
  f.body.x=2000;
  await f.emitNetHook("updateToken",f.body,{x:f.body.x});
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.has(owner.avatarId),false);
  assert.deepEqual(flag(f.net,ns+"ownerActorIds"),[f.body.actorId]);
});

test("NetArch owner uses a persistent world actor and only player ICE can ambush it",async t=>{
  const {f,actor,token,ns}=await ownerFixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const owner=f.call(f.gm,"runFor",f.net);
  assert.equal(owner.netOwner,true);
  assert.equal(owner.bodyUuid,token.uuid);
  assert.equal(f.combat.combatants.get(owner.combatantId).sceneId,f.net.id);
  f.combat.combatant=f.combat.combatants.get(owner.combatantId);
  f.combat.turn=1;
  linkedDevice(f);
  await f.call(f.gm,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(f.run.session.nodeControls[0].owner,owner.id);
  assert.equal(f.call(f.gm,"remainingActions",f.net),2);
  f.combat.combatant=f.row;
  f.combat.turn=0;
  const ice={id:"native",name:"Wisp",parent:f.net,x:100,y:100,width:1,height:1,update:documentUpdate,
    get _source(){return this;},getCenterPoint:tokenCenter,actor:{type:"blackIce",system:{class:"antipersonnel",stats:{rez:{value:12}}}},
    toObject(){return {_id:this.id,flags:structuredClone(this.flags)};},
    flags:{"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"a"}}}};
  f.net.tokens.set(ice.id,ice);
  assert.equal(f.call(f.gm,"iceFloorMovementPending",f.net,owner,"a"),false);
  await f.call(f.gm,"enterIceFloor",token,true,true);
  assert.equal(f.call(f.gm,"pursuingIce",ice,owner),false);
  const system="cyberpunk-red-core";
  const item={id:"wisp",uuid:"Actor.runner.Item.wisp",name:"Wisp",type:"program",system:{class:"blackice",isRezzed:true},
    flags:{[system]:{biTokenId:"hunter"}}};
  f.actor.items.set(item.id,item);
  f.actor.getEquippedCyberdeck().getInstalledItems=type=>type==="program"?[item]:[];
  const hunter={...ice,id:"hunter",get _source(){return this;},
    flags:{[system]:{sourceCyberdeckId:"deck",netrunnerTokenId:f.run.avatarId,programUUID:item.uuid}}};
  f.net.tokens.set(hunter.id,hunter);
  await f.call(f.gm,"enterIceFloor",token,true,true);
  assert.equal(f.call(f.gm,"pursuingIce",hunter,owner),true);
  write(token,ns+"iceStealthPassed",{floorId:"a",ids:["hunter"]});
  write(token,ns+"stealthUserId",f.gm.id);
  actor.system.hp=13;
  await f.command(f.runner,"out");
  assert.equal(f.run.avatarId,token.id);
  assert.equal(f.run.combatId,null);
  assert.equal(f.net.tokens.get(token.id),token);
  assert.equal(flag(token,ns+"iceStealthPassed"),undefined);
  assert.equal(flag(token,ns+"stealthUserId"),undefined);
  assert.equal(actor.system.hp,13);
  assert.deepEqual(flag(f.net,ns+"ownerActorIds"),[actor.id]);
  assert.equal(f.combat.combatants.has(owner.combatantId),false);
});

for (const entry of ["running program","deployed ICE","architecture ICE"]) test("waiting anti-program ICE reacts to an enemy "+entry,async t=>{
  const {f,actor:guard,ns}=await ownerFixture(t);
  const cards=[];
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"ambush-"+cards.length,update:documentUpdate};
    cards.push(card);
    game.messages.set(card.id,card);
    return card;
  }};
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  await f.command(f.runner,"join",f.body,f.ap);
  const intruder=f.run;
  const defender=f.call(f.gm,"runFor",f.net);
  const system="cyberpunk-red-core";
  const deploy=(name,actor,run,className,spd)=>{
    const id=name.toLowerCase();
    const program={id,uuid:actor.uuid+".Item."+id,name,system:{class:"blackice",isRezzed:true,rez:{value:12}},
      update:documentUpdate,flags:{[system]:{sceneId:f.net.id,biTokenId:id}}};
    const deck=actor.getEquippedCyberdeck();
    deck.getInstalledItems=()=>[program];
    const token={id,name,parent:f.net,x:200,y:100,width:1,height:1,actorId:id,get _source(){return this;},getCenterPoint:tokenCenter,
      update:documentUpdate,flags:{[system]:{sourceCyberdeckId:deck.id,netrunnerTokenId:run.avatarId,programUUID:program.uuid}},
      actor:{type:"blackIce",name,system:{class:className,stats:{spd,def:4,rez:{value:12}}},update:documentUpdate}};
    f.net.tokens.set(id,token);
    return {program,token};
  };
  const architectureIce=entry==="architecture ICE";
  const killer=deploy("Killer",architectureIce ? f.actor : guard,architectureIce ? intruder : defender,"antiprogram",8);
  const avatar=f.net.tokens.get(intruder.avatarId);
  await f.call(f.gm,"enterIceFloor",avatar,true,true);
  assert.equal(flag(killer.token,ns+"iceEngagement"),undefined,"an enemy runner with no active programs does not trigger the trap");
  if (entry==="running program") {
    const program={id:"shield",name:"Shield",system:{class:"defender",isRezzed:true}};
    f.actor.getEquippedCyberdeck().getInstalledItems=()=>[program];
    await f.call(f.gm,"enterIceFloor",avatar,true,true);
    assert.equal(flag(killer.token,ns+"iceEngagement.runId"),intruder.id);
    assert.equal(flag(killer.token,ns+"iceEngagement.targetIceId"),undefined);
  } else {
    const wisp=deploy("Wisp",architectureIce ? guard : f.actor,architectureIce ? defender : intruder,"antipersonnel",3);
    if (architectureIce) wisp.token.flags={"pneuma-nettools":{generatedIce:{kind:"ice-wisp",floorId:"a"}}};
    const shield={id:"shield",name:"Shield",system:{class:"defender",isRezzed:true,rez:{value:7}}};
    f.actor.getEquippedCyberdeck().getInstalledItems=()=>[shield,architectureIce ? killer.program : wisp.program];
    await f.call(f.gm,"registerBlackICE");
    await f.emitNetHook("updateToken",wisp.token,{x:wisp.token.x});
    const engagement=flag(killer.token,ns+"iceEngagement");
    assert.equal(engagement.targetIceId,wisp.token.id);
    assert.equal(engagement.pending.activity.targetProgram,architectureIce ? undefined : wisp.program.id);
    assert.equal(flag(killer.token,ns+"iceSeen"),undefined,"pursuing the program does not mark the runner for unsafe jack out");
    const messageId=engagement.pending.messageId;
    await f.call(f.gm,"netDamageAction",f.net,intruder.id,messageId,true);
    await f.call(f.runner,"netDamageAction",f.net,intruder.id,messageId,false);
    assert.equal(wisp.program.system.rez.value,architectureIce ? 12 : 5);
    assert.equal(wisp.token.actor.system.stats.rez.value,5);
    assert.equal(shield.system.rez.value,7);
  }
});

function linkedDevice(f,ownership={default:0,runner:2}){
  const base={id:"device",ownership,async update(changes){documentUpdate.call(this,changes);},
    testUserPermission(user){return (ownership[user.id] ?? ownership.default)===3;}};
  game.actors.set(base.id,base);
  Object.assign(f.device,{baseActor:base,actorId:base.id,actorLink:false,actor:{id:base.id}});
  return ownership;
}

for (const mode of ["fixed","rotate","unrestricted",undefined]) {
  test("linked Control Node player movement: "+(mode ?? "legacy"),async t=>{
    const f=await controlFixture(t);
    linkedDevice(f);
    if (mode) flag(f.arch,"flags.pneuma-nettools.architecture").floors[0].slots[0].properties.playerMovement=mode;
    await f.call(f.gm,"registerNetMovementRestriction");
    f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
    await f.command(f.runner,"join",f.body,f.ap);
    const update=(changes,user=f.runner,token=f.device)=>f.emitLocal(user,"preUpdateToken",token,changes);
    const drag=(user=f.runner)=>f.emitLocal(user,"preMoveToken",f.device,{origin:{x:0,y:0},pending:{waypoints:[]},destination:{x:321,y:456}});
    assert.notEqual(drag(),false);
    await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
    assert.equal(f.run.session.nodeControls[0].playerMovement,mode ?? "unrestricted");
    const blocked=mode==="fixed" || mode==="rotate";
    assert.equal(drag()===false,blocked);
    for (const change of [{x:321},{y:456},{elevation:20},{x:321,rotation:45}])
      assert.equal(update(change)===false,blocked);
    assert.equal(update({rotation:45,x:f.device.x})===false,mode==="fixed");
    assert.notEqual(update({name:"Camera"}),false);
    assert.notEqual(update({x:321,rotation:45},f.gm),false);
    assert.notEqual(drag(f.gm),false);
    assert.notEqual(update({x:321},f.solo),false);
    assert.notEqual(update({x:321},f.runner,{...f.device,uuid:f.device.uuid+"copy"}),false);
    await f.call(f.gm,"endRunnerConnection",f.net,f.run.id);
    assert.notEqual(update({x:321,rotation:45}),false);
    assert.notEqual(drag(),false);
  });
}

test("an Access Point cannot be claimed or activated through an old Control Node link",async t=>{
  const f=await controlFixture(t);
  const ownership=linkedDevice(f);
  f.device.flags["pneuma-nettools"]={accessPoint:true};
  f.device.actor.testUserPermission=()=>true;
  await f.command(f.runner,"join",f.body,f.ap);
  const before=f.remaining;
  const activity={id:"control",target:"node"};
  await assert.rejects(f.call(f.runner,"runActivity",f.net,activity),/linked to an Access Point/);
  assert.equal(f.remaining,before);
  assert.equal(ownership.runner,2);
  assert.deepEqual(f.run.session?.nodeControls ?? [],[]);
  write(f.net,"flags.pneuma-nettools.run.shared.nodeControls",[{id:"node",owner:f.run.id,deviceUuid:f.device.uuid}]);
  assert.equal(f.call(f.gm,"hasDeviceControl",f.device),false);
  assert.equal(await f.call(f.runner,"getDeviceAttack",f.device),undefined);
  await assert.rejects(f.call(f.runner,"runActivity",f.net,activity),/linked to an Access Point/);
  await assert.rejects(f.call(f.runner,"sendCommand",{
    sceneId:f.net.id,runId:f.run.id,action:"act",turnKey:"fight/1/0/runnerRow",total:null,
    bodyUuid:null,accessPointUuid:null,activity:{id:"device-attack",target:"node",deviceUuid:f.device.uuid},
  }),/Access Points/);
  assert.equal(f.remaining,before);
});

test("GM targeting a Control Node spends the selected player's action and grants that player ownership",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  const action={id:"control",target:"node"};
  await assert.rejects(f.call(f.solo,"runActivity",f.net,action,f.run.id),/Only the connected runner/);
  await assert.rejects(f.call(f.gm,"runActivity",f.net,action),/Only the connected runner/);
  const before=f.remaining;
  await f.call(f.gm,"runActivity",f.net,action,f.run.id);
  assert.equal(f.remaining,before-1);
  assert.equal(permissions.runner,3);
  assert.equal(permissions.gm,undefined);
});

test("a player claim reveals only its linked Hazard Actor, even if the player already owns it",async t=>{
  const f=await controlFixture(t);
  linkedDevice(f,{default:0,runner:3});
  const deck=f.actor.getEquippedCyberdeck();
  await f.command(f.runner,"join",f.body,f.ap);
  f.device.hidden=true;
  write(f.device,"flags.pneuma-scenetools.hazardBody","hazard");
  const other={...f.device,id:"other-hazard",uuid:f.meat.uuid+".Token.other-hazard"};
  f.meat.tokens.set(other.id,other);
  deck.createRoll=()=>({resultTotal:1,async roll(){}});
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(f.device.hidden,true,"a failed check does not reveal the hazard");
  assert.deepEqual(f.run.session.nodeControls,[]);
  write(other,"flags.pneuma-scenetools.hazardBody","other");
  f.device.update=async function(changes,options){
    assert.equal(game.user,f.gm);
    assert.equal(f.run.session.nodeControls[0].owner,f.run.id,"visibility follows the committed claim");
    assert.equal(options.pan,false);
    documentUpdate.call(this,changes);
  };
  deck.createRoll=()=>({resultTotal:16,async roll(){}});
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(f.device.hidden,false);
  assert.equal(other.hidden,true);
  await f.call(f.gm,"endRunnerConnection",f.net,f.run.id);
  assert.equal(f.device.hidden,false,"ending control keeps the discovered hazard visible");
});

test("an owned camera can be selected from its node while outside the runner's vision",async t=>{
  const f=await controlFixture(t);
  foundry.applications.api.ApplicationV2=class {};
  const {locateDevice}=await import("../dist/scripts/net-hud.js");
  const ownership=linkedDevice(f);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  f.device.parent=f.meat;
  let selected=false, panned=false;
  f.device.object={isVisible:false,get isOwner(){return ownership.runner===3;},center:{x:800,y:350},
    control(options){assert.deepEqual(options,{releaseOthers:true});selected=true;return true;}};
  const previousCanvas=globalThis.canvas;
  t.after(()=>{globalThis.canvas=previousCanvas;});
  globalThis.canvas={ready:true,scene:f.net,async animatePan(point){
    assert.equal(selected,true);
    assert.deepEqual([point.x,point.y],[800,350]);
    panned=true;
  }};
  f.meat.view=async()=>{canvas.scene=f.meat;};
  const before=f.remaining;
  await as(f.runner,()=>locateDevice(f.net,f.run.id,"node"));
  assert.equal(panned,true);
  assert.equal(f.remaining,before);
  await assert.rejects(as(f.solo,()=>locateDevice(f.net,f.run.id,"node")),/no longer control/);
});

test("device attacks use the exact linked token and spend the claiming runner's activation",async t=>{
  const f=await controlFixture(t);
  const ns="flags.pneuma-nettools.";
  const second=addRunnerBody(f,"solo",f.solo);
  linkedDevice(f);
  f.device.actor.testUserPermission=user=>user.isGM || f.device.baseActor.testUserPermission(user);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  const firstRun=f.run.id;
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"},firstRun);
  const claim=flag(f.net,ns+"run.shared").nodeControls[0];
  assert.equal(claim.deviceUuid,f.device.uuid);
  const node=f.net.tokens.get("node");
  f.net.tokens.delete("node");
  assert.equal((await f.call(f.runner,"getDeviceAttack",f.device)).actor,f.actor,
    "the player can resolve a stored claim without having its NET token in view");
  f.net.tokens.set("node",node);
  delete claim.deviceUuid;
  flag(node,ns+"generatedObject").floorId="old-floor";
  f.net.regions=new Collection([floorRegion("room-region",0,500)]);
  flag(f.net,ns+"runMap").rooms[0].regionId="room-region";
  assert.equal(await f.call(f.runner,"getDeviceAttack",{...f.device,uuid:"Scene.meat.Token.copy"}),undefined);
  await assert.rejects(f.call(f.solo,"getDeviceAttack",f.device),/Another runner controls/);
  const attack=await f.call(f.runner,"getDeviceAttack",f.device);
  assert.equal(attack.actor,f.actor);
  const {controlDeviceUuid}=await import("../dist/scripts/net-session.js");
  assert.equal(await as(f.runner,()=>controlDeviceUuid(f.net,claim)),f.device.uuid);
  assert.equal(attack.operatorTokenUuid,f.body.uuid);
  assert.equal(attack.combat,f.combat);
  const before=f.remaining;
  assert.equal(f.combat.combatants.has("deviceRow"),false);
  const update=f.net.update;
  f.net.update=()=>{throw Error("Failed to save activation");};
  await assert.rejects(as(f.runner,()=>attack.commit()),/Failed to save activation/);
  assert.equal(f.combat.combatants.has("deviceRow"),false);
  assert.equal(f.remaining,before);
  f.net.update=update;
  await as(f.runner,()=>attack.commit());
  assert.equal(f.remaining,before-1);
  assert.equal(f.combat.combatants.get("deviceRow").initiative,-10);
  assert.equal(f.combat.combatant,f.row);
  await assert.rejects(as(f.runner,()=>attack.commit()),/already activated/);
  assert.equal(f.remaining,before-1);
  f.combat.nextTurn();
  await assert.rejects(as(f.runner,()=>attack.commit()),/turn changed/i);
  await f.command(f.solo,"join",second,f.ap);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:15,async roll(){}});
  const nextRun=f.call(f.solo,"runFor",f.net);
  await f.call(f.solo,"runActivity",f.net,{id:"control",target:"node"},nextRun.id);
  assert.equal((await f.call(f.solo,"getDeviceAttack",f.device)).actor,second.actor);
  await assert.rejects(f.call(f.runner,"getDeviceAttack",f.device),/Another runner controls/);
  await f.call(f.gm,"endRunnerConnection",f.net,firstRun);
  await assert.rejects(as(f.runner,()=>attack.commit()),/run changed/i);
  await f.call(f.gm,"endRunnerConnection",f.net,nextRun.id);
  assert.equal(await f.call(f.solo,"getDeviceAttack",f.device),undefined);
  assert.equal(f.combat.combatants.get("deviceRow").token,f.device);
});

test("NET-controlled hazard attacks reserve the hazard allowance before spending a NET Action",async t=>{
  const f=await controlFixture(t);
  linkedDevice(f);
  f.device.actor.testUserPermission=user=>f.device.baseActor.testUserPermission(user);
  write(f.device,"flags.pneuma-scenetools.hazardBody","hazard");
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  const beforeControl=f.remaining;
  const physical={hasControl:token=>token===f.device};
  game.modules=new Map([["pneuma-scenetools",{active:true,api:{hazardCounter:physical}}]]);
  await assert.rejects(f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"}),/already operating/);
  assert.equal(f.remaining,beforeControl);
  physical.hasControl=()=>false;
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(f.call(f.gm,"hasDeviceControl",f.device),true);
  assert.equal(f.call(f.gm,"hasDeviceControl",{...f.device,uuid:"Scene.meat.Token.copy"}),false);
  const attack=await f.call(f.runner,"getDeviceAttack",f.device);
  const before=f.remaining;
  const api={async reserveControlledHazardAttack(device,apply){
    assert.equal(game.user,f.gm);
    assert.equal(device,f.device);
    throw Error("Hazard allowance spent");
  }};
  game.modules=new Map([["pneuma-combattools",{active:true,api}]]);
  await assert.rejects(as(f.runner,()=>attack.commit()),/Hazard allowance spent/);
  assert.equal(f.remaining,before);
  api.reserveControlledHazardAttack=async(device,apply)=>{assert.equal(device,f.device);await apply();};
  await as(f.runner,()=>attack.commit());
  assert.equal(f.remaining,before-1);
  await f.call(f.gm,"endRunnerConnection",f.net,f.run.id);
  assert.equal(f.call(f.gm,"hasDeviceControl",f.device),false);
});

test("replacing a hazard token updates both saved and built links and rolls them back on failure",async t=>{
  const f=await controlFixture(t);
  const path="flags.pneuma-nettools.";
  const {buildLayout,readArchitecture}=await import("../dist/scripts/architecture-model.js");
  const {withReplacedDeviceLinks}=await import("../dist/scripts/device-links.js");
  f.arch.update=async change=>{documentUpdate.call(f.arch,change);return f.arch;};
  f.net.update=async change=>{documentUpdate.call(f.net,change);return f.net;};
  game.items=new Collection([f.arch]);
  write(f.net,path+"builtLayout",buildLayout(f.arch.uuid,readArchitecture(f.arch)));
  const replacement={...f.device,id:"replacement",uuid:f.meat.uuid+".Token.replacement"};
  f.meat.tokens.set(replacement.id,replacement);
  const authored=()=>flag(f.arch,path+"architecture").floors[0].slots[0].properties.tokenUuid;
  const built=()=>flag(f.net,path+"builtLayout").floors[0].objects[0].properties.tokenUuid;
  const replace=(apply)=>as(f.gm,()=>withReplacedDeviceLinks(f.device,replacement,apply));
  assert.equal(authored(),f.device.uuid);
  assert.equal(built(),f.device.uuid);
  await assert.rejects(replace(async()=>{throw Error("Hazard save cancelled");}),/Hazard save cancelled/);
  assert.equal(authored(),f.device.uuid);
  assert.equal(built(),f.device.uuid);
  await replace(async()=>{});
  assert.equal(authored(),replacement.uuid);
  assert.equal(built(),replacement.uuid);
});

for (const reason of ["manual unsafe","GM disconnect","out of range","EMP during an exchange"]) {
  test("Control releases linked actor on "+reason,async t=>{
    const f=await controlFixture(t);
    const permissions=linkedDevice(f);
    const deck=f.actor.getEquippedCyberdeck();
    deck.createRoll=()=>({resultTotal:11,async roll(){}});
    await f.command(f.runner,"join",f.body,f.ap);
    await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
    assert.equal(permissions.runner,3);
    if (reason==="manual unsafe") {
      foundry.applications.api.DialogV2.wait=async()=>"cancel";
      await f.command(f.runner,"unsafeOut");
      assert.equal(permissions.runner,3);
      foundry.applications.api.DialogV2.wait=async()=>"confirm";
      await f.command(f.runner,"unsafeOut");
    } else if (reason==="GM disconnect") {
      await f.call(f.gm,"endRunnerConnection",f.net,f.run.id);
    } else if (reason==="out of range") {
      f.body.x=1200;
      await f.emitNetHook("updateToken",f.body,{x:f.body.x});
    } else {
      deck.actor=f.actor;
      f.net.flags["pneuma-nettools"].run.members[0].session.exchange={messageId:"pending",activity:{id:"zap"}};
      game.modules=new Map([["pneuma-combattools",{active:true,api:{empDisabled:()=>true}}]]);
      await f.emitNetHook("updateItem",deck,{"flags.pneuma-combattools.empCombats":[f.combat.id]});
      assert.equal(f.run.exiting,true);
      assert.equal(f.run.session.nodeControls[0].owner,undefined);
      assert.equal(f.run.session.nodeControls[0].grant,undefined);
      assert.equal(permissions.runner,2);
      await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,"pending",true);
    }
    assert.equal(f.run,null);
    assert.deepEqual(permissions,{default:0,runner:2});
  });
}

test("Control restores ownership on failed claim save and last runner exit",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f,{default:0});
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  const save=f.net.update;
  const control=()=>f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  f.net.update=async()=>{throw Error("Run write rejected");};
  await assert.rejects(control(),/Run write rejected/);
  f.net.update=async()=>undefined;
  await assert.rejects(control(),/did not save/);
  assert.deepEqual(permissions,{default:0});
  f.net.update=save;
  await control();
  assert.equal(permissions.runner,3);
  await f.command(f.runner,"out");
  assert.deepEqual(permissions,{default:0});
});

test("Control leaves pre-existing actor owners alone",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f,{default:0,runner:3});
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  await f.command(f.runner,"out");
  assert.equal(permissions.runner,3);
});

test("Control honors another node on the same actor and later GM permission changes",async t=>{
  const f=await controlFixture(t);
  f.actor.items.get("role").system.rank=7;
  const permissions=linkedDevice(f);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  for (const target of ["node","second"]) await f.call(f.runner,"runActivity",f.net,{id:"control",target});
  const claims=f.run.session.nodeControls;
  assert.equal(claims.length,2);
  assert.equal(permissions.runner,3);
  const {saveControls}=await import("../dist/scripts/control-ownership.js");
  await as(f.gm,()=>saveControls(claims,[claims[1]],async()=>{}));
  assert.equal(permissions.runner,3);
  permissions.runner=1;
  await f.command(f.runner,"out");
  assert.equal(permissions.runner,1);
});

test("player-editable architectures cannot redirect Owner grants",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f);
  f.arch.canUserModify=user=>user===f.runner;
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  f.device.hidden=true;
  write(f.device,"flags.pneuma-scenetools.hazardBody","hazard");
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(permissions.runner,2);
  assert.equal(f.device.hidden,true);
});

async function demonFixture(t){
  const f=await controlFixture(t);
  const actor={id:"imp",name:"Imp",uuid:"Actor.imp",type:"demon",items:new Collection(),
    system:{stats:{interface:3,actions:2,rez:{value:15,max:15}}},results:[],
    createStatRoll(stat){
      assert.equal(stat,"interface");
      const actor=this;
      return {async roll(){this.resultTotal=actor.results.shift()+actor.system.stats.interface;}};
    }};
  const imp={id:"imp",toObject(){return {_id:this.id};},uuid:"Scene.net.Token.imp",parent:f.net,actor,actorId:actor.id,name:"Imp",x:210,y:100,width:1,height:1,
    get _source(){return this;},getCenterPoint:tokenCenter,flags:{"pneuma-nettools":{generatedDemon:{floorId:"a"}}}};
  f.net.tokens.set(imp.id,imp);
  const row={id:"impRow",token:imp,actor,update:documentUpdate,flags:{}};
  f.combat.createEmbeddedDocuments=async(type,[data])=>{
    assert.equal(type,"Combatant");
    assert.equal(data.sceneId,f.net.id);
    assert.equal(data.tokenId,imp.id);
    row.initiative=data.initiative;
    row.sceneId=data.sceneId;
    row.flags=data.flags ?? {};
    f.combat.combatants.set(row.id,row);
    f.combat.turns=[row,f.row];
    return [row];
  };
  const act=(id,target)=>f.call(f.gm,"demonAction",imp,id?{id,target}:undefined);
  const turn=()=>{f.combat.combatant=row;f.combat.turn=1;};
  return {f,actor,imp,row,act,turn};
}

test("Demon floor moves cross a locked Password in both directions without spending an action",async t=>{
  const {f,imp,act,turn}=await demonFixture(t);
  const ns="flags.pneuma-nettools.";
  const map=flag(f.net,ns+"runMap");
  map.rooms.push(
    {id:"b",parentId:"a",depth:2,branch:"a",x:600,y:100,bounds:[500,0,900,500]},
    {id:"c",parentId:"a",depth:2,branch:"b",x:1000,y:100,bounds:[900,0,1300,500]},
  );
  f.net.tokens.set("gate",{id:"gate",x:100,y:100,width:1,height:1,
    flags:{"pneuma-nettools":{generatedObject:{kind:"password",floorId:"a",slot:1}}}});
  const wall={id:"pass",parent:f.net,move:20,flags:{"pneuma-nettools":{generated:{kind:"passage",source:"a",destination:"b"}}}};
  f.net.walls=new Collection([wall]);
  imp.update=documentUpdate;
  imp.x=600;
  await f.command(f.runner,"join",f.body,f.ap);
  await assert.rejects(f.call(f.runner,"runActivity",f.net,{id:"move",target:"b"}),/Backdoor/);
  turn();
  const remaining=f.call(f.gm,"demonStatus",imp).remaining;
  await assert.rejects(act("move","c"),/connected floor/);
  await act("move","a");
  assert.equal(imp.x,100);
  await act("move","b");
  assert.equal(imp.x,600);
  assert.equal(f.call(f.gm,"demonStatus",imp).remaining,remaining);
  assert.equal(wall.move,20);
  assert.deepEqual(f.run.session?.unlocked ?? [],[]);
});

test("A Demon auto-enlists above an active encounter and contests Control using its own Interface",async t=>{
  const {f,actor,imp,row,act,turn}=await demonFixture(t);
  actor.results=[8,9];
  f.row.initiative=24;
  const permissions=linkedDevice(f);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(row.initiative,25);
  assert.equal(f.combat.combatant.id,f.row.id);
  const newcomer=addRunnerBody(f);
  const next=f.combat.combatants.get("soloRow");
  next.initiative=30;
  f.combat.combatant=next;
  f.combat.turn=2;
  await f.command(f.gm,"join",newcomer,f.ap);
  assert.equal(row.initiative,25,"the Demon keeps its score when a higher combatant joins");
  f.combat.combatant=f.row;
  f.combat.turn=1;
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  const node=()=>f.run.session.nodeControls[0];
  assert.equal(node().total,11);
  assert.equal(permissions.runner,3);
  await assert.rejects(act("control","node"),/turn/);
  turn();
  await assert.rejects(f.call(f.runner,"sendCommand",{sceneId:f.net.id,action:"demonAction",runId:"demon-imp",
    turnKey:"",activity:{id:"control",target:"node"}}),/Only a GM/);
  await act("control","node");
  assert.equal(node().owner,f.run.id);
  await act("control","node");
  assert.equal(node().owner,"demon-imp");
  assert.deepEqual(permissions,{default:0,runner:2});
  assert.equal(node().total,12);
  assert.equal(f.call(f.gm,"demonStatus",imp).remaining,0);
  assert.equal(f.call(f.gm,"getNetActionReadout",imp).value,"0 / 2");
  assert.equal(f.call(f.runner,"getNetActionReadout",imp),undefined);
  await assert.rejects(act("control","node"),/No NET Actions/);
  f.combat.round++;
  await act("control","node");
  assert.equal(f.call(f.gm,"demonStatus",imp).remaining,1);
  await assert.rejects(act("control","node"),/already activated/);
  actor.system.stats.rez.value=0;
  await assert.rejects(act("control","second"),/derezzed/);
  actor.token=imp;
  await f.emitNetHook("updateActor",actor);
  assert.equal(node().owner,undefined);
  assert.equal(node().total,undefined);
});

test("Demon Control before Jack In carries over and a runner can beat its DV",async t=>{
  const {f,actor,act,turn}=await demonFixture(t);
  actor.results=[8];
  await act();turn();
  await act("control","node");
  assert.equal(f.run,null);
  f.combat.nextTurn();
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run.session.nodeControls[0].total,11);
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:12,async roll(){}});
  await f.call(f.runner,"runActivity",f.net,{id:"control",target:"node"});
  assert.equal(f.run.session.nodeControls[0].owner,f.run.id);
});

test("Demon Zap uses runner defense and damage cards without consuming the runner's actions",async t=>{
  const {f,actor,imp,act,turn}=await demonFixture(t);
  actor.results=[9];
  f.actor.system.derivedStats={hp:{value:30}};
  f.actor.update=documentUpdate;
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:9,async roll(){}});
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,author:f.gm,id:"card-"+game.messages.size,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  globalThis.Roll=class {async evaluate(){return {total:4};}};
  await f.command(f.runner,"join",f.body,f.ap);
  turn();
  await act("zap",f.run.avatarId);
  const status=()=>f.call(f.gm,"demonStatus",imp);
  const pending=status().run.session.exchange;
  assert.equal(pending.attack,12);
  assert.equal(status().remaining,1);
  await assert.rejects(act("zap",f.run.avatarId),/pending Zap/);
  const defend=user=>f.call(user,"respondToNetAttack",f.net,"demon-imp",pending.messageId,false);
  await assert.rejects(defend(f.solo),/defender/);
  await defend(f.runner);
  await f.call(f.gm,"netDamageAction",f.net,"demon-imp",pending.messageId,true);
  await f.call(f.runner,"netDamageAction",f.net,"demon-imp",pending.messageId,false);
  assert.equal(f.actor.system.derivedStats.hp.value,26);
  assert.equal(status().remaining,1);
  assert.equal(status().run.session.exchange,null);
  assert.equal(f.combat.combatant.token,imp);
  assert.equal(f.row.flags["pneuma-nettools"].actions.spent,1);
  actor.results.push(7);
  await act("zap",f.run.avatarId);
  const next=status().run.session.exchange;
  await f.call(f.gm,"respondToNetAttack",f.net,"demon-imp",next.messageId,true);
  assert.equal(status().run.session.exchange,null);
  assert.equal(status().remaining,0);
  await assert.rejects(defend(f.runner),/no longer pending/);
});

test("Control requires beating the holder, limits firing per node, and releases on jack out",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f);
  f.device.actor.testUserPermission=user=>f.device.baseActor.testUserPermission(user);
  f.actor.items.get("role").system.rank=7;
  let total=11,rolls=0;
  f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:total,async roll(){rolls++;}});
  const actor={items:f.actor.items,system:f.actor.system,getEquippedCyberdeck:f.actor.getEquippedCyberdeck,id:"solo",uuid:"Actor.solo",testUserPermission:user=>user.isGM||user.id==="solo"};
  game.actors.set(actor.id,actor);
  const body={...f.body,id:"solo",uuid:"Scene.meat.Token.solo",actorId:actor.id,actor};
  f.meat.tokens.set(body.id,body);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  const act=(user,target="node")=>f.call(user,"runActivity",f.net,{id:"control",target});
  const fire=async user=>{
    const attack=await f.call(user,"getDeviceAttack",f.device);
    return as(user,()=>attack.commit());
  };
  await f.command(f.runner,"join",f.body,f.ap);
  await act(f.runner);
  const holder=()=>f.call(f.runner,"runFor",f.net).session.nodeControls[0];
  assert.equal(holder().owner,f.call(f.runner,"runFor",f.net).id);
  const remaining=f.remaining;
  await assert.rejects(act(f.runner),/Use the linked token/);
  assert.equal(f.remaining,remaining);
  await fire(f.runner);
  assert.equal(rolls,1);
  await assert.rejects(fire(f.runner),/already activated/);
  f.combat.nextTurn();
  await f.command(f.solo,"join",body,f.ap);
  await act(f.solo);
  assert.equal(holder().owner,f.call(f.runner,"runFor",f.net).id);
  assert.deepEqual(permissions,{default:0,runner:3});
  total=12;
  await act(f.solo);
  assert.equal(holder().owner,f.call(f.solo,"runFor",f.net).id);
  assert.equal(holder().total,12);
  assert.deepEqual(permissions,{default:0,runner:2,solo:3});
  await fire(f.solo);
  await assert.rejects(fire(f.solo),/already activated/);
  f.combat.nextTurn();f.combat.nextTurn();
  await fire(f.solo);
  await act(f.solo,"second");
  await fire(f.solo);
  f.combat.nextTurn();f.combat.nextTurn();
  await f.command(f.solo,"out");
  assert.equal(holder().owner,undefined);
  assert.deepEqual(permissions,{default:0,runner:2});
  f.combat.nextTurn();
  total=7;
  await act(f.runner);
  assert.equal(holder().owner,f.call(f.runner,"runFor",f.net).id);
});

test("runner program and opposed-action state stays personal while floor progress is shared",async()=>{
  const {runnersFor,sessionUpdate}=await import("../dist/scripts/run-party.js");
  const scene={flags:{"pneuma-nettools":{run:{members:[{id:"one",userId:"one"},{id:"two",userId:"two"}],
    opened:false,watchers:[],grants:[]}}}};
  globalThis.foundry={utils:{getProperty:flag}};
  const state={unlocked:["password"],identified:["file"],nodeControls:[{id:"node",owner:"one",total:12}],iceRez:{ice:4},
    programs:[{id:"shield"}],used:{cloak:1},turnUses:{},exchange:{messageId:"pending"},cloak:11};
  for(const [key,value] of Object.entries(sessionUpdate(scene,runnersFor(scene)[0],state)))write(scene,key,value);
  const [one,two]=runnersFor(scene);
  assert.equal(one.session.exchange.messageId,"pending");
  assert.deepEqual(two.session.unlocked,["password"]);
  assert.equal(two.session.iceRez.ice,4);
  assert.deepEqual(two.session.programs,[]);
  assert.deepEqual(two.session.used,{});
  assert.equal(two.session.exchange,undefined);
  assert.equal(two.session.cloak,undefined);
});

for (const name of ["Poison Flatline","Hellbolt"]) test(name+" applies secondary effects through the attack card",async t=>{
  const f=await fixture(t);
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"a",rooms:[{id:"a",x:100,y:100,bounds:[0,0,500,500]}]});
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,id:"card"+game.messages.size,author:f.gm,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  globalThis.document={createElement:()=>({textContent:"",children:[],append(...nodes){this.children.push(...nodes);},setAttribute(){},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML ?? "").join("")+"</p>";}})};
  globalThis.Roll=class {constructor(formula){this.formula=formula;}async evaluate(){return {total:Number(this.formula)||7};}};
  globalThis.CONFIG={statusEffects:[{name:"On Fire (Mild)",id:"mild"}]};
  const attackProgram={id:"attack",name,system:{class:"antipersonnelattacker",atk:2}};
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=type=>type==="program" ? [attackProgram] : [];
  deck.createRoll=()=>({resultTotal:16,async roll(){}});
  const events=[];
  const ice={id:"ice",name:"Black ICE",system:{class:"blackice"}};
  const armor={id:"arm",name:"Armor",system:{class:"defender",isRezzed:true},effects:[],
    async delete(){events.push("delete");}};
  let programs=[ice,armor], insulated=false;
  const defenderDeck={
    getInstalledItems:type=>type==="program" ? programs : insulated && type==="hardware" ? [{name:"Insulated Wiring"}] : [],
    async derezProgram(program){events.push("derez");program.system.isRezzed=false;},
    async uninstallItems(items){events.push("uninstall");programs=programs.filter(p=>!items.includes(p));},
    createRoll:()=>({resultTotal:5,async roll(){}}),
  };
  const actor={id:"def",name:"Target",type:"character",uuid:"Actor.def",items:f.actor.items,effects:[],
    system:{...f.actor.system,derivedStats:{hp:{value:20}}},getEquippedCyberdeck:()=>defenderDeck,
    update:documentUpdate,testUserPermission:()=>true,async createEmbeddedDocuments(_,data){
      this.effects.push(...data.map(effect=>({...effect,statuses:new Set(effect.statuses)})));}};
  f.net.tokens.set("foe",{id:"foe",name:actor.name,actor,x:120,y:120,getCenterPoint:tokenCenter,get _source(){return this;}});
  game.settings={get:(_module,key)=>key==="programs" ? [{name,description:name},
    {id:"armor",name:"Armor",description:"Armor",mechanics:{outcomes:[{operation:"brainReduction",target:"self",value:"2"}]}}] : []};
  await f.command(f.runner,"join",f.body,f.ap);
  const attack=async()=>{
    await f.call(f.runner,"runActivity",f.net,{id:"activate-program",program:"attack",target:"foe"});
    const id=f.run.session.exchange.messageId;
    await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,id,false);
    if(name==="Hellbolt") await f.call(f.gm,"netDamageAction",f.net,f.run.id,id,true);
    await f.call(f.gm,"netDamageAction",f.net,f.run.id,id,false);
    f.combat.nextTurn();f.combat.nextTurn();
    return game.messages.get(id).content;
  };
  if(name==="Poison Flatline"){
    assert.match(await attack(),/Armor destroyed/);
    assert.deepEqual(events,["derez","uninstall","delete"]);
    assert.deepEqual(programs,[ice]);
    assert.match(await attack(),/No eligible programs/);
  } else {
    insulated=true;
    assert.match(await attack(),/Insulation prevented fire/);
    assert.equal(actor.system.derivedStats.hp.value,15);
    assert.equal(actor.effects.length,0);
    insulated=false;
    await attack();await attack();
    assert.equal(actor.effects.length,1);
    assert.ok(actor.effects[0].statuses.has("mild"));
  }
});

test("an incoming standard program uses Flak, consumes Shield once per encounter and applies Armor to the next hit",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"a",rooms:[{id:"a",x:100,y:100,bounds:[0,0,500,500]}]});
  f.combat.update=documentUpdate;
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,id:"card"+game.messages.size,author:f.gm,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  globalThis.Roll=class {async evaluate(){return {total:7};}};
  globalThis.document={createElement:()=>({textContent:"",children:[],append(...nodes){this.children.push(...nodes);},setAttribute(){},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML ?? "").join("")+"</p>";}})};
  const weapon={name:"Test Bolt",id:"bolt",system:{class:"antipersonnelattacker",atk:3,damage:{standard:"2d6"}}};
  const secondCopy={...weapon,id:"bolt-2"};
  const programs=["Flak","Shield","Armor"].map(name=>({name,id:name,system:{class:"defender",isRezzed:true},update:documentUpdate}));
  const target={items:f.actor.items,id:"def",uuid:"Actor.def",type:"character",name:"Defender",update:documentUpdate,
    system:{...f.actor.system,stats:{},derivedStats:{hp:{value:20}}},testUserPermission:()=>true,
    getEquippedCyberdeck:()=>({getInstalledItems:()=>programs,createRoll:()=>({resultTotal:5,async roll(){}})})};
  const foe={id:"foe",name:"Defender",actor:target,x:120,y:120,getCenterPoint:tokenCenter,get _source(){return this;}};
  f.net.tokens.set(foe.id,foe);
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=()=>[weapon,secondCopy];
  deck.createRoll=()=>({resultTotal:16,addMod(mods){for (const mod of mods) this.resultTotal+=mod.value;},async roll(){}});
  await f.command(f.runner,"join",f.body,f.ap);
  const activity={id:"activate-program",program:weapon.id,target:foe.id};
  const attack=async(program=weapon.id)=>{
    await f.call(f.runner,"runActivity",f.net,{...activity,program});
    const exchange=f.run.session.exchange;
    assert.equal(exchange.attack,13);
    assert.match(exchange.attackBreakdown,/Flak [−-]3/);
    await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,exchange.messageId,false);
    return game.messages.get(exchange.messageId);
  };
  const blocked=await attack();
  assert.equal(programs[1].system.isRezzed,false);
  assert.match(blocked.content,/Shield stopped the brain damage/);
  assert.equal(target.system.derivedStats.hp.value,20);
  assert.deepEqual(Object.values(flag(f.combat,ns+"shieldHits")).map(hit=>hit.messageId),[blocked.id]);
  const remaining=f.remaining;
  await assert.rejects(f.call(f.runner,"runActivity",f.net,activity),/already been activated this round/);
  // The GM still rejects a direct request when the row moves to a different initiative slot.
  f.combat.turn=1;
  await assert.rejects(f.call(f.runner,"sendCommand",{sceneId:f.net.id,action:"act",runId:f.run.id,
    turnKey:"fight/1/1/runnerRow",activity}),/already been activated this round/);
  f.combat.turn=0;
  assert.equal(f.remaining,remaining);
  programs[1].system.isRezzed=true;
  const resolved=await attack(secondCopy.id);
  assert.equal(flag(resolved,ns+"pendingDamage").specs[0].reduction,4);
  await f.call(f.gm,"netDamageAction",f.net,f.run.id,resolved.id,true);
  await f.call(f.gm,"netDamageAction",f.net,f.run.id,resolved.id,false);
  assert.equal(target.system.derivedStats.hp.value,17);
  assert.equal(target.system.stats.hp,undefined);
  f.combat.nextTurn();f.combat.nextTurn();
  await f.call(f.runner,"runActivity",f.net,activity);
  assert.deepEqual(flag(f.row,ns+"actions").programs,[weapon.id]);
});

test("DeckKRASH respects KRASH Barrier and ejects only the unprotected defender on Apply",async t=>{
  const f=await fixture(t);
  const ns="flags.pneuma-nettools.";
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,ns+"runMap",{entryId:"a",rooms:[{id:"a",x:100,y:100,bounds:[0,0,500,500]}]});
  game.messages=new Collection();
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{
    const card={...data,id:"card"+game.messages.size,author:f.gm,update:documentUpdate};
    game.messages.set(card.id,card);return card;
  }};
  globalThis.document={createElement:()=>({textContent:"",children:[],append(...nodes){this.children.push(...nodes);},setAttribute(){},
    get outerHTML(){return "<p>"+this.textContent+this.children.map(child=>child.outerHTML ?? "").join("")+"</p>";}})};
  const krash={name:"DeckKRASH",id:"krash",system:{class:"antipersonnelattacker",atk:0}};
  const deck=f.actor.getEquippedCyberdeck();
  deck.getInstalledItems=type=>type==="program" ? [krash] : [];
  deck.createRoll=()=>({resultTotal:16,async roll(){}});
  let protectedDeck=true;
  const actor={items:f.actor.items,id:"solo",uuid:"Actor.solo",type:"character",system:f.actor.system,
    testUserPermission:user=>user.isGM || user.id==="solo",
    getEquippedCyberdeck:()=>({getInstalledItems:type=>protectedDeck && type==="hardware" ? [{name:"KRASH Barrier"}] : [],
      createRoll:()=>({resultTotal:5,async roll(){}})})};
  game.actors.set(actor.id,actor);
  const body={...f.body,id:"solo",uuid:"Scene.meat.Token.solo",name:"Second runner",actorId:actor.id,actor};
  f.meat.tokens.set(body.id,body);
  f.ap.flags["pneuma-nettools"].discovery.public=true;
  game.settings={get:(_module,key)=>key==="programs" ? [{name:"DeckKRASH",description:""}] : []};
  await f.command(f.runner,"join",f.body,f.ap);
  f.combat.nextTurn();
  await f.command(f.solo,"join",body,f.ap);
  const defender=f.call(f.solo,"runFor",f.net);
  f.combat.nextTurn();
  const attack=async()=>{
    await f.call(f.runner,"runActivity",f.net,{id:"activate-program",program:"krash",target:defender.avatarId});
    const id=f.run.session.exchange.messageId;
    await f.call(f.gm,"respondToNetAttack",f.net,f.run.id,id,false);
    assert.ok(f.net.tokens.has(defender.avatarId));
    await f.call(f.gm,"netDamageAction",f.net,f.run.id,id,false);
  };
  await attack();
  assert.ok(f.net.tokens.has(defender.avatarId));
  protectedDeck=false;
  f.combat.nextTurn();f.combat.nextTurn();
  await attack();
  assert.equal(f.net.tokens.has(defender.avatarId),false);
  assert.equal(f.run.userId,f.runner.id);
});

test("GM work with shared resources is serialized while an unrelated scene can run",async t=>{
  const f=await fixture(t), hold=Promise.withResolvers(), started=Promise.withResolvers(), events=[];
  const enqueue=(keys,fn)=>f.call(f.gm,"onGMQueue",fn,keys);
  const rebuild=enqueue(["Scene.A","Item.arch"],async()=>{started.resolve();await hold.promise;events.push("rebuild");});
  await started.promise;
  const same=enqueue(["Scene.B","Item.arch"],async()=>{events.push("shared");});
  await enqueue(["Scene.C"],async()=>{events.push("independent");});
  assert.deepEqual(events,["independent"]);
  hold.resolve();
  await Promise.all([rebuild,same]);
  assert.deepEqual(events,["independent","rebuild","shared"]);
});

test("replayed player requests share in-flight work and receive another reply after completion",async t=>{
  const f=await fixture(t);
  let executions=0;
  const hold=Promise.withResolvers();
  await f.call(f.gm,"registerCommands",async()=>{executions++;await hold.promise;});
  const payload={id:"retry-id",action:"act",sceneId:f.net.id};
  const emit=()=>f.emit(f.runner,{flags:{"pneuma-nettools":{request:JSON.stringify(payload)}}},f.runner);
  emit();emit();
  hold.resolve();
  await f.call(f.gm,"onGMQueue",async()=>{});
  emit();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(executions,1);
  const replies=f.log.flatMap(entry=>{const data=flag(entry.changes,"flags.pneuma-nettools.reply");return data?[JSON.parse(data)]:[];}).filter(reply=>reply.id===payload.id);
  assert.equal(replies.length,3);
  assert.equal(new Set(replies.map(reply=>reply.attempt)).size,3);
});

test("Create NetArch returns the new architecture UUID to a second GM",async t=>{
  const f=await fixture(t);
  f.solo.isGM=true;
  await f.call(f.gm,"registerCommands",async(command,user)=>{
    assert.equal(user,f.solo);
    assert.equal(command.action,"createHere");
    assert.equal(command.sceneId,f.meat.id);
    assert.equal(command.netArchName,"Security Vault");
    return "Item.created";
  });
  assert.equal(await f.call(f.solo,"createNetArch",f.meat,"Security Vault"),"Item.created");
});

test("off-canvas AP visibility accounts for one-way, proximity, reverse proximity and limited walls",async t=>{
  const f=await fixture(t,false);
  const {entryOptions}=await import("../dist/scripts/access.js");
  const blocked=()=>entryOptions(f.body,f.runner)[0]?.blockedSight;
  CONST.WALL_SENSE_TYPES.PROXIMITY=30;CONST.WALL_SENSE_TYPES.DISTANCE=40;
  foundry.canvas={geometry:{edges:{Edge:class {constructor(a){this.a=a;}orientPoint(origin){return origin.x<this.a.x ? 1 : 2;}}}}};
  foundry.utils.closestPointToSegment=(point,a)=>({x:a.x,y:point.y});
  const wall={id:"a",c:[200,100,200,230],sight:20,dir:1,move:0};
  f.meat.walls.set(wall.id,wall);
  assert.equal(blocked(),true);
  wall.dir=2;assert.equal(blocked(),false);
  wall.dir=0;wall.threshold={sight:2};wall.sight=30;assert.equal(blocked(),false);
  wall.threshold.sight=0.5;assert.equal(blocked(),true);
  wall.sight=40;assert.equal(blocked(),false);
  wall.threshold.sight=2;assert.equal(blocked(),true);
  wall.sight=10;assert.equal(blocked(),false);
  f.meat.walls.set("b",{...wall,c:[230,100,230,230]});assert.equal(blocked(),true);
});

test("a client retry after a lost GM reply reuses the original request ID",async t=>{
  const f=await fixture(t);
  let executes=0,expire;
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  await f.call(f.gm,"registerCommands",async()=>{executes++;started.resolve();await hold.promise;});
  const command={sceneId:f.net.id,action:"act",activity:{id:"cloak"}};
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,"setTimeout",(fn,delay,...args)=>{
    if (delay===15000) {expire=fn;return undefined;}
    return timer(fn,delay,...args);
  });
  const first=f.call(f.runner,"sendCommand",command);
  await started.promise;
  expire();
  await assert.rejects(first,/GM did not reply/);
  const second=f.call(f.runner,"sendCommand",command);
  hold.resolve();
  await second;
  const requests=f.log.flatMap(row=>{const raw=flag(row.changes,"flags.pneuma-nettools.request");return raw?[JSON.parse(raw)]:[];});
  assert.equal(requests.length,2);
  assert.equal(requests[0].id,requests[1].id);
  assert.equal(executes,1);
});

test("NET floor transitions share turn and pending-attack rules across menu, waypoints and position updates",async t=>{
  const f=await fixture(t);
  f.net.tiles.clear();
  delete f.net.flags["pneuma-nettools"].obstacle;
  write(f.net,"flags.pneuma-nettools.runMap",{entryId:"a",rooms:[
    {id:"a",parentId:null,x:100,y:100,bounds:[100,100,300,400]},
    {id:"b",parentId:"a",x:300,y:100,bounds:[300,100,500,400]}]});
  await f.call(f.gm,"registerNetMovementRestriction");
  await f.command(f.runner,"join",f.body,f.ap);
  const avatar=f.net.tokens.get(f.run.avatarId);
  const drag=(x,waypoints=[])=>f.emitLocal(f.runner,"preMoveToken",avatar,{
    origin:{x:100,y:100},destination:{x,y:100},pending:{waypoints:waypoints.map(x=>({x,y:100}))}});
  const step=x=>f.emitLocal(f.runner,"preUpdateToken",avatar,{x});
  const menu=()=>f.call(f.runner,"runActivity",f.net,{id:"move",target:"b"});
  f.combat.nextTurn();
  const verifyBlocked=async reason=>{
    assert.equal(drag(300),false);
    assert.equal(drag(100,[300]),false);
    assert.equal(step(300),false);
    await assert.rejects(menu(),reason);
    assert.equal(drag(200),undefined);
    assert.equal(step(200),undefined);
  };
  await verifyBlocked(/runner's turn/);
  f.combat.nextTurn();
  const member=f.net.flags["pneuma-nettools"].run.members[0];
  member.session={...member.session,exchange:{messageId:"ordinary-attack"}};
  await verifyBlocked(/pending NET attack/);
  member.session.exchange=null;
  f.actor.effects=[{disabled:false,flags:{"pneuma-nettools":{netEffect:{restrictMovement:true}}}}];
  await verifyBlocked(/blocks movement deeper/);
  assert.equal(f.emitLocal(f.gm,"preUpdateToken",avatar,{x:300}),false);
  f.actor.effects=[];
  assert.equal(drag(300),undefined);
  assert.equal(step(300),undefined);
  await menu();
  assert.equal(avatar.x,300);
  await f.call(f.gm,"runActivity",f.net,{id:"move",target:"a"},f.run.id);
  assert.equal(avatar.x,100);
});

test('late response followed by fresh identical action',async t=>{
 const f=await fixture(t);
 let n=0,expire;
 const gate=Promise.withResolvers(), started=Promise.withResolvers();
 await f.call(f.gm,'registerCommands',async()=>{n++;started.resolve();await gate.promise});
 const orig=globalThis.setTimeout;
 t.mock.method(globalThis,'setTimeout',(fn,d,...args)=>{if(d===15000){expire=fn;return;}return orig(fn,d,...args)});
 const cmd={sceneId:f.net.id,action:'act',activity:{id:'zap',target:'x'}};
 const first=f.call(f.runner,'sendCommand',cmd);await started.promise;expire();await assert.rejects(first);
 gate.resolve();await new Promise(r=>setImmediate(r));
 await f.call(f.runner,'sendCommand',cmd);
 assert.equal(n,2);
});
test('cost of combat end no decks and unrelated encounters',async t=>{
 const f=await fixture(t);const {registerRecovery}=await import('../dist/scripts/deck-recovery.js');as(f.gm,()=>registerRecovery());
 let itemReads=0,tokenReads=0;
 const actors=Array.from({length:2000},()=>({get items(){itemReads++;return Array(40).fill({type:'weapon'})}}));
 game.actors=actors.slice(0,1000);
 f.meat.tokens=actors.slice(1000).map(actor=>({get actor(){tokenReads++;return actor}}));
 f.emitLocal(f.gm,"ready");
 itemReads=tokenReads=0;
 await f.emitNetHook('deleteCombat',{id:'other',combatants:[]});await new Promise(r=>setImmediate(r));
 assert.equal(itemReads,0);
 assert.equal(tokenReads,0);
});
test("stale turn during Backdoor spend",async t=>{
 const f=await fixture(t);await f.command(f.runner,'join',f.body,f.ap);
 f.row.update=async function(changes){documentUpdate.call(this,changes);f.combat.nextTurn()};
 await assert.rejects(f.command(f.runner,'backdoor'),/turn changed/);
 assert.equal(f.run.opened,false);
});
test('deleted AP',async t=>{
 const f=await fixture(t);
 globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>({})};
 await f.command(f.runner,'join',f.body,f.ap);
 f.meat.tokens.delete(f.ap.id);await f.emitNetHook('deleteToken',f.ap);
 f.body.x=2000; await f.emitNetHook('updateToken',f.body,{x:2000});
 assert.equal(f.run,null);
});
test('uncommitted spend',async t=>{
 const f=await fixture(t);await f.command(f.runner,'join',f.body,f.ap);
 const initial=f.remaining; f.row.update=async()=>undefined;
 await assert.rejects(f.command(f.runner,'backdoor'),/did not save/);
 assert.equal(f.remaining,initial);
 assert.equal(f.run.opened,false);
});
test('overlapping private reveals',async t=>{
 const f=await fixture(t);
 const {applyAPControls}=await import('../dist/scripts/netarch/actions.js');
 foundry.utils.objectsEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 f.meat.documentName='Scene';f.meat.updateEmbeddedDocuments=async(kind,patches)=>{
 await new Promise(r=>setImmediate(r));for(const {_id,...patch} of patches)documentUpdate.call(f.meat.tokens.get(_id),patch)};
 const soloBody={...f.body,uuid:'Scene.meat.Token.solo',actor:{testUserPermission:user=>user.id==='solo'}};
 delete f.ap.flags['pneuma-nettools'].discovery;
 const reveal=runner=>as(f.gm,()=>applyAPControls([f.ap],{reveal:'runner'},{runner}));
 assert.deepEqual(await Promise.all([reveal(f.body),reveal(soloBody)]),[1,1]);
 assert.deepEqual(f.ap.flags['pneuma-nettools'].discovery.users.sort(),['runner','solo']);
});
test('postcommit failed stealth clear',async t=>{
 const f=await controlFixture(t); const permissions=linkedDevice(f);
 f.actor.getEquippedCyberdeck().createRoll=()=>({resultTotal:11,async roll(){}});
 await f.command(f.runner,'join',f.body,f.ap);
 const avatar=f.net.tokens.get(f.run.avatarId);write(avatar,'flags.pneuma-nettools.stealthUserId',f.runner.id);
 t.mock.method(console,"error",()=>{});
 avatar.update=async()=>{throw Error('failed stealth clear')};
 const before=f.remaining;
 await f.call(f.runner,'runActivity',f.net,{id:'control',target:'node'});
 assert.equal(permissions.runner,3);
 assert.equal(f.remaining,before-1);
 assert.equal(f.run.session.nodeControls[0].owner,f.run.id);
});

test("Jack In rechecks range after creating the avatar",async t=>{
  const f=await fixture(t);
  const create=f.net.createEmbeddedDocuments;
  f.net.createEmbeddedDocuments=async function(...args) {
    const result=await create.apply(this,args);
    f.body.x=3000;
    return result;
  };
  await assert.rejects(f.command(f.runner,"join",f.body,f.ap),/range/);
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.size,0);
  assert.equal(flag(f.body,"flags.pneuma-nettools.meatspaceBlind"),undefined);
});

test("scan cost stays bounded across movement, entry, editor and password lookups",async t=>{
  const f=await fixture(t);
  for(let i=2;i<250;i++)game.scenes.set('x'+i,scene('x'+i));
  f.call(f.gm,"registerRunIndex");
  f.emitLocal(f.gm,"ready");
  let reads=0;
  foundry.utils.getProperty=(doc,key)=>{
    if(key==="flags.pneuma-nettools.links") reads++;
    return flag(doc,key);
  };
  for(let i=0;i<100;i++) f.emitLocal(f.gm,"updateToken",f.body,{x:i});
  assert.equal(reads,0);
  const {entryOptions}=await import("../dist/scripts/access.js");
  assert.equal(entryOptions(f.body,f.runner).length,1);
  assert.equal(reads,250);
  delete f.net.flags["pneuma-nettools"].links;
  reads=0;
  const {architectureScenes}=await import("../dist/scripts/architecture-scene.js");
  architectureScenes(f.arch);
  assert.equal(reads,250);
  const {DEFAULT_OBJECTS,objectCatalog}=await import("../dist/scripts/architecture-catalog.js");
  const {floorPasswords}=await import("../dist/scripts/net-session.js");
  const iceEntries=DEFAULT_OBJECTS.filter(e=>e.id.startsWith("ice-"));
  const actors=Array.from({length:1000-iceEntries.length},()=>({type:"npc"}));
  for(const {id} of iceEntries)
    actors.push({uuid:"Actor."+id,type:"blackIce",flags:{"pneuma-nettools":{bundledActor:id}}});
  let visits=0;
  game.actors={*[Symbol.iterator](){for(const actor of actors){visits++;yield actor;}}};
  floorPasswords(f.net,"a",[]);
  assert.equal(visits,0);
  objectCatalog();
  assert.equal(visits,1000);
});

test("two architectures sharing combat roll once on GM recovery without reading chat history",async t=>{
  const f=await fixture(t);
  await f.command(f.runner,"join",f.body,f.ap);
  const other=scene("second");
  game.scenes.set(other.id,other);
  other.flags=structuredClone(f.net.flags);
  const member=flag(other,"flags.pneuma-nettools.run.members")[0];
  Object.assign(member,{id:"secondRun",userId:f.solo.id,combatantId:"soloRow"});
  f.combat.started=false;
  for(const row of f.combat.combatants) Object.assign(row,{isOwner:true,initiative:null});
  write(f.combat,"flags.pneuma-nettools.iceInitiativePending",f.net.id);
  const history=game.messages=new Collection(Array.from({length:9999},(_,i)=>({id:String(i)})));
  history.set("saved",{id:"saved",author:f.runner,flags:{"pneuma-nettools":{initiativeRequest:f.combat.id,initiativeRun:f.run.id}}});
  let visits=0;
  history.values=function*(){for(const card of Map.prototype.values.call(this)){visits++;yield card;}};
  const rolled=[];
  f.combat.rollInitiative=async ids=>{
    rolled.push(...ids);
    for(const id of ids)f.combat.combatants.get(id).initiative=11;
  };
  f.combat.combatants.set("unrelated",{id:"unrelated",initiative:null});
  f.call(f.gm,"registerBlackICE");
  f.emitLocal(f.runner,"ready");
  assert.equal(rolled.length,0);
  f.emitLocal(f.gm,"ready");
  f.emitLocal(f.gm,"updateCombat",f.combat,{turn:0});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(rolled.sort(),[f.row.id,"soloRow"].sort());
  assert.equal(visits,0);
  assert.equal(f.combat.started,false);
});
test("sharing a device grant across architectures restores it on final release",async t=>{
  const f=await controlFixture(t);
  const permissions=linkedDevice(f);
  await f.command(f.runner,"join",f.body,f.ap);
  const other=scene("other");
  other.flags=structuredClone(f.net.flags);
  const second=flag(other,"flags.pneuma-nettools.run.members")[0];
  Object.assign(second,{id:"second",bodyUuid:"Scene.meat.Token.second"});
  game.scenes.set(other.id,other);
  const {preparePlayerControl,saveControls}=await import("../dist/scripts/control-ownership.js");
  async function change(net,claim){
    const party=flag(net,"flags.pneuma-nettools.run");
    const before=party.shared?.nodeControls ?? [];
    const after=claim ? [{id:"node",...await preparePlayerControl(net,party.members[0],f.device.uuid,before)}] : [];
    await saveControls(before,after,async()=>{party.shared={nodeControls:after};},net);
  }
  await as(f.gm,async()=>{
    await change(f.net,true);
    await change(other,true);
    await change(f.net,false);
    assert.equal(permissions.runner,3);
    await change(other,false);
    assert.equal(permissions.runner,2);
  });
});
test("settings writes merge independent discovery edits and reject stale catalog saves",async t=>{
  const f=await fixture(t);
  const {saveDiscovery}=await import("../dist/scripts/pathfinder.js");
  const {saveSetting}=await import("../dist/scripts/gm-edits.js");
  const values={pathfinderDiscovery:[],programs:[]};
  game.settings={get:(_,key)=>values[key],set:async(_,key,value)=>{
    await new Promise(resolve=>setImmediate(resolve));
    values[key]=value;
  }};
  await as(f.gm,async()=>{
    await Promise.all(["a","b"].map(architectureUuid=>saveDiscovery({architectureUuid,journalPageUuid:"Page.1",dv:6})));
    assert.deepEqual(values.pathfinderDiscovery.map(row=>row.architectureUuid),["a","b"]);
    const a=saveSetting("programs",["A"],"[]"),b=saveSetting("programs",["B"],"[]");
    await a;
    await assert.rejects(b,/Another GM/);
    assert.deepEqual(values.programs,["A"]);
  });
});

test("scan cost for command-only User updates",async t=>{
 const f=await fixture(t);
 const {APPresentation}=await import('../dist/scripts/netarch/presentation.js');const ap=new APPresentation();
 let seen=0;
 const placeables=Array.from({length:500},(_,i)=>({get document(){seen++;return {id:String(i),flags:{}}}}));
 game.settings={get:()=> 'fog'};
 globalThis.canvas={ready:true,scene:{tokens:{has:()=>true}},tokens:{placeables},interface:{},app:{ticker:{add(){},remove(){}}},stage:{scale:{x:1}},perception:{update(){}}};
 let handler; Hooks.on=(name,fn)=>{if(name==="updateUser")handler=fn;}; ap.container={};as(f.gm,()=>ap.registerHooks());
 for(let i=0;i<20;i++){for(const key of ['request','reply']){
 handler(f.runner,{flags:{'pneuma-nettools':{[key]:'fake'}}});await Promise.resolve();
 }}
 assert.equal(seen,0);
});
test('scan cost per combat turn with no runs',async t=>{
 const f=await fixture(t); const {registerEntryCards}=await import('../dist/scripts/deck-actions.js'); const {registerRecovery}=await import('../dist/scripts/deck-recovery.js');const {registerVirusTurns}=await import('../dist/scripts/virus.js');
 let rows=0;const hooks=[];Hooks.on=(k,fn)=>{if(k==='updateCombat')hooks.push(fn)};
 const orig=foundry.utils.getProperty;foundry.utils.getProperty=(d,k)=>{if(k==='flags.pneuma-nettools.run')rows++;return orig(d,k)};
 for(let i=2;i<250;i++)game.scenes.set('x'+i,scene('x'+i));
 // Use the same module instance as the turn hooks.
 const index=await import('../dist/scripts/run-index.js');
 index.registerRunIndex();
 f.emitLocal(f.gm,"ready");
 rows=0;
 registerEntryCards();registerRecovery();registerVirusTurns();
 as(f.gm,()=>hooks.forEach(h=>h(f.combat,{turn:1})));
 await new Promise(r=>setImmediate(r));assert.equal(rows,0);
});

test("shared settings reject player requests and route a second GM through the active GM",async t=>{
  const f=await fixture(t);
  let saved=[];
  game.settings={get:()=>saved,set:async(_,key,rows)=>{
    assert.equal(game.user,f.gm);
    assert.equal(key,"pathfinderDiscovery");
    saved=rows;
  }};
  const request={action:"gmEdit",edit:{kind:"setting",key:"pathfinderDiscovery",uuid:"Item.a",
    value:[{architectureUuid:"Item.a",journalPageUuid:"Page.1",dv:8}]}};
  await assert.rejects(f.call(f.runner,"sendCommand",request),/Only a GM/);
  f.solo.isGM=true;
  await f.call(f.solo,"sendCommand",request);
  assert.deepEqual(saved,request.edit.value);
});

test("active run indexes add and remove body, AP and combat memberships",async t=>{
  const f=await fixture(t);
  f.call(f.gm,"registerRunIndex");
  f.emitLocal(f.gm,"ready");
  const check=expected=>{
    for (const uuid of [f.body.uuid,f.ap.uuid])
      assert.deepEqual([...f.call(f.gm,"tokenScenes",uuid)],expected);
    assert.deepEqual([...f.call(f.gm,"combatScenes",f.combat.id)],expected);
    assert.deepEqual([...f.call(f.gm,"activeScenes")],expected);
  };
  check([]);
  await f.command(f.runner,"join",f.body,f.ap);
  f.emitLocal(f.gm,"updateScene",f.net,{"flags.pneuma-nettools.run":f.run});
  check([f.net]);
  await f.command(f.runner,"out");
  f.emitLocal(f.gm,"updateScene",f.net,{flags:{"pneuma-nettools":{"-=run":null}}});
  check([]);
});

test("floor lookup tests nearby regions and rebuilds the index when the GM moves a floor",async t=>{
  const f=await fixture(t);
  const {roomAt,invalidateRooms}=await import("../dist/scripts/net-session.js");
  const rooms=Array.from({length:30},(_,i)=>({id:String(i),regionId:String(i)}));
  let checks=0;
  f.net.regions=new Collection(rooms.map(({id},i)=>({
    id,bounds:{left:1000*i,right:1000*i+200,top:0,bottom:200},
    testPoint({x,elevation}) {checks++;return x>=this.bounds.left && x<this.bounds.right && elevation===1;}
  })));
  write(f.net,"flags.pneuma-nettools.runMap",{rooms});
  assert.equal(roomAt(f.net,29001,20,1).id,"29");
  assert.equal(checks,1);
  assert.equal(roomAt(f.net,29001,20,0),undefined);
  Object.assign(f.net.regions.get("29").bounds,{left:-4000,right:-3800});
  invalidateRooms(f.net);
  assert.equal(roomAt(f.net,-3990,20,1).id,"29");
  assert.equal(roomAt(f.net,29001,20,1),undefined);
});

test("Jack In notices movement during final membership persistence",async t=>{
  const f=await fixture(t);
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>({})};
  const update=f.net.update;
  f.net.update=function(changes) {
    if ("flags.pneuma-nettools.run" in changes) f.body.x=3000;
    return update.call(this,changes);
  };
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.run,null);
  assert.equal(f.net.tokens.size,0);
  assert.equal(flag(f.body,"flags.pneuma-nettools.meatspaceBlind"),undefined);
});

test("Direct requires the runner's own turn and a live target",async t=>{
 const f=await fixture(t);
 await f.command(f.runner,"join",f.body,f.ap);
 const item={id:"ice",name:"Black ICE",system:{class:"blackice",isRezzed:true}};
 assert.equal(await f.call(f.gm,"canDirectIce",f.net,f.run,item),true);
 const choice=await f.call(f.gm,"directIceTarget",f.net,f.run,item,"missing");
 assert.match(choice.error,/another runner/);
 f.combat.nextTurn();
 assert.equal(await f.call(f.gm,"canDirectIce",f.net,f.run,item),false);
});

test("QuickHacks share the live runner ledger, including turn checks and exhaustion",async t=>{
  const f=await fixture(t);
  const state=()=>f.call(f.runner,"getQuickhackAction",f.body);
  assert.equal(state(),undefined);
  await f.command(f.runner,"join",f.body,f.ap);
  const {key,reason}=state();
  assert.equal(reason,undefined);
  assert.equal(f.remaining,2);
  assert.match(f.call(f.solo,"getQuickhackAction",f.body).reason,/connected runner/);
  const use=()=>f.call(f.runner,"spendQuickhackAction",f.body,key);
  await use();
  assert.equal(f.remaining,1);
  await use();
  assert.equal(f.remaining,0);
  assert.match(state().reason,/No NET Actions/);
  await assert.rejects(use(),/No NET Actions/);
  f.combat.nextTurn();
  assert.match(state().reason,/waiting/i);
  f.combat.nextTurn();
  await assert.rejects(use(),/changed/);
  assert.equal(f.remaining,3);
  await f.call(f.gm,"spendQuickhackAction",f.body,state().key);
  assert.equal(f.remaining,2);
});

test("out-of-combat NET connections do not charge QuickHacks",async t=>{
  const f=await fixture(t,false);
  await f.command(f.runner,"join",f.body,f.ap);
  assert.equal(f.call(f.runner,"getQuickhackAction",f.body),undefined);
});
