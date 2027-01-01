import {combatScenes} from "./run-index.js";
import {avatarRoom,rootObject,tokenRoom} from "./net-session.js";
import {partyFor,runnersFor,type NetRun} from "./run-party.js";
import {MODULE_ID,onGMQueue,sceneResources} from "./run-channel.js";
import {netActionContent} from "./net-exchange.js";
import {interfaceRank} from "./net-stealth.js";
import {netCheck,netRollOptions,withNetLuck,type NetRollOptions,type NetRoll} from "./net-roll.js";
import {pendingIce} from "./black-ice.js";

export type VirusTask={
  root:string; name:string; required:number; completed:number; dv?:number; lastRound?:string;
};
const scope="flags."+MODULE_ID+".";
const prompts=new Set<string>();

export function atRoot(scene:Scene,run:NetRun,id?:string) {
  const token=id && scene.tokens.get(id);
  const room=avatarRoom(scene,run);
  return !!(token && !token.hidden && rootObject(token) && room && tokenRoom(scene,token)?.id===room.id);
}

export function roundKey(combat?:Combat) {
  return combat ? combat.id+"/"+combat.round : "world/"+Math.floor((game.time?.worldTime ?? 0)/3);
}

async function save(scene:Scene,run:NetRun,task:VirusTask,detail:string,roll?:NetRoll) {
  const done=task.completed>=task.required;
  const members=partyFor(scene)!.members.map(member=>{
    if (member.id!==run.id) return member;
    const copy={...member};
    if (done) delete copy.virus;
    else copy.virus=task;
    return copy;
  });
  const changes:Record<string,unknown>={[scope+"run.members"]:members};
  if (done) {
    const installed=foundry.utils.getProperty(scene,scope+"viruses") as unknown[]|undefined;
    changes[scope+"viruses"]=[...(installed ?? []),{...task,bodyUuid:run.bodyUuid,userId:run.userId,
      installedAt:game.time?.worldTime ?? 0,...(roll ? {check:roll.total} : {})}];
  }
  await scene.update(changes);
  const result=(detail ? detail+" " : "")+task.completed+"/"+task.required+(task.dv ? " successes." : " turns.")+(done ? " Virus installed." : "");
  const check=roll && task.dv ? {dv:task.dv,success:roll.total>task.dv} : undefined;
  const title="Virus — "+task.name;
  await ChatMessage.create({content:netActionContent(title,result,roll,[],[],roll?.breakdown,check),
    speaker:ChatMessage.getSpeaker({token:scene.tokens.get(run.avatarId)}),
    flags:{[MODULE_ID]:{space:"netspace",visual:{scene:scene.id!,source:run.avatarId,target:task.root,
      kind:done ? "virus" : "virus-progress",success:check?.success ?? true},header:{title,action:"Virus",defenderName:"Root",
      ...(check ? {defenseLabel:"DV "+check.dv} : {})}}}}).catch(console.error);
}

// Release the scene queue while the GM decides. The original player command
// gets an immediate reply even if the dialog stays open for several turns.
export function requestVirus(scene:Scene,run:NetRun,root:string,start:(current:NetRun,task:VirusTask)=>Promise<void>) {
  if (prompts.has(run.id)) throw Error("Waiting for the GM to configure the Virus.");
  prompts.add(run.id);
  const configure=async()=>{
    const result:unknown=await foundry.applications.api.DialogV2.wait({
      window:{title:"Virus — "+scene.tokens.get(run.avatarId)?.name},rejectClose:false,
      position:{width:450},
      content:'<div class="standard-form"><label>Virus name or effect<input name="name" value="Virus" maxlength="100" required></label>'+
        '<label>Installation<select name="mode"><option value="turns">Time in runner turns</option><option value="checks">Successful Interface checks</option></select></label>'+
        '<label>Turns or successes required<input type="number" min="1" step="1" name="required" value="2" required></label>'+
        '<label hidden>Interface DV<input type="number" name="dv" min="1" step="1" value="8" required disabled></label>'+
        '<p class="hint">Time costs one NET Action to start and counts this turn. Checks cost one NET Action per attempt, once per round. Progress pauses away from Root.</p></div>',
      render:(_event,dialog)=>{
        const mode=dialog.element.querySelector<HTMLSelectElement>('[name="mode"]')!;
        const dv=dialog.element.querySelector<HTMLInputElement>('[name="dv"]')!;
        mode.onchange=()=>{dv.closest("label")!.hidden=dv.disabled=mode.value!=="checks";};
      },
      buttons:[{action:"cancel",label:"Cancel"},{action:"configure",label:"Start Virus",default:true,
        callback:(_event,button)=>Object.fromEntries(new FormData(button.form ?? undefined))}],
    });
    if (!result || typeof result!=="object" || !("mode" in result)) return;
    const form=result as Record<string,unknown>;
    const required=Number(form.required),dv=Number(form.dv);
    const checks=form.mode==="checks";
    if (!Number.isSafeInteger(required) || required<1 || checks && (!Number.isSafeInteger(dv) || dv<1))
      throw Error("Use positive whole numbers for Virus requirements.");
    await onGMQueue(async()=>{
      const current=runnersFor(scene).find(member=>member.id===run.id);
      if (!current || current.exiting || current.virus) return;
      if (!atRoot(scene,current,root) || pendingIce(scene,current) || current.session?.exchange)
        throw Error("The runner must be at Root with no pending check. Request Virus again.");
      const task={root,name:String(form.name ?? "").trim() || "Virus",required,completed:0};
      if (checks) await save(scene,current,{...task,dv},"Beat Interface DV "+dv+" once per round.");
      else await start(current,task);
    },sceneResources(scene));
  };
  void configure().catch(error=>ui.notifications?.error(String(error.message ?? error))).finally(()=>prompts.delete(run.id));
}

export async function progressVirus(scene:Scene,run:NetRun,task:VirusTask,combat?:Combat,actor?:Actor,options?:NetRollOptions) {
  const lastRound=roundKey(combat);
  if (task.lastRound===lastRound) throw Error("Virus already attempted this round.");
  if (!task.dv) return save(scene,run,{...task,lastRound,completed:task.completed+1},"Installing at Root.");
  if (!actor) throw Error("The runner is unavailable.");
  const dv=task.dv;
  const input=netRollOptions(options);
  await withNetLuck(actor,input.luck,async()=>{
    const roll=await netCheck([{label:"Interface",value:interfaceRank(actor)}],input,undefined,"Virus");
    if (roundKey(combat)!==lastRound || combat && combat.combatant?.id!==run.combatantId)
      throw Error("The turn changed. Try again on your turn.");
    const success=roll.total>dv;
    await save(scene,run,{...task,lastRound,completed:task.completed+Number(success)},"",roll);
  });
}

export function registerVirusTurns() {
  function tick(combat?:Combat) {
    if (!game.user?.isActiveGM) return;
    const round=roundKey(combat);
    for (const scene of combatScenes(combat?.id ?? null)) for (const run of runnersFor(scene)) {
      if (!run.virus || run.virus.dv || run.exiting || run.combatId!==(combat?.id ?? null) ||
        combat && combat.combatant?.id!==run.combatantId || run.virus.lastRound===round) continue;
      void onGMQueue(async()=>{
        const current=runnersFor(scene).find(member=>member.id===run.id);
        const task=current?.virus;
        if (!current || current.exiting || !task || task.dv || task.lastRound===round || !atRoot(scene,current,task.root) ||
          roundKey(combat)!==round || combat && combat.combatant?.id!==current.combatantId) return;
        await progressVirus(scene,current,task,combat);
      },sceneResources(scene)).catch(console.error);
    }
  }
  Hooks.on("updateCombat",(combat,changes)=>{
    if (combat.started && ("round" in changes || "turn" in changes)) tick(combat);
  });
  Hooks.on("updateWorldTime",()=>tick());
}
