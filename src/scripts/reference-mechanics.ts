export const targets = {
  self:"Self", netrunner:"Netrunner", program:"Program", ice:"Black ICE", password:"Password",
  file:"File", node:"Control Node", architecture:"Architecture", device:"Linked device", installed:"Installed program",
} as const;

export const checks = {
  none:"No roll", interfaceResult:"Record Interface check", interfaceDV:"Interface vs. DV", opposedInterface:"Opposed Interface",
  interfaceDefense:"Interface vs. Interface or DEF", programAttack:"Interface + program ATK vs. Interface or DEF",
  interfacePerception:"Interface vs. Black ICE PER", gm:"GM adjudication",
} as const;

export const operations = {
  brainDamage:"Brain damage", rezDamage:"REZ damage", checkModifier:"Check modifier",
  statModifier:"Stat modifier", brainReduction:"Reduce brain damage", blockAttack:"Suppress attack",
  interceptDamage:"Intercept brain damage", derez:"Derez program", rez:"Activate program",
  unsafeExit:"Force unsafe jack-out", ignite:"Ignite gear", destroyProgram:"Destroy installed program",
  restrictMovement:"Restrict NET movement", restrictExit:"Block safe jack-out", actionModifier:"NET Action modifier",
  derezBoosters:"Derez active Boosters", restrictSlide:"Block Slide next turn",
  restrictIcePrograms:"Block Black ICE activation and deactivation next turn",
  randomizeProgram:"Randomize program activation next turn",
  enableSwarm:"Control programs on the enemy deck", possessProgram:"Possess the targeted program",
  unlock:"Unlock Password", recordCloak:"Record Cloak result", claimNode:"Take Control Node",
  operateDevice:"Operate linked device", identifyFile:"Identify File", revealMap:"Reveal map",
  evadeICE:"Evade pursuing Black ICE", installVirus:"Install virus",
} as const;

export const durations = {
  instant:"Instant", rezzed:"While rezzed", nextTurn:"Next turn", rounds:"Rounds", hours:"Hours", run:"This run", gm:"GM determines",
} as const;

export const triggers = {
  success:"On success", active:"While active", incomingAttack:"Incoming attack",
  incomingBrainDamage:"Incoming brain damage", firstBrainHit:"First qualifying brain hit",
} as const;

export const conditions = {
  any:"Any", ordinaryProgram:"Non-Black ICE program", uninsulated:"Gear is uninsulated",
  randomOrdinaryProgram:"Random non-Black ICE on target deck", controlledNode:"Node is already controlled",
  unclaimedNode:"Node requires a control check", deepestFloor:"At the architecture's lowest floor",
  pursuingICE:"Pursuing non-Demon Black ICE", firstIntercept:"After interception",
  noActiveBoosters:"Target had no active Boosters",
} as const;

export const subjects = {
  none:"None", backdoor:"Backdoor", cloak:"Cloak", pathfinder:"Pathfinder", speed:"Speed",
  int:"INT", ref:"REF", dex:"DEX", tech:"TECH", cool:"COOL", will:"WILL", luck:"LUCK", move:"MOVE", body:"BODY", emp:"EMP",
} as const;

type Target = keyof typeof targets;
export interface Outcome {
  operation:keyof typeof operations;
  target:Target;
  trigger?:keyof typeof triggers;
  condition?:keyof typeof conditions;
  value?:string;
  subject?:keyof typeof subjects;
  minimum?:number;
  duration?:keyof typeof durations;
  time?:string;
  rollGroup?:string;
  check?:keyof typeof checks;
  onlyOnTurn?:boolean;
}

export interface Mechanics {
  check:keyof typeof checks;
  targets:Target[];
  actionCost?:number;
  attack?:number;
  defense?:number;
  rez?:number;
  usesPerRun?:number;
  usesPerTurn?:number;
  activeCopies?:number;
  notes?:string;
  outcomes:Outcome[];
}

const out = (operation:Outcome["operation"],target:Target, details:Partial<Outcome> = {}): Outcome => ({operation,target,...details});
const programAttack = (attack:number, targets:Target[], outcomes:Outcome[], extra:Partial<Mechanics> = {}): Mechanics =>
  ({check:"programAttack",targets,attack,defense:0,rez:0,actionCost:1,outcomes,...extra});
const active = (outcomes:Outcome[], extra:Partial<Mechanics> = {}): Mechanics =>
  ({check:"none",targets:["self"],attack:0,defense:0,rez:7,actionCost:1,outcomes,...extra});
const boost = (subject:Outcome["subject"]) => active([out("checkModifier","self",{subject,value:"2",trigger:"active",duration:"rezzed"})]);
const defenseLimit = {usesPerRun:1,activeCopies:1};
const action = (check:Mechanics["check"], targets:Target[], outcomes:Outcome[], notes?:string): Mechanics =>
  ({check,targets,outcomes,actionCost:1,notes});

export const stockMechanics = new Map<string,{effect:string;mechanics:Mechanics}>([
  ["eraser",{effect:"Add 2 to Cloak checks while active.",mechanics:boost("cloak")}],
  ["see-ya",{effect:"Add 2 to Pathfinder checks while active.",mechanics:boost("pathfinder")}],
  ["speedy-gonzalvez",{effect:"Add 4 to Speed while active.",mechanics:active([out("checkModifier","self",{subject:"speed",value:"4",trigger:"active",duration:"rezzed"})])}],
  ["worm",{effect:"Add 2 to Backdoor checks while active.",mechanics:boost("backdoor")}],
  ["superballs",{effect:"Allows one extra Slide, then derezzes. Each copy can be used once per run.",mechanics:active([],{rez:4,usesPerRun:1})}],
  ["portal",{effect:"Creates a temporary passage for chosen runners and programs. Each copy can be used once per run.",mechanics:{...active([],{rez:10,usesPerRun:1}),targets:["password"]}}],
  ["reflector",{effect:"Absorbs Zap damage. Derez or destruction deals 2d6 direct HP damage outside Jack Out.",mechanics:active([],{rez:20,activeCopies:1})}],
  ["multishot",{effect:"Activate up to two Bolt programs at no additional NET Action cost using Multishot's ATK.",mechanics:{...active([],{attack:-2,rez:0})}}],
  ["murphy",{effect:"Blocks Slide and scrambles program activation on the target's next turn.",mechanics:programAttack(0,["netrunner"],[
    out("restrictSlide","netrunner",{duration:"nextTurn"}),out("randomizeProgram","netrunner",{duration:"nextTurn"}),
  ])}],
  ["possessor",{effect:"Lock a rezzed enemy program and redirect its effects. If its owner jacks out, replace this copy with that program.",mechanics:programAttack(-2,["program","ice"],[
    out("possessProgram","program"),out("possessProgram","ice"),
  ],{rez:10,usesPerRun:1})}],
  ["swarm",{effect:"Operate enemy non-Black ICE programs for the rest of this turn.",mechanics:programAttack(-2,["netrunner"],[out("enableSwarm","netrunner")])}],
  ["shadow",{effect:"Derez all active Boosters. If none were active, block safe Jack Out and Black ICE program changes during the target's next turn.",
    mechanics:programAttack(0,["netrunner"],[out("derezBoosters","netrunner"),
      out("restrictExit","netrunner",{condition:"noActiveBoosters",duration:"nextTurn",onlyOnTurn:true}),
      out("restrictIcePrograms","netrunner",{condition:"noActiveBoosters",duration:"nextTurn",onlyOnTurn:true})])}],
  ["armor",{effect:"Reduce incoming brain damage by 4 while active.",mechanics:active([
    out("brainReduction","self",{value:"4",trigger:"incomingBrainDamage",duration:"rezzed"}),
  ],defenseLimit)}],
  ["flak",{effect:"Set the ATK of incoming standard Attacker programs to 0 while active.",mechanics:active([
    out("blockAttack","self",{value:"0",trigger:"incomingAttack",condition:"ordinaryProgram",duration:"rezzed"}),
  ],defenseLimit)}],
  ["shield",{effect:"Stop the first brain-damaging hit from a standard program, then derez.",mechanics:active([
    out("interceptDamage","self",{trigger:"firstBrainHit",condition:"ordinaryProgram"}),
    out("derez","self",{trigger:"firstBrainHit",condition:"firstIntercept"}),
  ],defenseLimit)}],
  ["banhammer",{effect:"Deal 3d6 REZ damage to standard programs or 2d6 to Black ICE.",mechanics:programAttack(1,["program","ice"],[
    out("rezDamage","program",{value:"3d6"}),out("rezDamage","ice",{value:"2d6"}),
  ])}],
  ["sword",{effect:"Deal 2d6 REZ damage to standard programs or 3d6 to Black ICE.",mechanics:programAttack(1,["program","ice"],[
    out("rezDamage","program",{value:"2d6"}),out("rezDamage","ice",{value:"3d6"}),
  ])}],
  ["deckkrash",{effect:"Force an unsafe disconnect on a hit.",mechanics:programAttack(0,["netrunner"],[out("unsafeExit","netrunner")])}],
  ["hellbolt",{effect:"Deal 2d6 brain damage. Uninsulated gear ignites.",mechanics:programAttack(2,["netrunner"],[
    out("brainDamage","netrunner",{value:"2d6"}),out("ignite","netrunner",{condition:"uninsulated"}),
  ])}],
  ["nervescrub",{effect:"Roll 1d6 once. Reduce INT, REF, and DEX by that amount for one hour, to a minimum of 1.",mechanics:programAttack(0,["netrunner"],
    (["int","ref","dex"] as const).map(subject=>out("statModifier","netrunner",{subject,value:"-1d6",minimum:1,duration:"hours",time:"1",rollGroup:"stat-penalty"})),
  )}],
  ["poison-flatline",{effect:"Destroy one random non-Black ICE program installed on the target's deck.",mechanics:programAttack(0,["netrunner"],[
    out("destroyProgram","netrunner",{condition:"randomOrdinaryProgram",value:"1"}),
  ])}],
  ["superglue",{effect:"Block progress deeper into the NET and safe jack-out for 1d6 rounds.",mechanics:programAttack(2,["netrunner"],[
    out("restrictMovement","netrunner",{duration:"rounds",time:"1d6",rollGroup:"restriction"}),
    out("restrictExit","netrunner",{duration:"rounds",time:"1d6",rollGroup:"restriction"}),
  ],{usesPerRun:1})}],
  ["vrizzbolt",{effect:"Deal 1d6 brain damage and subtract one NET Action next turn, to a minimum of two.",mechanics:programAttack(1,["netrunner"],[
    out("brainDamage","netrunner",{value:"1d6"}),out("actionModifier","netrunner",{value:"-1",minimum:2,duration:"nextTurn"}),
  ])}],
  ["activate-program",{effect:"Activate an installed program and resolve its activation or attack.",mechanics:action("none",["installed"],[out("rez","installed")],
    "Use the selected program's check and effects. Spend the activation action once.")}],
  ["deactivate-program",{effect:"Derez an active program and end its active effects.",mechanics:action("none",["program","ice"],[out("derez","program"),out("derez","ice")],
    "Select one of your active programs.")}],
  ["backdoor",{effect:"Unlock the Password on a successful Interface check.",mechanics:action("interfaceDV",["password"],[out("unlock","password")])}],
  ["cloak",{effect:"Store the Cloak check result for later attempts to detect your activity.",mechanics:action("interfaceResult",["architecture"],[out("recordCloak","architecture")])}],
  ["control",{effect:"Claim a Control Node or use a node you already control to operate its linked device.",mechanics:action("interfaceDV",["node","device"],[
    out("claimNode","node",{condition:"unclaimedNode"}),out("operateDevice","device",{condition:"controlledNode",check:"none"}),
  ],"Operating a device is a separate use and skips the claim check. Enforce the node's per-turn limit.")}],
  ["eye-dee",{effect:"Identify the selected File when the check beats its DV.",mechanics:action("interfaceDV",["file"],[out("identifyFile","file")])}],
  ["pathfinder",{effect:"Reveal architecture information based on the check result.",mechanics:action("interfaceResult",["architecture"],[out("revealMap","architecture")],
    "Roll Interface. The GM determines which map information the result reveals.")}],
  ["slide",{effect:"Escape one pursuing non-Demon Black ICE on a successful opposed check.",mechanics:{...action("interfacePerception",["ice"],[
    out("evadeICE","ice",{condition:"pursuingICE"}),
  ],"A successful Slide requires movement to another floor."),usesPerTurn:1}}],
  ["virus",{effect:"Install a GM-defined change from the architecture's lowest floor.",mechanics:{...action("gm",["architecture"],[
    out("installVirus","architecture",{condition:"deepestFloor",duration:"gm"}),
  ],"The GM chooses a timed installation or required Interface successes. Each check costs one NET Action."),actionCost:1}}],
  ["zap",{effect:"Deal 1d6 brain damage to a Netrunner or 1d6 REZ damage to a program on a hit.",mechanics:action("interfaceDefense",["netrunner","program","ice"],[
    out("brainDamage","netrunner",{value:"1d6"}),out("rezDamage","program",{value:"1d6"}),out("rezDamage","ice",{value:"1d6"}),
  ])}],
]);
