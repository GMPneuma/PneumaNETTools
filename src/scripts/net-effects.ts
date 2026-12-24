import type { Outcome } from "./reference-mechanics.js";
import { MODULE_ID } from "./run-channel.js";
import { iceStats } from "./ice-attack-profile.js";

type EvaluatedOutcome = { outcome: Outcome; value: number; time: number };
type Turn = { combatId: string; round: number; turn: number; combatantId?: string };
type Timing = { untilTime?: number; untilTurn?: Turn };
type ActionModifier = { amount: number; minimum: number };
type Restriction = "restrictMovement" | "restrictExit" | "restrictSlide" | "restrictIcePrograms" | "randomizeProgram";
const restrictionLabels: Record<Restriction,string> = {
  restrictMovement:"Cannot advance deeper into the NET", restrictExit:"Cannot safely jack out",
  restrictSlide:"Cannot Slide", restrictIcePrograms:"Cannot activate or derez Black ICE Programs",
  randomizeProgram:"Program activations are randomized",
};
type EffectRules = Timing & {
  restrictMovement?: boolean;
  restrictExit?: boolean;
  actions?: ActionModifier;
  additionalActions?: ActionModifier[];
  onTurn?: Partial<Record<Restriction,true>>;
};
declare global {
  interface FlagConfig {
    ActiveEffect: {"pneuma-nettools": {netEffect: EffectRules}};
  }
}

type Change = { key: string; mode: typeof CONST.ACTIVE_EFFECT_MODES.ADD; value: string };
type EffectDraft = { rules: EffectRules; changes: Change[]; labels: string[]; duration: { seconds?: number; startTime?: number } };

const read = (document: object, path: string) => foundry.utils.getProperty(document, path);
const flag = "flags." + MODULE_ID + ".netEffect";

function timing(actor: Actor, outcome: Outcome, time: number, combat?: Combat): Timing | undefined {
  if (outcome.duration === "hours" && time > 0) return {untilTime: (game.time?.worldTime ?? 0) + time * 3600};
  if (combat?.id && !combat.started && outcome.duration==="nextTurn") {
    const row=combat.combatants.find(row=>row.actor?.uuid===actor.uuid);
    if (row?.id) return {untilTurn:{combatId:combat.id,round:1,turn:0,combatantId:row.id}};
  }
  if (combat?.id && !combat.started && outcome.duration==="rounds" && time>0)
    return {untilTurn:{combatId:combat.id,round:1+time,turn:0}};
  if (!combat?.id || combat.turn == null || combat.round == null || !combat.started) return;
  if (outcome.duration === "rounds" && time > 0) {
    return {untilTurn: {combatId: combat.id, round: combat.round + time, turn: combat.turn}};
  }
  if (outcome.duration !== "nextTurn") return;
  const row = combat.combatants.find(row => row.actor?.uuid === actor.uuid);
  const turn = row ? combat.turns.indexOf(row) : -1;
  if (!row?.id || turn < 0) return;
  return {untilTurn: {combatId: combat.id, round: combat.round + Number(turn <= combat.turn), turn, combatantId: row.id}};
}

export function planNetEffects(actor: Actor, name: string, outcomes: EvaluatedOutcome[], combat?: Combat) {
  const drafts = new Map<string, EffectDraft>();
  const handled = new Set<Outcome>();
  for (const {outcome, value, time} of outcomes) {
    const {operation, subject, minimum} = outcome;
    if (outcome.condition && outcome.condition !== "any") continue;
    const expiration = timing(actor, outcome, time, combat);
    if (!expiration) continue;
    const key = JSON.stringify(expiration);
    const draft: EffectDraft = drafts.get(key) ?? {rules: expiration, changes: [], labels: [], duration: {}};
    const {rules, changes, labels} = draft;
    if (operation === "statModifier" && subject && Object.hasOwn(iceStats, subject)) {
      const path = "system.stats." + subject + ".value";
      const prior = changes.filter(change => change.key === path).reduce((sum, change) => sum + Number(change.value), 0);
      const current = Number(read(actor, path)) + prior;
      if (!Number.isFinite(current)) continue;
      const delta = value < 0 && minimum != null ? Math.min(0, Math.max(value, minimum - current)) : value;
      if (delta) changes.push({key: path, mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: String(delta)});
      labels.push(subject.toUpperCase() + " " + signed(delta));
    } else if (operation === "actionModifier" && expiration.untilTurn?.combatantId) {
      const modifier = {amount: value, minimum: minimum ?? 0};
      if (rules.actions) (rules.additionalActions ??= []).push(modifier);
      else rules.actions = modifier;
      labels.push(signed(value) + " NET Actions next turn" + (minimum == null ? "" : " (minimum " + minimum + ")"));
    } else if (operation === "restrictMovement" || operation === "restrictExit" || operation === "restrictSlide" || operation === "restrictIcePrograms" || operation === "randomizeProgram") {
      if (outcome.onlyOnTurn || operation === "restrictSlide" || operation === "restrictIcePrograms" || operation === "randomizeProgram") {
        if (!expiration.untilTurn?.combatantId) continue;
        (rules.onTurn ??= {})[operation] = true;
      } else rules[operation] = true;
      labels.push(restrictionLabels[operation]);
    } else continue;
    if (expiration.untilTime !== undefined) draft.duration = {startTime: (game.time?.worldTime ?? 0), seconds: time * 3600};
    drafts.set(key, draft);
    handled.add(outcome);
  }

  const data = [...drafts.values()].map(({rules, changes, labels, duration}) => ({
    name, changes, duration, transfer: false,
    img: rules.actions ? "icons/svg/clockwork.svg" : changes.length ? "icons/svg/daze.svg" : "icons/svg/net.svg",
    description: labels.join(". ") + "." + (rules.untilTurn && !rules.untilTurn.combatantId ? " Expires in round " + rules.untilTurn.round + "." : ""),
    statuses: [MODULE_ID + "." + name.toLowerCase().replace(/[^a-z0-9]+/g, "-")],
    flags: {[MODULE_ID]: {netEffect: rules}},
  }));
  return {handled, data, details: [...drafts.values()].flatMap(draft => draft.labels)};
}

const signed = (n: number) => n > 0 ? "+" + n : String(n);

function expired(rule: Timing, combat?: Combat) {
  if (rule.untilTime !== undefined) return (game.time?.worldTime ?? 0) >= rule.untilTime;
  const deadline = rule.untilTurn;
  if (!deadline) return false;
  combat ??= game.combats?.get(deadline.combatId);
  if (!combat || combat.id !== deadline.combatId) return true;
  if (!combat.started) return !["iceEncounter","iceInitiativePending"].some(key=>read(combat,"flags."+MODULE_ID+"."+key));
  const row = deadline.combatantId;
  const end = row ? combat.turns.findIndex(turn => turn.id === row) : deadline.turn;
  const turn = combat.turn ?? 0, round = combat.round ?? 0;
  return end < 0 || round > deadline.round || round === deadline.round && (row ? turn > end : turn >= end);
}

function rulesFor(actor: Actor | null | undefined) {
  return Array.from(actor?.effects ?? []).flatMap(effect => {
    const rule = read(effect, flag) as EffectRules | undefined;
    return !effect.disabled && rule && !expired(rule) ? [rule] : [];
  });
}

export function netRestricted(actor: Actor, operation: Restriction) {
  return rulesFor(actor).some(rule => {
    if ((operation==="restrictMovement" || operation==="restrictExit") && rule[operation]) return true;
    const next = rule.onTurn?.[operation] && rule.untilTurn;
    const combat = next && game.combats?.get(next.combatId);
    return !!(next && combat?.started && combat.round===next.round && combat.combatant?.id===next.combatantId);
  });
}

export function adjustedActions(actor: Actor | null | undefined, combat: Combat, row: Combatant, total: number) {
  for (const {actions, additionalActions, untilTurn} of rulesFor(actor)) {
    if (!actions || untilTurn?.combatId !== combat.id || untilTurn?.combatantId !== row.id || untilTurn?.round !== combat.round) continue;
    for (const {amount, minimum} of [actions, ...(additionalActions ?? [])]) {
      total += amount < 0 ? Math.min(0, Math.max(amount, minimum - total)) : amount;
    }
  }
  return total;
}

export function registerNetEffects() {
  const combatTools=game.modules?.get("pneuma-combattools") as {active:boolean;api?:{
    registerExpiryIndex?:(matches:(actor:Actor)=>boolean)=>()=>Actor[]
  }}|undefined;
  const matches=(actor:Actor)=>Array.from(actor.effects ?? []).some(effect=>!!read(effect,flag));
  const collect=combatTools?.active ? combatTools.api?.registerExpiryIndex?.(matches) : undefined;
  const candidates=new Map<string,Actor>();
  let seeded=false;
  let queue=Promise.resolve();
  function index(actor:Actor|null|undefined) {
    if (!actor) return;
    if (matches(actor)) candidates.set(actor.uuid,actor);
    else candidates.delete(actor.uuid);
  }
  function seed() {
    candidates.clear();
    for (const actor of game.actors ?? []) index(actor);
    for (const scene of game.scenes ?? []) for (const token of scene.tokens) if (!token.actorLink) index(token.actor);
    seeded=true;
  }
  function changed(effect:ActiveEffect) {
    const actor=effect.parent;
    if (!seeded || !(actor instanceof Actor) || !read(effect,flag) && !candidates.has(actor.uuid)) return;
    index(actor);
    if (!actor.isToken) {
      for (const scene of game.scenes ?? []) for (const token of scene.tokens) {
        if (!token.actorLink && token.actorId===actor.id) index(token.actor);
      }
    }
  }
  async function clean(combat?:Combat,deleted=false) {
    if (!game.user?.isActiveGM) {seeded=false; candidates.clear(); return;}
    if (!collect && !seeded) seed();
    for (const stored of collect ? collect() : Array.from(candidates.values())) {
      const uuid=stored.uuid;
      const actor=stored.isToken ? (stored.token?.actorLink ? null : stored.token?.actor) : stored;
      if (!actor || actor.uuid!==uuid) {candidates.delete(uuid); if (!collect && actor) index(actor); continue;}
      const ids=actor.effects.filter(effect=>{
        const rule=read(effect,flag) as EffectRules|undefined;
        return !!rule && (combat ? rule.untilTurn?.combatId===combat.id && (deleted || expired(rule,combat)) : expired(rule));
      }).map(effect=>effect.id!);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect",ids);
      if (!collect) index(actor);
    }
  }
  const schedule=(combat?:Combat,deleted=false)=>{queue=queue.then(()=>clean(combat,deleted)).catch(console.error);return queue;};
  if (!collect) {
    for (const hook of ["createActiveEffect","updateActiveEffect","deleteActiveEffect"] as const) Hooks.on(hook,changed);
    Hooks.on("createActor",actor=>{if (seeded) index(actor);});
    Hooks.on("deleteActor",actor=>{candidates.delete(actor.uuid);});
    const tokenChanged=(token:TokenDocument)=>{
      candidates.delete(token.uuid+".Actor."+token.actorId);
      if (seeded && !token.actorLink) index(token.actor);
    };
    Hooks.on("createToken",tokenChanged);
    Hooks.on("updateToken",(token,changes)=>{
      if (["actorId","actorLink","delta"].some(key=>Object.keys(changes).some(path=>path===key || path.startsWith(key+".")))) tokenChanged(token);
    });
    Hooks.on("deleteToken",token=>{if (token.actor && !token.actorLink) candidates.delete(token.actor.uuid);});
    Hooks.on("createScene",scene=>{if (seeded) for (const token of scene.tokens) tokenChanged(token);});
    Hooks.on("deleteScene",scene=>{for (const [uuid,actor] of candidates) if (actor.token?.parent===scene) candidates.delete(uuid);});
  }
  Hooks.once("ready",()=>schedule());
  Hooks.on("userConnected",()=>schedule());
  Hooks.on("updateWorldTime",()=>schedule());
  Hooks.on("updateCombat",(combat,changes)=>{if ("turn" in changes || "round" in changes) return schedule(combat);});
  Hooks.on("deleteCombat",combat=>schedule(combat,true));
}
