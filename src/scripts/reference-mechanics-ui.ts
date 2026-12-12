import { durations, subjects, targets, type Mechanics, type Outcome } from "./reference-mechanics.js";

type EffectType = "brainDamage" | "rezDamage" | "statModifier" | "actionModifier" | "destroyProgram" | "checkModifier" | "brainReduction";
const effects: Record<EffectType,string> = {
  brainDamage:"Brain damage", rezDamage:"REZ damage", statModifier:"Stat reduction",
  actionModifier:"NET Action adjustment", destroyProgram:"Destroy Program", checkModifier:"Check bonus",
  brainReduction:"Brain damage reduction",
};
const attributes = ["int","ref","dex"] as const;
const durationChoices = {instant:durations.instant,rezzed:durations.rezzed,nextTurn:durations.nextTurn,rounds:durations.rounds,hours:durations.hours,run:durations.run};
const checkChoices = {backdoor:subjects.backdoor,cloak:subjects.cloak,pathfinder:subjects.pathfinder,speed:subjects.speed};

function field(text:string, control:HTMLElement) {
  const label=document.createElement("label");
  control.setAttribute("aria-label",text);
  label.append(text,control);
  return label;
}

function select<K extends string>(options:Record<K,string>, current:K, change:(value:K)=>void) {
  const control=document.createElement("select");
  for (const key of Object.keys(options) as K[]) control.add(new Option(options[key],key));
  control.value=current;
  control.onchange=()=>change(control.value as K);
  return control;
}

function text(value:string | undefined, change:(value:string)=>void) {
  const input=document.createElement("input");
  input.type="text";
  input.placeholder="e.g. 2 or 1d6";
  input.pattern="[+\\-]?(?:[0-9]{0,2}[dD][0-9]{1,3}|[0-9]{1,4})";
  input.value=value ?? "";
  input.oninput=()=>change(input.value.trim());
  return input;
}

function button(caption:string, action:()=>void) {
  const control=document.createElement("button");
  control.type="button";
  control.textContent=caption;
  control.onclick=action;
  return control;
}

function newEffect(operation:EffectType):Outcome {
  switch(operation) {
    case "brainDamage": return {operation,target:"netrunner",value:"1d6"};
    case "rezDamage": return {operation,target:"program",value:"1d6"};
    case "statModifier": return {operation,target:"netrunner",subject:"int",value:"-1",minimum:1,duration:"rounds",time:"1"};
    case "actionModifier": return {operation,target:"netrunner",value:"1",duration:"nextTurn"};
    case "destroyProgram": return {operation,target:"netrunner",condition:"randomOrdinaryProgram",value:"1"};
    case "checkModifier": return {operation,target:"self",subject:"backdoor",value:"1",trigger:"active",duration:"rezzed"};
    case "brainReduction": return {operation,target:"self",value:"1",trigger:"incomingBrainDamage",duration:"rezzed"};
  }
}

export function mechanicsEditor(entry:{mechanics?:Mechanics;programClass?:string|null}, canAdd:boolean, changed:()=>void) {
  const section=document.createElement("section");
  section.className="pnt-basic-effects";
  section.setAttribute("aria-label","Gameplay effects");
  const attacker=entry.programClass==="Attacker";
  const data:Mechanics=entry.mechanics ?? {check:attacker ? "programAttack" : "none",targets:attacker ? [] : ["self"],actionCost:1,outcomes:[]};
  const preservedTargets=data.targets.filter(target=>!data.outcomes.some(outcome=>outcome.target===target));
  const change=()=>{
    if (canAdd && attacker) data.targets=[...new Set([...preservedTargets,...data.outcomes.map(outcome=>outcome.target)])];
    entry.mechanics=data;
    changed();
  };
  const rows=document.createElement("div");
  rows.className="pnt-mechanics-outcomes";
  const draw=()=>{
    rows.replaceChildren();
    const visible=data.outcomes.filter(outcome=>Object.hasOwn(effects,outcome.operation));
    const displayed=new Set<Outcome>();
    const damage=canAdd ? [] : visible.filter(({operation})=>operation==="brainDamage" || operation==="rezDamage");
    if (damage.length) {
      const row=document.createElement("fieldset");
      const title=document.createElement("legend");
      title.textContent="Damage";
      const controls=document.createElement("div");
      controls.className="pnt-mechanics-grid pnt-mechanics-damage";
      for (const outcome of damage) {
        const label=outcome.operation==="brainDamage" ? effects.brainDamage : effects.rezDamage+" · "+targets[outcome.target];
        controls.append(field(label,text(outcome.value,value=>{outcome.value=value;change();})));
        displayed.add(outcome);
      }
      row.append(title,controls);
      rows.append(row);
    }
    for (const outcome of visible) {
      if (displayed.has(outcome)) continue;
      const group=outcome.operation==="statModifier" && outcome.rollGroup
        ? visible.filter(value=>value.operation==="statModifier" && value.rollGroup===outcome.rollGroup)
        : [outcome];
      group.forEach(value=>displayed.add(value));
      const operation=outcome.operation as EffectType;
      const row=document.createElement("fieldset");
      const title=document.createElement("legend");
      title.textContent=effects[operation];
      const controls=document.createElement("div");
      controls.className="pnt-mechanics-grid";
      const update=(patch:Partial<Outcome>)=>{group.forEach(value=>Object.assign(value,patch));change();};
      if (operation==="rezDamage") {
        controls.append(field("Target",select({program:targets.program,ice:targets.ice},outcome.target==="ice" ? "ice" : "program",target=>{
          update({target});
        })));
      }
      if (operation==="statModifier") {
        if (group.length===1) {
          controls.append(field("Stat",select({int:"INT",ref:"REF",dex:"DEX"},attributes.find(value=>value===outcome.subject) ?? "int",subject=>update({subject}))));
        } else title.textContent += " · "+group.map(value=>subjects[value.subject ?? "none"]).join(", ");
      }
      if (operation==="checkModifier") {
        const subject=Object.keys(checkChoices).find(value=>value===outcome.subject) as keyof typeof checkChoices | undefined;
        controls.append(field("Check",select(checkChoices,subject ?? "backdoor",value=>update({subject:value}))));
      }
      if (operation!=="destroyProgram") {
        const reduction=operation==="statModifier";
        controls.append(field(operation==="actionModifier" ? "Actions (+/-)" : reduction ? "Reduction (amount or dice)" : operation==="checkModifier" ? "Bonus" : "Amount or dice",
          text(reduction ? outcome.value?.replace(/^-/,"") : outcome.value,value=>update({value:reduction && value ? "-"+value.replace(/^[+-]/,"") : value}))));
      }
      if (operation==="statModifier" || operation==="actionModifier") {
        const duration=outcome.duration==="gm" ? "instant" : outcome.duration ?? "instant";
        controls.append(field("Duration",select(durationChoices,duration,value=>{update({duration:value});draw();})));
        if (duration==="rounds" || duration==="hours") controls.append(field(duration==="rounds" ? "Rounds" : "Hours",
          text(outcome.time,value=>update({time:value}))));
      }
      if (!controls.childElementCount) controls.textContent="Destroy a random non-Black ICE program on the target’s deck.";
      if (operation==="checkModifier") row.setAttribute("aria-label",effects[operation]);
      else row.append(title);
      row.append(controls);
      if (canAdd) row.append(button("Remove effect",()=>{
        data.outcomes=data.outcomes.filter(value=>!group.includes(value));
        change();draw();
      }));
      rows.append(row);
    }
    rows.hidden=!visible.length;
    section.hidden=!visible.length && !canAdd;
  };
  section.append(rows);
  if (canAdd) {
    const available=attacker
      ? {brainDamage:effects.brainDamage,rezDamage:effects.rezDamage,statModifier:effects.statModifier,actionModifier:effects.actionModifier,destroyProgram:effects.destroyProgram}
      : {checkModifier:effects.checkModifier,brainReduction:effects.brainReduction,actionModifier:effects.actionModifier};
    const options=available as Partial<Record<EffectType,string>>;
    let selected:EffectType=attacker ? "brainDamage" : "checkModifier";
    const add=document.createElement("div");
    add.className="pnt-add-effect";
    const choose=select(options as Record<EffectType,string>,selected,value=>{selected=value;});
    add.append(field("Effect type",choose),button("Add effect",()=>{
      const effect=newEffect(selected);
      if (!attacker && effect.operation==="actionModifier") effect.target="self";
      if (!data.targets.includes(effect.target)) data.targets.push(effect.target);
      data.outcomes.push(effect);
      change();draw();
    }));
    section.append(add);
  }
  draw();
  return section;
}
