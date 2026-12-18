import {test} from "node:test";
import assert from "node:assert/strict";
import {gear,gearCatalog,protectedExit,brainMultiplier,connectionRange,deckHardened} from "../dist/scripts/deck-gear.js";
import {opening,swapPrograms} from "../dist/scripts/deck-actions.js";
import {saveDestroyed,finishGear,registerRecovery,queueArmor,sequenceArmor,preventRandom} from "../dist/scripts/deck-recovery.js";
import {deckSpeed,iceProfileForDeck,rewardDestruction} from "../dist/scripts/deck-ice.js";
import {onGMQueue} from "../dist/scripts/run-channel.js";

const id="pneuma-nettools";
const getProperty=(o,k)=>k.split(".").reduce((a,b)=>a?.[b],o);
function setProperty(o,k,v){
  const parts=k.split("."),key=parts.pop();
  for(const part of parts)o=o[part]??={};
  if(key.startsWith("-="))delete o[key.slice(2)];
  else o[key]=v;
}
async function update(data){for(const [key,value] of Object.entries(data))setProperty(this,key,value);}
const list=(...items)=>Object.assign(items,{get(key){return this.find(i=>i.id===key)},has(key){return !!this.get(key)}});
function fixture(name,...upgrades){
  globalThis.foundry={utils:{getProperty,setProperty,deepClone:structuredClone}};
  globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>({id:"chat"})};
  globalThis.document={createElement:()=>({})};
  const hooks={};
  globalThis.Hooks={on:(name,fn)=>hooks[name]=fn};
  const hardware=upgrades.map((name,i)=>({id:"h"+i,type:"itemUpgrade",name}));
  const programs=[];
  const deck={id:"deck",type:"cyberdeck",name,update,
    getInstalledItems:type=>type==="program"?programs:type==="itemUpgrade"?hardware:[],
    async installItems(items){programs.push(...items);return true;}};
  const actor={uuid:"Actor.a",items:list(deck),getEquippedCyberdeck:()=>deck,
    async createEmbeddedDocuments(type,[data]){const item={...data,id:data._id,update};this.items.push(item);return [item];},
    async updateEmbeddedDocuments(type,updates){for(const changes of updates)await update.call(programs.find(p=>p.id===changes._id),changes);}};
  const body={uuid:"Scene.m.Token.b",actor,actorLink:true};
  const run={id:"r",bodyUuid:body.uuid,avatarId:"avatar",combatId:"fight",combatantId:"row",session:{used:{},programs:[]}};
  const scene={update,tokens:list(),flags:{[id]:{run:{members:[run]},links:{meatspaceSceneUuid:"Scene.m",architectureUuid:"Item.arch"}}}};
  const row={id:"row",token:body,actor};
  const combat={id:"fight",started:true,round:1,combatant:row,combatants:list(row)};
  const options={};
  globalThis.game={user:{isActiveGM:true},actors:list(actor),combats:list(combat),settings:{get:()=>options},
    scenes:list({uuid:"Scene.m",tokens:list(body)},scene)};
  function program(name,cls="defender"){
    const key="p"+programs.length;
    const item={name,id:key,uuid:"Item."+key,update,system:{class:cls,isRezzed:false,rez:{value:1,max:7}},
      toObject(){return {_id:key,name,system:structuredClone(this.system)}}};
    programs.push(item);return item;
  }
  return {actor,deck,options,programs,program,combat,hooks,scene,run,hardware};
}

test("all catalog effects resolve from native source IDs, toggles and numeric overrides",()=>{
  const {deck,actor,options,hardware}=fixture("custom","renamed");
  for(const [tab,entries] of Object.entries(gearCatalog))for(const [key,[source,,,value]] of Object.entries(entries)){
    const item=tab==="decks"?deck:hardware[0];
    item._stats={compendiumSource:"Compendium.Item."+source};
    assert.equal(gear(actor,key),value??1,key);
    options[key]={enabled:false};
    assert.equal(gear(actor,key),0);
  }
  options.range={enabled:true,value:12};
  hardware[0].name="Range Upgrade";
  assert.equal(connectionRange(actor),12);
});
test("deck range, damage, exit protection and EMP hardening use the equipped deck",()=>{
  const {deck,actor,hardware}=fixture("Kirama Training Deck","Range Upgrade","Hardened Circuitry");
  assert.equal(connectionRange(actor),2);
  assert.equal(brainMultiplier(actor),2);
  deck.name="MicroMate";
  assert.equal(brainMultiplier(actor),2);
  assert.equal(connectionRange(actor),8);
  assert.equal(protectedExit(actor),false);
  for(const name of ["Kirama Entry Deck","Kirama Advanced Deck"]){deck.name=name;assert.equal(protectedExit(actor),true);}
  assert.equal(deckHardened(deck),true);
  hardware.length=0;
  assert.equal(deckHardened(deck),false);
});
test("entry bonuses offer only eligible inactive copies",()=>{
  const {deck,actor,program}=fixture("Microtech Scout");
  assert.equal(opening(actor).label,"Free Pathfinder");
  deck.name="Microtech Warrior";
  assert.equal(opening(actor),undefined);
  const armor=program("Armor");
  assert.equal(opening(actor).items[0],armor);
  armor.system.isRezzed=true;
  assert.equal(opening(actor),undefined);
  deck.name="Kestrel 2";
  for(let i=0;i<3;i++)program("Speedy Gonzalvez","booster");
  assert.equal(opening(actor).max,2);
});
test("Smithy exchanges Sword and Banhammer together, preserving identity",async()=>{
  const {actor,program}=fixture("deck","Smithy");
  const sword=program("Sword"),hammer=program("Banhammer"),armor=program("Armor");
  await swapPrograms(actor);
  assert.equal(sword.name,"Banhammer");
  assert.equal(hammer.system.damage.blackIce,"3d6");
  assert.equal(armor.name,"Armor");
  await swapPrograms(actor);
  assert.equal(sword.name,"Sword");
});
test("Backup Drive restores ordinary programs once on combat deletion after unsafe jack-out",async()=>{
  const {actor,deck,run,program,programs,combat,hooks}=fixture("deck","Backup Drive");
  registerRecovery();
  await saveDestroyed(actor,program("Armor"));
  await saveDestroyed(actor,program("Wisp","blackice"));
  programs.length=0;
  await finishGear(actor,run,false);
  assert.equal(programs.length,0);
  for(let i=0;i<2;i++){hooks.deleteCombat(combat);await onGMQueue(async()=>{});}
  assert.equal(programs.length,1);
  assert.equal(programs[0].name,"Armor");
  assert.equal(programs[0].system.rez.value,7);
  assert.equal(deck.flags[id].recovery.length,0);
});
test("removing Backup Drive invalidates its saved programs",async()=>{
  const {actor,deck,program,hardware,programs,combat,hooks}=fixture("deck","Backup Drive");
  registerRecovery();
  await saveDestroyed(actor,program("Armor"));
  programs.length=hardware.length=0;
  hooks.updateItem(deck,{system:{installedItems:{list:[]}}});
  await onGMQueue(async()=>{});
  hardware.push({name:"Backup Drive",id:"h0"});
  hooks.deleteCombat(combat);
  await onGMQueue(async()=>{});
  assert.equal(programs.length,0);
});
test("Phoenix restores on safe exit only and Snaketrap resets each run",async()=>{
  for(const safe of [false,true]){
    const {actor,run,program,programs}=fixture("Phoenix","Snaketrap");
    assert.equal(await preventRandom(actor),true);
    assert.equal(await preventRandom(actor),false);
    await saveDestroyed(actor,program("Sword"));
    programs.length=0;
    await finishGear(actor,run,safe);
    assert.equal(programs.length,Number(safe));
    run.id="next";
    assert.equal(await preventRandom(actor),true);
  }
});
test("Defense Sequencer waits until next turn and marks replacement used",async()=>{
  const {actor,program,combat,scene}=fixture("deck","Defense Sequencer");
  const first=program("Armor"),second=program("Armor");
  await queueArmor(actor,first);
  await sequenceArmor(combat);
  assert.equal(second.system.isRezzed,false);
  combat.round++;
  await sequenceArmor(combat);
  assert.equal(second.system.isRezzed,true);
  assert.equal(scene.flags[id].run.members[0].session.used[second.id],1);
});
test("ICE effects require a matching active program and owner, with per-run growth",async()=>{
  const {scene,program,run}=fixture("deck","Bushido Accelerator","Bushido Accelerator","Aerie","Swamp Mist","Feline Instinct","Hangry Hangry Dragon");
  const item=program("Killer","blackice"),native="cyberpunk-red-core";
  item.system.isRezzed=true;
  item.flags={[native]:{biTokenId:"ice"}};
  const token={id:"ice",parent:scene,actor:{update,system:{stats:{rez:{value:1,max:8}}}},
    flags:{[native]:{sourceCyberdeckId:"deck",netrunnerTokenId:"avatar",programUUID:item.uuid}}};
  const base={damage:"1d6",effects:[{kind:"program",target:"defender",action:"derez"}]};
  assert.equal(deckSpeed(token),4);
  item.name="Raven";
  assert.equal(iceProfileForDeck(token,base).effects[0].action,"destroy");
  item.name="Wisp";
  assert.equal(iceProfileForDeck(token,base).damage,"2d6");
  item.name="Sabertooth";
  await rewardDestruction(token);
  await rewardDestruction(token);
  assert.equal(iceProfileForDeck(token,base).damage,"1d6+2d6");
  run.id="later";
  assert.equal(iceProfileForDeck(token,base).damage,"1d6");
  item.name="Dragon";
  await rewardDestruction(token);
  assert.equal(item.system.rez.value,8);
  assert.equal(token.actor.system.stats.rez.value,8);
  item.name="Wisp";
  token.flags[native].sourceCyberdeckId="other";
  assert.equal(iceProfileForDeck(token,base),base);
});

test("active GM handoff rediscovers disconnected synthetic Backup Drives",async()=>{
  const {actor,deck,program,programs,combat,hooks}=fixture("deck","Backup Drive");
  registerRecovery();
  await saveDestroyed(actor,program("Armor"));
  programs.length=0;
  game.actors=list();
  game.scenes=list({tokens:list({actorLink:false,actor})});
  game.user.isActiveGM=false;
  hooks.userConnected({isGM:true});
  game.user.isActiveGM=true;
  hooks.userConnected({isGM:true});
  hooks.deleteCombat(combat);
  await onGMQueue(async()=>{});
  assert.equal(programs.length,1);
  assert.equal(deck.flags[id].recovery.length,0);
});
