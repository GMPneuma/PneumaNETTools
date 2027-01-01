import {cardDamage,revealNetContest} from "./net-damage.js";
import { MODULE_ID, type Command } from "./run-channel.js";
import type {NetDamageRoll, NetRoll, RollTerm} from "./net-roll.js";
import type {IceAttackProfile} from "./ice-attack-profile.js";

type CardAction={kind:"roll"|"apply"|"cancel"|"defend";label:string;sectionLabel?:string;run:(event:MouseEvent)=>Promise<void|false>};
type RollView={label:string;html:string};
type CardView={heading?:string;pending?:string;attack?:RollView;defense?:RollView;hit?:boolean;result?:string;effects?:string;damage?:string};
function combatCards() {
  const combat=game.modules?.get("pneuma-combattools") as {active?:boolean;api?:{opposedCards?:{
    version:number;render(view:CardView):string;mountActions(root:HTMLElement,actions:CardAction[]):void;
  }}}|undefined;
  const cards=combat?.active && combat.api?.opposedCards;
  return cards && cards.version===1 ? cards : undefined;
}

export interface NetExchange {
  messageId:string;
  speakerTokenId?:string;
  single?:boolean;
  automaticDefense?:boolean;
  attack:number;
  attackDice?:string[];
  rollerId?:string;
  attackBreakdown?:string;
  attackHTML?:string;
  activity:NonNullable<Command["activity"]>;
  turn:string;
  title:string;
  attacker:string;
  target:string;
  defense?:RollTerm;
  iceProfile?:IceAttackProfile;
  attackModifier?:number;
}

type ExchangeResult = {defense:number;defenseRoll?:NetRoll;defenseBreakdown?:string;defenseHTML?:string;outcomeBreakdown?:string;
  hit:boolean;detail?:string;applied?:boolean;damage?:NetDamageRoll[]} | "cancelled";

function section(kind:string,label:string) {
  const group=document.createElement("section");
  group.className="pneuma-resolution-section pneuma-resolution-"+kind+" pneuma-chat-section pneuma-chat-section-"+kind;
  group.setAttribute("data-pneuma-section",kind);
  group.setAttribute("aria-label",label);
  const heading=document.createElement("h4");
  heading.className="pneuma-resolution-label pneuma-resolution-"+kind+"-label";
  heading.textContent=label;
  const body=document.createElement("div");
  body.className="pneuma-resolution-body pneuma-resolution-"+kind+"-body";
  group.append(heading,body);
  return {group,body};
}

function netScore(label:string, roll:NetRoll, kind:"attack"|"evade", won?:boolean, scope:string=kind) {
  const {group,body}=section(kind,label);
  group.className+=kind==="attack" ? " pneuma-attack-result" : " pneuma-defense-result";
  if (won!==undefined) group.className+=won ? " pneuma-roll-winner" : " pneuma-roll-loser";
  renderScore(body,label,roll,scope);
  return group;
}

function hideRollFormulas(body:HTMLElement) {
  // Preserve the native roll markup for dice renderers and expandable details.
  for (const formula of body.querySelectorAll<HTMLElement>(".dice-formula")) formula.hidden=true;
  for (const heading of body.querySelectorAll(".rollcard-top")) {
    const text=document.createTreeWalker(heading,NodeFilter.SHOW_TEXT);
    for (let node=text.nextNode();node;node=text.nextNode()) {
      node.textContent=node.textContent?.replace(/\s*\(\s*\d*d\d+(?:red)?(?:\s*[+-]\s*\d+)*\s*\)/gi,"") ?? "";
    }
  }
}

function renderScore(body:HTMLElement,label:string,roll:NetRoll,scope:string) {
  let total:HTMLElement|null=null;
  if (roll.html) {
    body.innerHTML=roll.html;
    hideRollFormulas(body);
    // Scope CPR detail toggles to this roll in the combined chat message.
    for (const trigger of body.querySelectorAll("[data-visible-element]")) {
      const name=trigger.getAttribute("data-visible-element");
      if (!name) continue;
      const scoped="pnt-net-"+scope+"-"+name;
      for (const section of body.getElementsByClassName(name)) section.classList.add(scoped);
      trigger.setAttribute("data-visible-element",scoped);
    }
    body.querySelectorAll('[data-action="rollDamage"]').forEach(button=>button.remove());
    total=body.querySelector<HTMLElement>(".d10-number-div, .generic-number-div, .dice-total, .rollcard-total, .roll-total");
  } else {
    const card=document.createElement("div");
    card.className="rollcard";
    const top=document.createElement("div");
    top.className="rollcard-top";
    const block=document.createElement("div");
    block.className="cpr-block";
    block.textContent=label;
    top.append(block);
    const bottom=document.createElement("div");
    bottom.className="rollcard-bottom";
    const dice=document.createElement("div");
    dice.className="dice-roll";
    total=document.createElement("div");
    total.className="dice-total";
    total.textContent=String(roll.total);
    dice.append(total);
    bottom.append(dice);
    card.append(top,bottom);
    body.append(card);
  }
  total ??= body;
  total.title=roll.breakdown;
  total.setAttribute("tabindex","0");
  total.setAttribute("aria-label",roll.breakdown);
}

export function netDamageSection(rolls:readonly NetDamageRoll[]) {
  const group=document.createElement("div");
  group.className="pneuma-damage-result";
  const {group:damage,body}=section("damage-roll","Damage roll");
  for (const roll of rolls) {
    const card=document.createElement("div");
    card.className="rollcard";
    const top=document.createElement("div");
    top.className="rollcard-top";
    const heading=document.createElement("h4");
    heading.className="cpr-block pneuma-damage-label";
    heading.textContent=roll.label;
    top.append(heading);
    const bottom=document.createElement("div");
    bottom.className="rollcard-bottom";
    const diceBlock=document.createElement("div");
    diceBlock.className="cpr-block";
    let total:HTMLElement|null;
    if (roll.d6Faces?.length) {
      const grid=document.createElement("div");
      grid.className="d6-rollcard-data";
      const faces=document.createElement("div");
      faces.className="d6-dice-div";
      for (const value of roll.d6Faces) {
        const die=document.createElement("img");
        die.alt=String(value);
        die.src=foundry.utils.getRoute("systems/cyberpunk-red-core/icons/dice/black/d6_"+value+".svg");
        faces.append(die);
      }
      total=document.createElement("div");
      total.className="d6-number-div";
      total.textContent=String(roll.total);
      const details=document.createElement("div");
      details.className="d6-data-div";
      const math=document.createElement("small");
      math.className="d6-data-details hide";
      math.textContent=roll.breakdown;
      details.append(math);
      grid.append(faces,total,details);
      diceBlock.append(grid);
    } else if (roll.html) {
      diceBlock.innerHTML=roll.html;
      hideRollFormulas(diceBlock);
      total=diceBlock.querySelector(".dice-total");
    } else {
      const dice=document.createElement("div");
      dice.className="dice-roll";
      const formula=document.createElement("div");
      formula.className="dice-formula";
      formula.hidden=true;
      formula.textContent=roll.formula;
      total=document.createElement("div");
      total.className="dice-total";
      total.textContent=String(roll.total);
      dice.append(formula,total);
      diceBlock.append(dice);
    }
    total ??= diceBlock;
    total.title=roll.breakdown;
    total.setAttribute("tabindex","0");
    total.setAttribute("aria-label",roll.breakdown);
    bottom.append(diceBlock);
    card.append(top,bottom);
    body.append(card);
  }
  group.append(damage);
  return group;
}

export function exchangeContent(data:Omit<NetExchange,"messageId">, result?:ExchangeResult) {
  const root=document.createElement("div");
  root.className="pneuma-combat-message pneuma-resolution-card pnt-net-exchange";
  root.setAttribute("aria-label",data.title);
  const shared=combatCards();
  const view:CardView={};
  if (!data.attackHTML || typeof result!=="object") {
    const title=document.createElement("strong");
    title.className="pnt-card-title";
    title.textContent=data.title;
    if (shared) view.heading=title.outerHTML;
    else root.append(title);
  }
  const speed=data.activity.id==="ice-ambush";
  const stealth=data.activity.id==="ice-stealth";
  if (typeof result==="object" && data.activity.id!=="ice-exit") {
    const addRoll=(key:"attack"|"defense",label:string,roll:NetRoll,won:boolean)=>{
      const kind=key==="attack" ? "attack" : "evade";
      if (shared) {
        const body=document.createElement("div");
        renderScore(body,label,roll,kind);
        view[key]={label,html:body.innerHTML};
      } else root.append(netScore(label,roll,kind,won));
    };
    addRoll("attack",stealth ? "ICE Perception" : speed ? "ICE Speed" : "Attack",
      {total:data.attack,breakdown:data.attackBreakdown ?? String(data.attack),html:data.attackHTML},result.hit);
    if (!data.single) addRoll("defense",stealth ? "Runner Cloak" : speed ? data.defense?.label ?? "Runner Speed" : "Defense",
      {total:result.defense,breakdown:result.defenseBreakdown ?? String(result.defense),html:result.defenseHTML},!result.hit);
  }
  if (typeof result==="object") {
    const status=document.createElement("p");
    status.className="pneuma-combat-outcome";
    const summary=document.createElement("strong");
    summary.className="pneuma-result-summary "+(result.hit ? "pneuma-hit" : "pneuma-miss");
    summary.textContent=stealth ? (result.hit ? "Detected" : "Undetected") : data.activity.id==="slide" ? (result.hit ? "Escaped" : "Pursued") : result.hit ? "Hits" : "Misses";
    status.append(summary);
    const resolution=shared ? undefined : section("result","Result");
    if (resolution) {resolution.body.append(status); root.append(resolution.group);}
    else view.result=status.outerHTML;
    if (result.hit && result.damage?.length) {
      const damage=netDamageSection(result.damage);
      if (shared) view.damage=damage.outerHTML;
      else root.append(damage);
    }
    if (result.detail) {
      const detail=document.createElement("p");
      detail.textContent=result.detail;
      if (result.outcomeBreakdown) detail.title=result.outcomeBreakdown;
      if (result.applied) {
        if (shared) view.effects=detail.outerHTML;
        else {
          const receipt=section("effects","Effect");
          receipt.body.append(detail);
          root.append(receipt.group);
        }
      } else if (resolution) resolution.body.append(detail);
      else view.result+=detail.outerHTML;
    }
    view.hit=result.hit;
  } else {
    const status=document.createElement("p");
    status.className="pneuma-pending-status";
    status.textContent=result==="cancelled" ? "NET attack cancelled." : data.automaticDefense ? "Resolving Black ICE defense." :
      "Waiting for "+data.target+" to roll "+(stealth ? "Cloak" : speed ? "Speed" : "defense");
    if (shared) view.pending=status.outerHTML;
    else {
      const pending=section("pending","Pending attack");
      pending.body.append(status);
      root.append(pending.group);
    }
  }
  if (shared) root.innerHTML=shared.render(view);
  return root.outerHTML;
}

export function netActionContent(title:string,detail:string,roll?:NetRoll,opponents:NetRoll[]=[],
  damage:NetDamageRoll[]=[],breakdown?:string,check?:{dv:number;success:boolean}) {
  const card=document.createElement("div");
  card.className="pneuma-combat-message pneuma-resolution-card pnt-net-exchange";
  card.setAttribute("aria-label",title);
  if (roll) card.append(netScore(title,roll,"attack"));
  else {
    const heading=document.createElement("strong");
    heading.className="pnt-card-title";
    heading.textContent=title;
    card.append(heading);
  }
  for (const [index,opponent] of opponents.entries()) card.append(netScore("Watcher "+(index+1),opponent,"evade",undefined,"watcher-"+index));
  if (detail || check) {
    const result=section("result","Result");
    if (check) {
      const status=document.createElement("strong");
      status.className="pneuma-result-summary "+(check.success ? "pneuma-hit" : "pneuma-miss");
      status.textContent=check.success ? "Success" : "Failure";
      const outcome=document.createElement("p");
      outcome.className="pneuma-combat-outcome";
      const difficulty=document.createElement("span");
      difficulty.className="pnt-check-dv";
      difficulty.textContent=" (DV "+check.dv+")";
      outcome.append(status,difficulty);
      result.body.append(outcome);
    }
    if (breakdown) result.body.title=breakdown;
    if (detail) {
      const text=document.createElement("p");
      text.textContent=detail;
      result.body.append(text);
    }
    card.append(result.group);
  }
  if (damage.length) card.append(netDamageSection(damage));
  return card.outerHTML;
}

export async function openExchange(scene:Scene, runId:string, data:Omit<NetExchange,"messageId">, defender?:Actor, whisper?:string[]) {
  const ice=data.activity.id.startsWith("ice-");
  const speaker=scene.tokens.get(ice ? data.activity.target! : data.speakerTokenId ?? "");
  const subject=!ice && data.activity.target ? scene.tokens.get(data.activity.target) : undefined;
  const id=data.activity.id;
  const action=id==="ice-ambush" ? "Ambush" : id==="ice-stealth" ? "Detection" : id==="ice-attack" ? "Attack" : data.title;
  const defenseLabel=id==="ice-ambush" ? data.defense?.label ?? "Speed" : id==="ice-stealth" ? "Cloak" :
    data.defense?.label ?? (id==="ice-attack" ? "Defense" : undefined);
  const message=await ChatMessage.create({
    content:exchangeContent(data),
    speaker:{scene:scene.id,token:speaker?.id,actor:speaker?.actorId,alias:data.attacker+" → "+data.target},
    ...(whisper ? {whisper} : {}),
    flags:{[MODULE_ID]:{space:"netspace",header:{title:action,action,defenseLabel,attackerName:data.attacker,defenderName:data.target,
      ice:ice || data.automaticDefense,defender:subject?.uuid,defenderActor:defender?.uuid},exchange:{sceneId:scene.id,runId,defender: defender?.uuid ?? null,
      speed:data.activity.id==="ice-ambush",stealth:data.activity.id==="ice-stealth",automaticDefense:data.automaticDefense===true,
      ...(data.defense ? {defense:data.defense} : {})}}},
  } as ChatMessage.CreateData);
  if (!message?.id) throw Error("The opposed NET card could not be created.");
  return {...data,messageId:message.id};
}

/** Only committed results get a visual cue. No rolls or program details are needed by the renderer. */
export interface NetVisual {scene:string; source:string; target?:string; kind:string; success:boolean; brain?:boolean}
export async function finishExchange(data:NetExchange,result:ExchangeResult,visual?:NetVisual) {
  try {
    const message=game.messages?.get(data.messageId);
    if (!message) return;
    const staged=cardDamage(message);
    await message.update({
      ...(visual && result!=="cancelled" ? {["flags."+MODULE_ID+".visual"]:visual} : {}),
      content:exchangeContent(data,staged && typeof result==="object" ? {...result,applied:true} : result),["flags."+MODULE_ID+".-=exchange"]:null,["flags."+MODULE_ID+".-=pendingDamage"]:null,
    });
    if (cardDamage(message) || foundry.utils.getProperty(message,"flags."+MODULE_ID+".exchange")) throw Error("The NET card did not close.");
    if (!staged && typeof result==="object") revealNetContest(message,data,result.defenseRoll);
  } catch (error) {
    console.error(MODULE_ID,error);
    ui.notifications?.warn("The NET action finished but the chat card could not close. Check HP and REZ before continuing.");
  }
}

function scrollNetCard(card: HTMLElement, scroll: HTMLElement) {
  if (card === card.parentElement?.lastElementChild) {
    scroll.scrollTop = scroll.scrollHeight;
    return;
  }
  const bounds = card.getBoundingClientRect();
  const top = scroll.getBoundingClientRect().top + scroll.clientTop;
  const bottom = top + scroll.clientHeight;
  if (bounds.height > scroll.clientHeight || bounds.bottom > bottom) scroll.scrollTop += bounds.bottom - bottom;
  else if (bounds.top < top) scroll.scrollTop += bounds.top - top;
}

export function registerNetExchanges(send:(scene:Scene,runId:string,messageId:string,cancel:boolean)=>Promise<void|false>,
  damageAction?:(scene:Scene,runId:string,messageId:string,roll:boolean,modify:boolean)=>Promise<void|false>) {
  const pendingScroll = new WeakMap<ChatMessage, {expires: number; logs: WeakSet<HTMLElement>}>();
  // Render may precede create/update in the same task. Hold detached roots only
  // until that task ends, and schedule layout only for a new or changed card.
  const detached=new WeakMap<ChatMessage,HTMLElement[]>();
  function schedule(message:ChatMessage,html:HTMLElement) {
    requestAnimationFrame(()=>{
      const pending=pendingScroll.get(message);
      if (!pending || pending.expires<performance.now() || !html.getClientRects().length) return;
      const scroll=html.parentElement?.closest(".chat-log")?.closest<HTMLElement>(".chat-scroll");
      if (!scroll?.clientHeight || pending.logs.has(scroll)) return;
      pending.logs.add(scroll);
      scrollNetCard(html,scroll);
    });
  }
  const trackCard = (message: ChatMessage) => {
    if (foundry.utils.getProperty(message, `flags.${MODULE_ID}.space`) !== "netspace") return;
    pendingScroll.set(message, {expires: performance.now() + 5000, logs: new WeakSet()});
    for (const html of detached.get(message) ?? []) schedule(message,html);
    detached.delete(message);
  };
  Hooks.on("createChatMessage", trackCard);
  Hooks.on("updateChatMessage", (message, changes) => {
    if (Object.hasOwn(changes, "content")) trackCard(message);
  });
  Hooks.on("renderChatMessageHTML",(message,html)=>{
    const flag=foundry.utils.getProperty(message,"flags."+MODULE_ID+".exchange") as
      {sceneId:string;runId:string;defender:string|null;speed?:boolean;stealth?:boolean;automaticDefense?:boolean} | undefined;
    const user=game.user;
    const scene=flag && game.scenes?.get(flag.sceneId);
    if (!flag && !foundry.utils.getProperty(message,"flags."+MODULE_ID)) return;
    const root=html.querySelector(".pnt-net-exchange");
    if (!root && (foundry.utils.getProperty(message,"flags."+MODULE_ID+".space")==="netspace" ||
      foundry.utils.getProperty(message,"flags."+MODULE_ID+".scan"))) hideRollFormulas(html);
    if (!root) return;
    root.querySelectorAll(".pnt-net-action,.pnt-net-exchange-actions,[data-pnt-action-section],[data-pneuma-opposed-control]").forEach(node=>node.remove());
    if (message.visible===false || message.isContentVisible===false || (message.blind && !user?.isGM)) return;
    html.classList.add("pneuma-combat-message");
    const tracked=pendingScroll.get(message);
    if (tracked && tracked.expires>=performance.now()) schedule(message,html);
    else {
      const roots=detached.get(message);
      if (roots) roots.push(html);
      else {
        detached.set(message,[html]);
        queueMicrotask(()=>detached.delete(message));
      }
    }
    if (!flag || !user || !scene) return;
    const target=flag.defender && fromUuidSync(flag.defender);
    const ownsTarget=user.isGM || target instanceof Actor && target.testUserPermission(user,"OWNER");
    const damage=cardDamage(message);
    if (flag.automaticDefense && !damage) return;
    if (!ownsTarget && (!damage || damage.attackerId!==user.id)) return;
    const actions:CardAction[]=[];
    const add=(label:string,run:CardAction["run"],kind:CardAction["kind"]="defend",sectionLabel?:string)=>actions.push({label,run,kind,sectionLabel});
    if (damage && damageAction) {
      if (damage.status==="waiting" && (user.isGM || user.id===damage.attackerId))
        add("Roll "+damage.specs[0]!.label,event=>damageAction(scene,flag.runId,message.id!,true,event.shiftKey),"roll");
      if (damage.status==="rolled" && ownsTarget) {
        const amount=damage.rolls?.length===1 ? Math.max(0,damage.rolls[0]!.total-damage.specs[0]!.reduction)*(damage.specs[0]!.multiplier ?? 1) : undefined;
        const action=amount!==undefined ? "Apply "+amount+" "+damage.specs[0]!.label : damage.specs.length ? "Apply Damage" : "Apply Effect";
        add(action+" to "+damage.targetName,()=>damageAction(scene,flag.runId,message.id!,false,false),"apply",damage.specs.length ? "Apply damage" : "Apply effect");
      }
    } else if (ownsTarget) add(flag.stealth ? "Roll Cloak" : flag.speed ? "Roll Speed" : "Roll Defense",()=>send(scene,flag.runId,message.id!,false));
    if (user.isGM) add(damage?.status==="applying" ? "Close after GM review" : "Cancel Attack",()=>send(scene,flag.runId,message.id!,true),"cancel");
    const shared=combatCards();
    if (shared) return shared.mountActions(root as HTMLElement,actions);
    const controls=document.createElement("div");
    controls.className="pnt-net-exchange-actions pneuma-defense-controls";
    for (const {label,run:click,kind} of actions) {
      const style={roll:"pneuma-result-damage",apply:"pneuma-apply-damage",cancel:"pneuma-cancel-exchange",defend:""}[kind];
      const button=document.createElement("button");
      button.type="button";
      button.textContent=label;
      if (style) button.className=style;
      if (style==="pneuma-cancel-exchange") button.dataset.gmOnly="true";
      if (style==="pneuma-result-damage") {
        button.title=label+" (Shift-click to modify)";
        button.setAttribute("aria-label",label);
        const icon=document.createElement("i");
        icon.className="fas fa-droplet";
        button.replaceChildren(icon);
      }
      button.classList.add("pnt-net-action");
      button.onclick=async(event)=>{
        const buttons=Array.from(root.querySelectorAll<HTMLButtonElement>(".pnt-net-action"));
        buttons.forEach(control=>control.disabled=true);
        try {
          if (await click(event)!==false) {buttons.forEach(control=>control.remove()); controls.remove();}
          else buttons.forEach(control=>control.disabled=false);
        } catch (error) {
          buttons.forEach(control=>control.disabled=false);
          ui.notifications?.error(error instanceof Error ? error.message : String(error));
        }
      };
      if (style==="pneuma-result-damage" && root.querySelector(".pneuma-combat-outcome"))
        root.querySelector(".pneuma-combat-outcome")!.prepend(button);
      else controls.append(button);
    }
    if (controls.childElementCount) {
      const slot=root.querySelector(".pneuma-resolution-pending-body") ?? root.querySelector(".pneuma-resolution-damage-apply-body");
      if (!slot && damage?.status==="rolled") {
        const apply=section("damage-apply",damage.specs.length ? "Apply damage" : "Apply effect");
        apply.group.dataset.pntActionSection="";
        apply.body.append(controls);
        root.append(apply.group);
      } else (slot ?? root).append(controls);
    }
  });
}
