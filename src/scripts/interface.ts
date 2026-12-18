import { networkFor, networkName } from "./network.js";
import {registerJackInitiative} from "./jack-initiative.js";
import {smithyOptions} from "./deck-actions.js";
import { accessPointData, accessPointOptions, ALLOW_STEALTH_NETRUNNING, AP_OUT_OF_RANGE, architectureDiscovered, entryOptions, entryAllowed, eligibleBody, entryBlockReason, NO_AP_SIGHT, requiresAccessPoint, stealthNetrunningAllowed } from "./access.js";

import { missingCards, clearLinks, createNetArch, deleteNetArch, endRunnerConnection, jackOutReason, linkArchitectureHere, linksFor, netActionLabel, runnersFor, runCommand, runFor, suggestedNetArchName, setAccessPointRequired, setJackInAllowed, setPlayerVisibility, visibleToPlayers } from "./run.js";
import { confirmAction } from "./confirmation.js";
import { openNetCatalog } from "./net-catalog.js";
import { rollInterfaceAbility } from "./native-net.js";

declare module "fvtt-types/configuration" {
  namespace Hooks {
    interface HookConfig {
      getSceneControlButtons: (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => void;
    }
  }
}

const moduleId = "pneuma-nettools";
let dashboard: RunPanel | null = null;
let busy = false;
let netView: {
  sceneId: string;
  meatspaceUuid: string;
  userId: string;
  bodyUuid?: string;
  watching: boolean;
  hasPlayerRunner: boolean;
} | undefined;

function report(error: unknown) {
  ui.notifications?.error(error instanceof Error ? error.message : String(error));
}

let scheduled=false;
function refreshPanel() {
  if (scheduled || !dashboard?.rendered) return;
  scheduled=true;
  queueMicrotask(()=>{
    scheduled=false;
    if (dashboard?.rendered) void dashboard.render().catch(report);
  });
}

async function doAction(task: () => Promise<unknown>) {
  if (busy) return;
  busy = true;
  refreshPanel();
  try {
    await task();
  } catch (error) {
    report(error);
  } finally {
    busy = false;
    refreshPanel();
  }
}

function button(parent: HTMLElement, label: string, action: () => Promise<unknown>, disabled = false) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.disabled = busy || disabled;
  node.addEventListener("click", () => void doAction(action));
  parent.append(node);
  return node;
}

const admissionFlags = ["allowJackIn","requireAccessPoint","playerListed"].map(key=>`flags.${moduleId}.${key}`);
const spectatorFields = [`flags.${moduleId}.-=visibility`,`flags.${moduleId}.run.watchers`,`flags.${moduleId}.run.grants`];

function changesAdmissionOnly(changes?: object) {
  if (!changes) return false;
  const keys = Object.keys(foundry.utils.flattenObject(changes));
  return keys.some(key=>admissionFlags.includes(key)) && keys.every(key=>
    key === "_id" || key.startsWith("_stats.") || admissionFlags.includes(key) || spectatorFields.includes(key) ||
    key === "ownership" || key.startsWith("ownership."));
}

function admissionToggle(text: string, read: () => boolean, save: (value: boolean) => Promise<void>) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "checkbox";
  let pending: boolean | undefined;
  const sync = () => { input.checked = pending ?? read(); };
  sync();
  input.addEventListener("change",async()=>{
    if (pending !== undefined) { sync(); return; }
    pending = input.checked;
    input.setAttribute("aria-busy","true");
    try {
      await save(pending);
    } catch (error) {
      report(error);
    } finally {
      pending = undefined;
      input.removeAttribute("aria-busy");
      sync();
    }
  });
  label.append(input," "+text);
  return {label,sync};
}

function message(parent: HTMLElement, text: string) {
  const node = document.createElement("p");
  node.textContent = text;
  parent.append(node);
}

function group(parent: HTMLElement, title: string) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = title;
  fieldset.append(legend);
  parent.append(fieldset);
  return fieldset;
}

function picker(parent: HTMLElement, name: string, label: string, choices: Map<string, string>, current?: string) {
  const row = document.createElement("label");
  row.className = "form-group";
  row.append(label);
  const select = document.createElement("select");
  select.name = name;
  select.required = true;
  select.append(new Option("Choose…", ""));
  for (const [uuid, text] of [...choices].sort((a, b) => a[1].localeCompare(b[1]))) {
    const selected = uuid === current;
    select.add(new Option(text, uuid, selected, selected));
  }
  row.append(select);
  parent.append(row);
  return select;
}

function architectureItems() {
  const items = new Map<string, Item>();
  const collect = (item: Item) => { if (String(item.type) === "netarch") items.set(item.uuid, item); };
  for (const item of game.items ?? []) collect(item);
  for (const actor of game.actors ?? []) for (const item of actor.items) collect(item);
  // NET Tools access points may point to a synthetic actor's embedded architecture.
  for (const worldScene of game.scenes ?? []) {
    for (const token of worldScene.tokens) {
      if (!token.actorLink) for (const item of token.actor?.items ?? []) collect(item);
    }
  }
  return items;
}

function architectureNames(items: Map<string, Item>) {
  return new Map([...items].map(([uuid, item]) => [uuid, item.parent ? `${item.name} (${item.parent.name})` : item.name]));
}

async function promptForNetArch(meatspace: Scene) {
  const content = document.createElement("div");
  const label = document.createElement("label");
  label.className = "form-group";
  const input = document.createElement("input");
  input.type = "text";
  input.name = "netarchName";
  input.defaultValue = suggestedNetArchName(meatspace);
  input.required = true;
  label.append("NetArch name",input);
  content.append(label);
  const form: unknown = await foundry.applications.api.DialogV2.wait({
    window:{title:"Create NetArch"}, content, modal:true, rejectClose:false,
    buttons:[
      {action:"cancel",label:"Cancel"},
      {action:"create",label:"Create",default:true,callback:(_event,button)=>new FormData(button.form ?? undefined)},
    ],
  });
  if (form instanceof FormData) await createNetArch(meatspace,String(form.get("netarchName") ?? ""));
}

async function editLinks(scene: Scene) {
  if (!game.user?.isGM || runFor(scene)) return;
  const items = architectureItems();
  if (!items.size) throw Error("Create a NET Architecture first.");
  const content = document.createElement("div");
  for (const net of game.scenes ?? []) {
    const links = linksFor(net);
    if (links) items.delete(links.architectureUuid);
  }
  if (!items.size) throw Error("All available NetArchs are already linked.");
  const selected = items.size === 1 ? [...items.keys()][0] : undefined;
  picker(content,"netarch","NET Architecture",architectureNames(items),selected);
  message(content,"An existing NET map will be linked. If the architecture has no map, NETTools will create one.");
  const uuid = await foundry.applications.api.DialogV2.prompt({
    window:{title:"Link NetArch"}, content, rejectClose:false,
    ok:{label:"Link here", callback:(_event: Event, confirm: HTMLButtonElement) =>
      String(new FormData(confirm.form ?? undefined).get("netarch") ?? "")},
  });
  if (uuid == null) return;
  const architecture = items.get(String(uuid));
  if (!architecture) throw Error("Choose a NET Architecture.");
  await linkArchitectureHere(scene,architecture);
  ui.notifications?.info(architecture.name+" is linked to "+scene.name+".");
}

function bodiesOn(scene: Scene, user: User): TokenDocument[] {
  const controlled = (canvas?.tokens?.controlled ?? []).map(token => token.document).filter(doc =>
    doc.parent?.id === scene.id && doc.actor?.testUserPermission(user, "OWNER"));
  if (controlled.length) return controlled;
  const assigned = user.character?.id;
  return assigned ? scene.tokens.filter(doc => doc.actorId === assigned && !!doc.actor?.testUserPermission(user, "OWNER")) : [];
}

function findMeatspace(net: Scene) {
  const uuid = linksFor(net)?.meatspaceSceneUuid;
  const meatspace = game.scenes?.find(scene => scene.uuid === uuid);
  if (!meatspace) throw new Error("The linked meatspace scene is unavailable.");
  return meatspace;
}

export async function view(scene: Scene, tokenId?: string) {
  if (canvas?.scene?.id !== scene.id) {
    const result = await scene.view();
    if (typeof result === "number") throw new Error(`Could not view ${networkName(scene)}. Check the scene permissions.`);
  }
  const token = tokenId ? scene.tokens.get(tokenId)?.object : undefined;
  if (token?.isOwner && token.isVisible) token.control({ releaseOthers: true });
}

function updateNetView() {
  const scene = canvas?.scene ?? game.scenes?.viewed;
  const userId = game.user?.id;
  const previous = netView;
  const meatspaceUuid = scene && linksFor(scene)?.meatspaceSceneUuid;
  const runners = scene && meatspaceUuid ? runnersFor(scene) : [];
  const mine=runners.filter(member=>!member.resident && member.userId===userId);
  const runner=mine.find(member=>member.bodyUuid===previous?.bodyUuid) ?? mine[0];
  const watching = !!userId && !!runners[0]?.watchers.includes(userId);
  const hasPlayerRunner = runners.some(member => !member.netOwner && !game.users?.get(member.userId)?.isGM);
  netView = scene?.id && userId && meatspaceUuid && (runner || watching) ? {
    sceneId: scene.id, meatspaceUuid, userId, bodyUuid: runner?.bodyUuid, watching, hasPlayerRunner,
  } : undefined;

  if (!previous || previous.sceneId !== scene?.id || previous.userId !== userId) return;
  const runnerLeft = previous.bodyUuid && !runner;
  const spectatorsLeave = previous.watching && !runner && (!watching || (previous.hasPlayerRunner && !hasPlayerRunner));
  if (!runnerLeft && !spectatorsLeave) return;

  const meatspace = game.scenes?.find(candidate => candidate.uuid === previous.meatspaceUuid && candidate.visible!==false) ?? game.scenes?.active;
  if (!meatspace) return;
  const body = runnerLeft ? meatspace.tokens.find(token => token.uuid === previous.bodyUuid) : undefined;
  void view(meatspace,body?.id ?? undefined).catch(report);
}

async function jackIn(net: Scene, body: TokenDocument, ap?: TokenDocument, stealth=false) {
  if (await runCommand(net, stealth ? "joinStealth" : "join", body, ap)===false) return;
  const runner = runnersFor(net).find(member=>member.bodyUuid===body.uuid);
  await view(net, runner?.avatarId);
}

type EntryPoint = ReturnType<typeof entryOptions>[number] & {body:TokenDocument};

async function enterArchitecture(entries: EntryPoint[], stealth=false) {
  const first = entries[0];
  if (!first) return;
  if (entries.length === 1) return jackIn(first.netScene,first.body,first.accessPoint,stealth);
  const content = document.createElement("div");
  const choices = new Map(entries.map((entry,index)=>{
    const point=entry.accessPoint;
    const name=point && (game.user?.isGM || accessPointData(point)?.showName ? point.name : "Access Point "+(index+1));
    return [String(index),[networkName(entry.netScene),entry.body.name,name].filter(Boolean).join(" - ")];
  }));
  picker(content,"entry","Runner and access point",choices,"0");
  const label=stealth ? "Jack In (Stealth)" : "Jack In";
  await foundry.applications.api.DialogV2.prompt({
    window:{title:label}, content, rejectClose:false,
    ok:{label, callback:async (_event:Event, confirm:HTMLButtonElement)=>{
      const key = String(new FormData(confirm.form ?? undefined).get("entry"));
      const entry = choices.has(key) && entries[Number(key)];
      if (!entry) throw Error("Choose a runner and access point.");
      await jackIn(entry.netScene,entry.body,entry.accessPoint,stealth);
    }},
  });
}

export type InterfaceAction = {label:string; icon:string; reason?:string; action:(event?:MouseEvent)=>Promise<unknown>};

const reachableEntry = (entry: EntryPoint) => !entry.blockedSight && !entry.outOfRange;

function jackInActions(net: Scene, entries: EntryPoint[], destination="",unavailable="Select an eligible runner."): [InterfaceAction] | [InterfaceAction, InterfaceAction] {
  const reachable = entries.filter(reachableEntry);
  const blocked = reachable.length ? undefined : entries.some(point=>point.blockedSight) ? NO_AP_SIGHT
    : entries.some(point=>point.outOfRange) ? AP_OUT_OF_RANGE : undefined;
  const reason = !entryAllowed(net) ? "The GM has closed this architecture to Jack In."
    : reachable.length ? undefined : blocked ?? (requiresAccessPoint(net) ? "No known Access Point in range." : unavailable);
  const label = blocked === NO_AP_SIGHT ? NO_AP_SIGHT+destination
    : "Jack In"+destination+(blocked === AP_OUT_OF_RANGE ? " (out of range)" : "");
  const join = {label,icon:"fa-network-wired",reason,action:()=>enterArchitecture(reachable)};
  if (!stealthNetrunningAllowed()) return [join];
  return [join,{label:"Jack In (Stealth)"+destination,icon:"fa-user-secret",reason,action:()=>enterArchitecture(reachable,true)}];
}

function appendJackIn(parent: HTMLElement, net: Scene, entries: EntryPoint[]) {
  const [join, stealth] = jackInActions(net, entries);
  const joinButton = button(parent,join.label,join.action,!!join.reason);
  if (join.reason) joinButton.title = join.reason === NO_AP_SIGHT ? "A wall blocks the runner's line of sight to the access point." : join.reason;
  if (!stealth) return [joinButton];
  const stealthButton = button(parent,stealth.label,stealth.action,!!stealth.reason);
  stealthButton.title = joinButton.title || "Costs 2 NET Actions and contests Watchers' Interface.";
  return [joinButton,stealthButton];
}

export function accessPointInterface(point: TokenDocument, user: User) {
  const scene = point.parent;
  if (!scene) return [];
  const controlled = (canvas?.tokens?.controlled ?? []).map(token=>token.document)
    .filter(body=>body.parent===scene && body!==point && !accessPointData(body)?.accessPoint);
  const assigned = scene.tokens.filter(token=>!!user.character && token.actorId===user.character.id);
  const connected=new Set(Array.from(game.scenes ?? []).flatMap(net=>runnersFor(net).map(member=>member.bodyUuid)));
  const available=(body:TokenDocument)=>!body.uuid || !connected.has(body.uuid);
  let blocked: ReturnType<typeof options> = [];
  function options(bodies: TokenDocument[]) {
    return bodies.filter(available).flatMap(body=>accessPointOptions(body,user)
      .filter(entry=>entry.accessPoint===point).map(entry=>({...entry,body})));
  }
  for (const bodies of controlled.length ? [controlled] : [assigned,Array.from(scene.tokens)]) {
    const entries = options(bodies);
    const reachable = entries.filter(reachableEntry);
    if (reachable.length) return jackInActions(reachable[0]!.netScene,reachable);
    if (!blocked.length) blocked = entries;
  }
  if (blocked.length) return jackInActions(blocked[0]!.netScene,blocked);
  const reason=controlled.length && !controlled.some(available) ? "The selected runner is already jacked in." : "Select an eligible Netrunner in range.";
  const actions: InterfaceAction[] = [
    {label:"Jack In",icon:"fa-network-wired",reason,action:async()=>{}},
  ];
  if (stealthNetrunningAllowed()) actions.push(
    {label:"Jack In (Stealth)",icon:"fa-user-secret",reason,action:async()=>{}});
  return actions;
}

export function runnerInterface(body: TokenDocument): InterfaceAction[] {
  const user = game.user;
  if (!user || !body.actor?.testUserPermission(user,"OWNER")) return [];
  for (const scene of game.scenes ?? []) {
    const run = runnersFor(scene).find(member=>!member.resident && member.bodyUuid===body.uuid);
    if (!run) continue;
    const connectedUser=run.userId===user.id;
    if (!connectedUser && !user.isGM) return [];
    const exit:InterfaceAction={label:"Jack Out",icon:"fa-right-from-bracket",reason:jackOutReason(scene,run.id),
      action:()=>runCommand(scene,connectedUser ? "out" : "safeOut",body,undefined,undefined,run.id)};
    return [
      ...smithyOptions(body),
      {label:"View NetSpace",icon:"fa-network-wired",action:()=>view(scene,run.avatarId)},
      exit,
      ...(connectedUser ? [{label:"Unsafe Jack Out",icon:"fa-triangle-exclamation",
        action:()=>runCommand(scene,"unsafeOut",body,undefined,undefined,run.id)}] : []),
    ];
  }
  if (!eligibleBody(body,user) || !body.parent) return [];
  const options = entryOptions(body,user);
  const jackInOptions = (game.scenes?.contents ?? []).filter(net=>
    linksFor(net)?.meatspaceSceneUuid===body.parent?.uuid && architectureDiscovered(net,user))
    .flatMap(net=>jackInActions(net,options.filter(point=>point.netScene===net).map(point=>({...point,body})),` to ${networkName(net)}`));
  return [
    ...smithyOptions(body),
    {label:"Scanner",icon:"fa-satellite-dish",action:event=>rollInterfaceAbility(body.actor!,body,"scanner",event)},
    ...jackInOptions,
  ];
}

export function shortcutActions(net:Scene,physical:Scene,user:User):(InterfaceAction & {direct?:boolean})[] {
  const members=runnersFor(net);
  const selected=runFor(net);
  const own=members.filter(member=>!member.resident && member.userId===user.id);
  const runner=own.find(member=>member.id===selected?.id) ?? own[0];
  if (runner) return [{direct:true,label:"View NetSpace",icon:"fa-network-wired",action:()=>view(net,runner.avatarId)}];
  const player=members.some(member=>!member.netOwner && !game.users?.get(member.userId)?.isGM);
  if (player && (user.isGM || visibleToPlayers(net))) {
    return [{direct:true,label:"Spectate",icon:"fa-eye",action:()=>user.isGM ? view(net) : viewRun(net,user)}];
  }
  if (requiresAccessPoint(net)) return [];
  const connected=new Set(Array.from(game.scenes ?? []).flatMap(scene=>runnersFor(scene).map(member=>member.bodyUuid)));
  const bodies=bodiesOn(physical,user);
  const available=bodies.filter(body=>!connected.has(body.uuid));
  const entries=available.filter(body=>eligibleBody(body,user))
    .map(body=>({body,netScene:net}));
  const reason=!bodies.length ? "Select a runner you control on the Meatspace map."
    : !available.length ? "Already connected to another architecture."
    : !entries.length && available.length===1 ? entryBlockReason(available[0]!,user) : undefined;
  return jackInActions(net,entries,"",reason);
}

async function viewRun(net: Scene, user: User) {
  const run = runFor(net);
  if (!run) throw Error("Nobody is jacked into this architecture.");
  const isRunner = run.userId === user.id;
  if (!isRunner) {
    if (!visibleToPlayers(net)) throw Error("This architecture is no longer visible to players.");
    await runCommand(net,"watch");
  }
  const current = runFor(net);
  if (!current || current.id !== run.id || (!isRunner && (!visibleToPlayers(net) || !current.watchers.includes(user.id!)))) return;
  await view(net,isRunner ? current.avatarId : undefined);
}

function showRun(parent: HTMLElement, net: Scene, here: Scene, user: User) {
  const run = runFor(net);
  if (!run) return;
  const isRunner = run.userId === user.id;
  const isWatcher = run.watchers.includes(user.id!);
  if (!user.isGM && !isRunner && !isWatcher) return;
  const members=runnersFor(net);
  const multiple=members.filter(member=>!member.resident && member.userId===user.id).length>1;
  for (const member of members) {
    if (member.netOwner && !user.isGM && member.userId!==user.id) continue;
    const name = net.tokens.get(member.avatarId)?.name ?? game.users?.get(member.userId)?.name ?? "Runner";
    message(parent, name + " · " + netActionLabel(net, member));
    if (user.isGM) button(parent,"End Run for "+name,()=>confirmEndRunner(net,member.id));
    if (member.userId!==user.id || member.resident) continue;
    const reason=jackOutReason(net,member.id);
    const suffix=multiple ? " · "+name : "";
    const exit=button(parent,"Jack Out"+suffix,()=>runCommand(net,"out",undefined,undefined,undefined,member.id),!!reason);
    exit.title=reason;
    button(parent,"Unsafe Jack Out"+suffix,()=>runCommand(net,"unsafeOut",undefined,undefined,undefined,member.id));
    if (multiple) button(parent,"View Runner"+suffix,()=>view(net,member.avatarId));
    if (here.uuid !== linksFor(net)?.meatspaceSceneUuid) button(parent, "View Meatspace"+suffix, () => {
      const meatspace = findMeatspace(net);
      return view(meatspace, meatspace.tokens.find(token => token.uuid === member.bodyUuid)?.id ?? undefined);
    });
  }
  if (isWatcher && !isRunner) button(parent, "Stop Watching", async () => {
    await runCommand(net, "leaveWatch");
    updateNetView();
  });
}

export async function confirmEndRunner(scene: Scene, runId: string) {
  if (await confirmAction("End NET run?","<p>Disconnect this runner from the architecture?</p>","End Run"))
    await endRunnerConnection(scene,runId);
}

function isMeatspaceScene(scene: Scene) {
  return !linksFor(scene) && !foundry.utils.getProperty(scene,"flags.pneuma-nettools.sourceArchitecture") &&
    !foundry.utils.getProperty(scene,"flags.pneuma-nettools.runMap");
}

class RunPanel extends foundry.applications.api.ApplicationV2 {
  private selectedMeatspace?: string;
  includesScene(scene:Scene|null|undefined) {
    if (!scene) return false;
    const here=canvas?.scene ?? game.scenes?.viewed;
    const host=this.selectedMeatspace ?? (here && (linksFor(here)?.meatspaceSceneUuid ?? here.uuid));
    return !!host && (scene.uuid===host || linksFor(scene)?.meatspaceSceneUuid===host);
  }
  private admissionControls = new Map<Scene, (() => void)[]>();

  syncAdmission(scene: Scene) {
    this.admissionControls.get(scene)?.forEach(sync=>sync());
  }
  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {
    id: "pneuma-nettools-run", window: { title: "NETTools", icon: "fa-solid fa-network-wired" },
    position: { width: 520, height: "auto" },
  };

  protected override async _renderHTML() {
    dashboard = this;
    this.admissionControls.clear();
    const content = document.createElement("div");
    content.className = "standard-form";
    const user = game.user, here = canvas?.scene ?? game.scenes?.viewed ?? game.scenes?.current;
    if (!user) return content;
    const list = group(content, "Linked NetArchs");
    const scenes = game.scenes?.contents ?? [];
    const currentHost = here && (linksFor(here)?.meatspaceSceneUuid ?? here.uuid);
    let hostUuid = currentHost;
    if (user.isGM) {
      const hosts = scenes.filter(isMeatspaceScene);
      const selected = hosts.find(scene=>scene.uuid===this.selectedMeatspace);
      this.selectedMeatspace = selected?.uuid;
      const select = picker(list,"meatspaceScene","Meatspace scene",new Map(hosts.map(scene=>[scene.uuid,scene.name])),selected?.uuid);
      select.required = false;
      select.options[0]!.text = "Current scene";
      select.addEventListener("change",()=>{
        this.selectedMeatspace = select.value || undefined;
        refreshPanel();
      });
      hostUuid = selected?.uuid ?? currentHost;
    }
    if (hostUuid) {
      const meatspace = scenes.find(scene=>scene.uuid === hostUuid);
      const connected = new Set((game.scenes?.contents ?? []).flatMap(net=>runnersFor(net).map(member=>member.bodyUuid)));
      const bodies = meatspace ? bodiesOn(meatspace,user).filter(body=>!connected.has(body.uuid)) : [];
      const showEntry=bodies.length>0 || !scenes.some(net=>runnersFor(net).some(member=>!member.resident && member.userId===user.id));
      const entries = user.isGM ? [] : bodies.flatMap(body=>entryOptions(body,user).map(entry=>({...entry,body})));
      const nets = (game.scenes?.contents ?? []).filter(net=>linksFor(net)?.meatspaceSceneUuid === hostUuid &&
        (runFor(net)?.userId===user.id || architectureDiscovered(net,user)));
      const cards = nets.map(net=>{
        const item = fromUuidSync(linksFor(net)!.architectureUuid);
        const network=networkFor(net);
        const name = (!user.isGM && network?.publicName) || (typeof item?.name === "string" ? item.name : net.name);
        const image = network?.logo || item instanceof Item && item.img || net.thumb;
        return {net,name,image};
      }).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
      message(list, meatspace?.name ?? here?.name ?? "");
      const rows = document.createElement("ul");
      rows.className = "pnt-netarch-list";
      rows.setAttribute("aria-label", "NetArchs");
      list.append(rows);
      for (const {net,name,image} of cards) {
        const run = runFor(net), visible = visibleToPlayers(net);
        const row = document.createElement("li");
        row.className = "pnt-netarch-row";
        const title = document.createElement("strong");
        title.textContent = name;
        const heading = document.createElement("div");
        heading.className = "pnt-netarch-heading";
        const thumbnail = document.createElement("img");
        thumbnail.alt = "";
        thumbnail.width = thumbnail.height = 48;
        Object.assign(thumbnail.style, {width:"48px",height:"48px",minWidth:"48px",maxWidth:"48px",minHeight:"48px",maxHeight:"48px",flex:"0 0 48px",objectFit:"contain"});
        const fallback = "icons/svg/item-bag.svg";
        if (image) thumbnail.addEventListener("error",()=>{thumbnail.src=fallback;},{once:true});
        thumbnail.src = image || fallback;
        heading.append(thumbnail,title);
        row.setAttribute("aria-label", title.textContent);
        const actions = document.createElement("div");
        actions.className = "pnt-netarch-actions";
        row.append(heading,actions);
        rows.append(row);
        if (user.isGM) {
          actions.classList.add("pnt-netarch-gm-actions");
          for (const card of missingCards(net)) button(actions,"Review missing card · "+card.label,async()=>{
            if (await confirmAction("Dismiss missing NET card?",
              "<p>Check HP, REZ and applied effects first. This clears the pending step without applying damage or refunding actions. An unsafe exit will continue.</p>","Dismiss card"))
              await card.dismiss();
          });
          const toggles = [
            admissionToggle("Allow Jack In",()=>entryAllowed(net),value=>setJackInAllowed(net,value)),
            admissionToggle("Require AP",()=>requiresAccessPoint(net),value=>setAccessPointRequired(net,value)),
            admissionToggle("Allow spectators",()=>visibleToPlayers(net),value=>setPlayerVisibility(net,value)),
          ];
          for (const {label} of toggles) row.insertBefore(label,actions);
          const syncAdmission = toggles.map(({sync})=>sync);
          this.admissionControls.set(net,syncAdmission);
          button(actions,"Edit",async()=>{
            const item = await fromUuid(linksFor(net)!.architectureUuid);
            if (!(item instanceof Item)) throw Error("The linked architecture is unavailable.");
            const {openArchitectureEditor} = await import("./architecture-editor.js");
            await openArchitectureEditor(item);
          });
          button(actions,"ViewScene",()=>run?.userId === user.id ? viewRun(net,user) : view(net));
          button(actions,"Unlink",async()=>{
            const endRun = runnersFor(net).length > 0;
            if (endRun && !await confirmAction("Unlink NetArch?",
              "<p>One or more netrunners are jacked in. Continuing will jack out all connected netrunners and unlink this NetArch.</p>",
              "Jack Out and Unlink")) return;
            await clearLinks(net,endRun);
            // Once this scene loses its link, its canvas no longer identifies the dashboard's meatspace.
            if (meatspace && (canvas?.scene ?? game.scenes?.viewed)?.id === net.id) await view(meatspace);
          });
          button(actions,"Delete",async()=>{
            const architectureUuid = linksFor(net)?.architectureUuid;
            if (!architectureUuid) throw Error("This NET scene is no longer linked.");
            const warning = document.createElement("p");
            warning.textContent = `Delete ${name} and its NET scene? Any connected netrunners will be jacked out.`;
            if (!await confirmAction("Delete NetArch?",warning.outerHTML,"Delete NetArch")) return;
            if (meatspace && (canvas?.scene ?? game.scenes?.viewed)?.id === net.id) await view(meatspace);
            await deleteNetArch(net,architectureUuid);
          });
          if (showEntry) {
            let directButtons: HTMLButtonElement[] = [];
            const syncDirectEntry = () => {
              for (const control of directButtons) control.remove();
              const directEntries = bodies.filter(body=>eligibleBody(body,user)).map(body=>({netScene:net,body}));
              directButtons = requiresAccessPoint(net) ? [] : appendJackIn(actions,net,directEntries);
            };
            syncDirectEntry();
            syncAdmission.push(syncDirectEntry);
          }
        }
        if (!user.isGM && showEntry) {
          appendJackIn(actions,net,entries.filter(entry=>entry.netScene.id === net.id));
        }
        if (!user.isGM && (visible || run?.userId === user.id)) {
          const watch = button(actions,run?.userId === user.id ? "View Runner" : "View",()=>viewRun(net,user),!run || (net.id === here?.id && (run.userId === user.id || run.watchers.includes(user.id!))));
          if (!run) watch.title = "Available while a runner is jacked into this architecture.";
        }
        const viewed = here ?? meatspace;
        if (run && viewed) showRun(row,net,viewed,user);
      }
      if (!nets.length) message(list, user.isGM ? "No NetArchs are linked to this scene." : "No NetArchs are visible to you on this scene.");
      if (user.isGM && meatspace && isMeatspaceScene(meatspace)) {
        const toolbar = document.createElement("div");
        toolbar.className = "pnt-netarch-toolbar";
        list.append(toolbar);
        button(toolbar, "Create NetArch", () => promptForNetArch(meatspace));
        button(toolbar, "Link NetArch", () => editLinks(meatspace));
      }
    } else {
      message(list, "Open a scene to see its linked NetArchs.");
    }
    return content;
  }

  protected override _replaceHTML(result: HTMLElement, content: HTMLElement) {
    content.replaceChildren(result);
  }

  protected override _onClose(options: object) {
    if (dashboard === this) dashboard = null;
    super._onClose(options);
  }
}

function openPanel() {
  dashboard ??= new RunPanel();
  void dashboard.render({ force: true }).catch(report);
  if (dashboard.rendered) dashboard.bringToFront();
}

class NetCatalogMenu extends foundry.applications.api.ApplicationV2 {
  override async render(): Promise<this> {
    await openNetCatalog().catch(report);
    return this;
  }
}

export function registerInterface() {
  registerJackInitiative(async command=>{
    const net=game.scenes?.get(command.sceneId);
    const runner=net && runnersFor(net).find(member=>member.bodyUuid===command.bodyUuid);
    if (net && runner) await view(net,runner.avatarId);
  });
  game.settings!.register(moduleId, ALLOW_STEALTH_NETRUNNING, {
    name: "Allow Stealth Netrunning", hint: "Offer Jack In (Stealth) for two NET Actions. The runner must beat every Watcher's Interface roll to enter undetected.",
    scope: "world", config: true, type: Boolean, default: true, onChange: refreshPanel,
  });
  game.settings!.registerMenu(moduleId, "dashboard", {
    name: "NETTools", label: "Open NETTools", hint: "Join, watch, or leave a run. GMs can create and link NetArchs, manage entry and spectators, and end individual connections.",
    icon: "fa-solid fa-network-wired", type: RunPanel, restricted: false,
  });
  game.settings!.registerMenu(moduleId, "netCatalogMenu", {
    name: "NET Catalog", label: "Open NET Catalog", hint: "Manage NET Actions, Programs, NET Objects, Cyberdecks and Hardware.",
    icon: "fa-solid fa-book-open", type: NetCatalogMenu, restricted: true,
  });
  Hooks.on("getSceneControlButtons", (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
    const tools = controls.tokens?.tools;
    if (tools) tools[moduleId] = { name: moduleId, title: "NETTools", icon: "fa-solid fa-network-wired", button: true,
      order: Object.keys(tools).length, onChange: openPanel };
  });
  Hooks.on("canvasReady", updateNetView);
  Hooks.on("updateScene", (scene,changes) => {
    const viewed = canvas?.scene ?? game.scenes?.viewed;
    if (scene.id === viewed?.id) updateNetView();
    if (game.user?.isGM && changesAdmissionOnly(changes)) dashboard?.syncAdmission(scene);
    else refreshPanel();
  });
  Hooks.on("deleteChatMessage",message=>{
    if (dashboard?.rendered && game.user?.isGM && foundry.utils.getProperty(message,"flags."+moduleId)) refreshPanel();
  });
  for (const hook of ["canvasReady","controlToken","createScene","deleteScene"] as const) Hooks.on(hook,refreshPanel);
  for (const hook of ["createToken","updateToken","deleteToken","updateWall","createWall","deleteWall"] as const)
    Hooks.on(hook,(doc:TokenDocument|WallDocument)=>{if (dashboard?.rendered && dashboard.includesScene(doc.parent)) refreshPanel();});
  for (const hook of ["createItem","updateItem","deleteItem"] as const)
    Hooks.on(hook,(item:Item)=>{
      if (!dashboard?.rendered) return;
      if (["netarch","cyberdeck","role","itemUpgrade","gear","cyberware"].includes(String(item.type))) refreshPanel();
    });
  const combatChanged=(combat:Combat|null)=>{
    if (dashboard?.rendered && (!combat?.scene || dashboard.includesScene(combat.scene))) refreshPanel();
  };
  Hooks.on("updateCombat",combatChanged);
  Hooks.on("deleteCombat",combatChanged);
  Hooks.on("updateCombatant",row=>combatChanged(row.parent));
}
