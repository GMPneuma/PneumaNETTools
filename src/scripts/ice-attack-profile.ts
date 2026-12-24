export const iceClasses = {
  personnel: "Anti-Personnel",
  program: "Anti-Program",
} as const;

export const iceStats = {
  int: "INT", ref: "REF", dex: "DEX", tech: "TECH", cool: "COOL",
  will: "WILL", luck: "LUCK", move: "MOVE", body: "BODY", emp: "EMP",
} as const;

export const iceChecks = {
  backdoor: "Backdoor", cloak: "Cloak", control: "Control", "eye-dee": "Eye-Dee",
  pathfinder: "Pathfinder", slide: "Slide", speed: "Speed", zap: "Zap",
  programAttack: "Program Attack", defense: "NET Defense",
} as const;

export const iceDurations = {nextTurn: "Through next turn", rounds: "Rounds", hours: "Hours"} as const;
export const iceProgramTargets = {
  hit: "Program hit by the attack", installed: "Random installed program",
  active: "Random rezzed program", defender: "Random rezzed Defender",
} as const;
export const iceFireLevels = {mild: "Mild", strong: "Strong", deadly: "Deadly"} as const;
export const iceEffects = {
  stats: "Modify character stats", checks: "Modify NET checks while ICE is rezzed",
  actions: "Modify NET Actions next turn", restrict: "Restrict movement or safe jack-out",
  program: "Derez or destroy programs", ignite: "Set the runner on fire",
  eject: "Force unsafe jack-out", manual: "GM-resolved effect",
} as const;

export type IceClass = keyof typeof iceClasses;
export type IceStat = keyof typeof iceStats;
export type IceCheck = keyof typeof iceChecks;
export type IceDuration = keyof typeof iceDurations;
export type IceEffectKind = keyof typeof iceEffects;

type Timed = {duration: IceDuration; time: string};
export type IceEffect =
  | ({kind: "stats"; stats: IceStat[]; amount: string; minimum: number | null} & Timed)
  | {kind: "checks"; checks: IceCheck[]; amount: string}
  | {kind: "actions"; amount: string; minimum: number}
  | ({kind: "restrict"; movement: boolean; jackOut: boolean} & Timed)
  | {kind: "program"; action: "derez" | "destroy"; target: keyof typeof iceProgramTargets; count: number; includeIce: boolean}
  | {kind: "ignite"; severity?: keyof typeof iceFireLevels; respectInsulation: boolean}
  | {kind: "eject"}
  | {kind: "manual"; text: string};

export type IceAttackProfile = {
  target: IceClass;
  damage: string;
  destroyAtZero: boolean;
  effects: IceEffect[];
  directHP?: boolean;
  derezBoosters?: boolean;
  nextTurnRestrictions?: ("restrictSlide" | "restrictExit" | "restrictIcePrograms" | "randomizeProgram")[];
};

export function defaultIceProfile(target: IceClass = "personnel"): IceAttackProfile {
  return {target, damage: "", destroyAtZero: false, effects: []};
}

export function nativeIceClass(actor: Actor | null | undefined): IceClass {
  const source = actor && (foundry.utils.getProperty(actor, "system.class") ?? foundry.utils.getProperty(actor, "system.type"));
  return String(source ?? "").toLowerCase().replace(/[^a-z]/g, "").includes("antiprogram") ? "program" : "personnel";
}

export function newIceEffect(kind: IceEffectKind): IceEffect {
  switch (kind) {
    case "stats": return {kind, stats: ["int"], amount: "-1d6", minimum: 1, duration: "hours", time: "1"};
    case "checks": return {kind, checks: ["slide"], amount: "-2"};
    case "actions": return {kind, amount: "-1", minimum: 2};
    case "restrict": return {kind, movement: true, jackOut: true, duration: "nextTurn", time: "1"};
    case "program": return {kind, action: "destroy", target: "installed", count: 1, includeIce: false};
    case "ignite": return {kind, severity: "mild", respectInsulation: true};
    case "eject": return {kind};
    case "manual": return {kind, text: ""};
  }
}

function formula(input: string, label: string, signed = false) {
  const value = input.trim().toLowerCase();
  const unsigned = /^(?:\d{1,3}|[1-9]\d?d[1-9]\d{0,2}(?:[+-]\d{1,3})?)$/;
  if (!unsigned.test(signed ? value.replace(/^[+-]/, "") : value))
    throw Error(label + " must be a whole number or a dice formula such as " + (signed ? "-1d6." : "2d6+1."));
  return value;
}

function minimum(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error("An effect minimum must be a nonnegative whole number.");
  return value;
}

function timed(effect: Timed): Timed {
  if (!Object.hasOwn(iceDurations, effect.duration)) throw Error("Choose a valid Black ICE effect duration.");
  return {duration: effect.duration, time: effect.duration === "nextTurn" ? "1" : formula(effect.time, "Duration")};
}

function selected<Key extends string>(keys: Key[], labels: Record<Key, string>, label: string) {
  if (!keys.length || keys.some(key => !Object.hasOwn(labels, key))) throw Error("Select at least one valid " + label + ".");
  return [...new Set(keys)];
}

export function validateIceProfile(profile: IceAttackProfile): IceAttackProfile {
  if (!Object.hasOwn(iceClasses, profile.target)) throw Error("Choose Anti-Personnel or Anti-Program.");
  const effects = profile.effects.map((effect): IceEffect => {
    switch (effect.kind) {
      case "stats": return {...timed(effect), kind: effect.kind, stats: selected(effect.stats, iceStats, "stat"),
        amount: formula(effect.amount, "Stat modifier", true), minimum: effect.minimum === null ? null : minimum(effect.minimum)};
      case "checks": return {kind: effect.kind, checks: selected(effect.checks, iceChecks, "NET check"),
        amount: formula(effect.amount, "Check modifier", true)};
      case "actions": return {kind: effect.kind, amount: formula(effect.amount, "NET Action modifier", true), minimum: minimum(effect.minimum)};
      case "restrict":
        if (!effect.movement && !effect.jackOut) throw Error("Select movement, safe jack-out, or both.");
        return {...timed(effect), kind: effect.kind, movement: !!effect.movement, jackOut: !!effect.jackOut};
      case "program":
        if (!Object.hasOwn(iceProgramTargets, effect.target) || !["derez", "destroy"].includes(effect.action) ||
            !Number.isSafeInteger(effect.count) || effect.count < 1 || (effect.target === "hit" && profile.target !== "program"))
          throw Error("Choose a program effect, an eligible target, and a positive whole-number count.");
        return {kind: effect.kind, action: effect.action, target: effect.target, count: effect.target === "hit" ? 1 : effect.count,
          includeIce: !!effect.includeIce};
      case "ignite": {
        const severity = effect.severity ?? "mild";
        if (!Object.hasOwn(iceFireLevels, severity)) throw Error("Choose a valid fire level.");
        return {kind: effect.kind, severity, respectInsulation: !!effect.respectInsulation};
      }
      case "eject": return {kind: effect.kind};
      case "manual":
        if (!effect.text.trim()) throw Error("Enter a description for the GM-resolved effect.");
        return {kind: effect.kind, text: effect.text.trim()};
      default: throw Error("Choose a valid Black ICE effect.");
    }
  });
  return {target: profile.target, damage: profile.damage.trim() ? formula(profile.damage, "Damage") : "",
    destroyAtZero: profile.target === "program" && !!profile.destroyAtZero, effects};
}

const stock = (damage: string, ...effects: IceEffect[]): IceAttackProfile => ({
  target: "personnel", damage, destroyAtZero: false, effects,
});
const stockProgram = (damage: string): IceAttackProfile => ({...stock(damage), target: "program", destroyAtZero: true});
const statPenalty = (...stats: IceStat[]): IceEffect => ({
  kind: "stats", stats, amount: "-1d6", minimum: 1, duration: "hours", time: "1",
});

// Named ICE and custom ICE share the same hit resolution.
export const stockIceProfiles = new Map<string, IceAttackProfile>([
  ["asp", stock("", {kind: "program", action: "destroy", target: "installed", count: 1, includeIce: true})],
  ["giant", stock("3d6", {kind: "eject"})],
  ["hellhound", stock("2d6", {kind: "ignite", severity: "mild", respectInsulation: true})],
  ["kraken", stock("3d6", {kind: "restrict", movement: true, jackOut: true, duration: "nextTurn", time: "1"})],
  ["liche", stock("", statPenalty("int", "ref", "dex"))],
  ["raven", stock("1d6", {kind: "program", action: "derez", target: "defender", count: 1, includeIce: false})],
  ["scorpion", stock("", statPenalty("move"))],
  ["skunk", stock("", {kind: "checks", checks: ["slide"], amount: "-2"})],
  ["wisp", stock("1d6", {kind: "actions", amount: "-1", minimum: 2})],
  ["shade", {...stock(""), derezBoosters:true, nextTurnRestrictions:["restrictExit","restrictIcePrograms"]}],
  ["gremlin", {...stock(""), nextTurnRestrictions:["restrictSlide","randomizeProgram"]}],
  ["typhoid-mary", stock("")],
  ["watcher", {...stock("1d6"), directHP:true, nextTurnRestrictions:["restrictSlide"]}],
  ["dragon", stockProgram("6d6")], ["killer", stockProgram("4d6")], ["sabertooth", stockProgram("6d6")],
]);
