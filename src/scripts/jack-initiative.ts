import {MODULE_ID,sendCommand,type Command} from "./run-channel.js";
import {withNetLuck,type NativeCheckRoll} from "./net-roll.js";

type Modifier={source:string;value:number;isSituational?:boolean;onByDefault?:boolean};
type InitiativeRoll=NativeCheckRoll & {entityData?:{actor:string;token:string}};
type Entry=NonNullable<Command["initiative"]>;
const promptPath="flags."+MODULE_ID+".jackInitiative";
const pending=new WeakMap<Combatant,{id:string;userId:string;command:Command}>();
const prompting=new WeakSet<Combatant>();

// RED's combatant helper rolls immediately unless there is a situational effect.
// Prepare the same initiative roll but always let its owner choose mods and Luck.
async function initiativeDialog(actor:Actor) {
  const modulePath=(file:string)=>foundry.utils.getRoute("systems/cyberpunk-red-core/modules/"+file+".js");
  const [{CPRInitiative},{default:mods},{default:chat}]=await Promise.all([
    import(modulePath("rolls/cpr-rolls")),import(modulePath("rolls/cpr-modifiers")),import(modulePath("chat/cpr-chat")),
  ]);
  const ref=(actor as Actor & {getStat(key:string):number}).getStat("ref");
  const roll:InitiativeRoll=CPRInitiative.create(actor.name,"1d10",game.i18n!.localize("CPR.global.stats.ref"),ref);
  const active=(m:Modifier)=>!m.isSituational || m.onByDefault;
  const effects=mods.getAllModifiers(Array.from(actor.allApplicableEffects()));
  roll.addMod!(mods.getRelevantMods(effects.filter(active),"initiative"));
  const roles=actor.items.filter(item=>String(item.type)==="role") as (Item & {getRoleMods(key:string,all:boolean):Modifier[]})[];
  roll.addMod!(roles.flatMap(role=>role.getRoleMods("initiative",true)).filter(active));
  if (!await roll.handleRollDialog!({type:"pneuma-jack-initiative",ctrlKey:false,metaKey:false},actor)) return;
  return {roll,chat};
}

export function needsInitiative(combat:Combat,body:TokenDocument) {
  return combat.started && !foundry.utils.getProperty(combat,"flags."+MODULE_ID+".iceEncounter") &&
    !combat.combatants.some(row=>row.token?.uuid===body.uuid);
}

// Only the active GM issues an off-turn entry. An ordinary combatant (including
// a manually added one) cannot claim it by submitting a player-side flag.
export async function enlistBody(combat:Combat,body:TokenDocument,command:Command,controller:User,requester:User) {
  const entry=command.initiative!;
  if (!controller.active) throw Error("The runner's player needs to be online to roll initiative.");
  if (!needsInitiative(combat,body) || entry.combatId!==combat.id || !entry.id)
    throw Error("The encounter or runner changed. Try Jack In again.");
  const [row]=await combat.createEmbeddedDocuments("Combatant",[{actorId:body.actorId,sceneId:body.parent!.id,tokenId:body.id}]);
  if (!row?.id) throw Error("Could not add the runner to initiative.");
  pending.set(row,{id:entry.id,userId:controller.id!,command});
  // A GM can initiate Jack In on behalf of an online player. Only the GM may
  // request a dialog on another client, and the GM queue never waits on input.
  if (controller.id!==requester.id) {
    try { await controller.update({[promptPath]:JSON.stringify(command)}); }
    catch (error) { await cancelEntry(combat,row,entry,controller); throw error; }
  }
}

function authorized(row:Combatant,entry:Entry,user:User) {
  const request=pending.get(row);
  return request && request.id===entry.id && request.userId===user.id ? request.command : undefined;
}

export async function cancelEntry(combat:Combat,row:Combatant,entry:Entry,user:User) {
  if (!authorized(row,entry,user)) return;
  pending.delete(row);
  if (row.initiative==null) await combat.deleteEmbeddedDocuments("Combatant",[row.id!]);
}

export function acceptEntry(command:Command,user:User) {
  const entry=command.initiative!;
  const combat=game.combats?.get(entry.combatId);
  const row=entry.rowId && combat?.combatants.get(entry.rowId);
  if (!combat || !row) throw Error("The encounter changed. Try Jack In again.");
  const original=authorized(row,entry,user);
  if (!original || original.sceneId!==command.sceneId || original.action!==command.action ||
    original.bodyUuid!==command.bodyUuid || original.accessPointUuid!==command.accessPointUuid ||
    row.token?.uuid!==command.bodyUuid || !Number.isFinite(row.initiative))
    throw Error("This Jack In initiative request is no longer active.");
  // Consume the invitation even when a subsequent range or ownership check fails.
  pending.delete(row);
  return row;
}

export async function promptJackInitiative(command:Command) {
  const entry=command.initiative!;
  const combat=game.combats?.get(entry.combatId);
  const row=combat?.combatants.find(r=>r.token?.uuid===command.bodyUuid);
  const body=row?.token;
  const actor=body?.actor;
  if (!combat || !row?.id)
    throw Error("The runner is no longer available for initiative.");
  if (prompting.has(row)) return false as const;
  prompting.add(row);
  const finish=(phase:"finish"|"cancel")=>sendCommand({...command,initiative:{...entry,phase,rowId:row.id!}});
  try {
    if (!actor || !actor.testUserPermission(game.user!,"OWNER")) throw Error("Select a body token you own.");
    if (row.initiative==null) {
      const result=await initiativeDialog(actor);
      if (!result) return false as const;
      const {roll,chat}=result;
      if (!combat.active || !combat.started || combat.combatants.get(row.id)!==row || row.initiative!=null)
        throw Error("The encounter changed. Try Jack In again.");
      const luck=Number(roll.luck ?? 0);
      if (!Number.isSafeInteger(luck) || luck<0) throw Error("Invalid initiative Luck.");
      const stealthLuck=command.action==="joinStealth" ? command.rollOptions?.luck ?? 0 : 0;
      if (stealthLuck && luck+stealthLuck>Number(foundry.utils.getProperty(actor,"system.stats.luck.value")))
        throw Error("There is not enough Luck for both initiative and Stealth Jack In.");
      await withNetLuck(actor,luck,async()=>{
        await roll.roll();
        if (!Number.isFinite(roll.resultTotal)) throw Error("Invalid initiative roll.");
        if (!combat.active || !combat.started || combat.combatants.get(row.id!)!==row || row.initiative!=null)
          throw Error("The encounter changed. Try Jack In again.");
        await combat.setInitiative(row.id!,roll.resultTotal);
        if (row.initiative!==roll.resultTotal) throw Error("Initiative was not saved.");
      });
      roll.entityData={actor:actor.id!,token:body.id!};
      await chat.RenderRollCard(roll).catch(console.error);
    }
    await finish("finish");
  } finally {
    prompting.delete(row);
    if (row.initiative==null) await finish("cancel");
  }
}

export function registerJackInitiative(onJoin:(command:Command)=>Promise<void>) {
  Hooks.on("updateUser",(user,changes,_options,author)=>{
    if (user.id!==game.user?.id || author!==game.users?.activeGM?.id) return;
    const json=foundry.utils.getProperty(changes,promptPath);
    if (typeof json!=="string") return;
    let command:Command;
    try { command=JSON.parse(json); } catch { return; }
    if (command?.initiative?.phase!=="prepare" || (command.action!=="join" && command.action!=="joinStealth")) return;
    void promptJackInitiative(command).then(cancelled=>cancelled===false ? undefined : onJoin(command))
      .catch(error=>ui.notifications?.error(error.message));
  });
}
