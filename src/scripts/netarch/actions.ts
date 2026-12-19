import {forward,remoteGM,serialize} from "../gm-edits.js";
import { isNetworkColor, NETWORK_COLOR_PATH } from "../network.js";
import {assertStoredChanges} from "./persistence.js";
import type {Audience, Discovery, Pulse, APChanges, APDetails} from "./data.js";
import { activeGM } from "./templates.js";
import { accessPointTypes, typeImage } from "./types.js";
import { MODULE_ID, TYPES, iconPath } from "./constants.js";
import { apData, architectureColor, blankDiscovery, discoveryRunnerUsers, isAP, mergeDiscovery, pulseProgress } from "./model.js";
import { setting, pulseCount } from "./settings.js";

export function requireGM() {
  if (!game.user?.isGM) throw new Error("Only a GM can manage access points.");
}

export const serverNow = () => Number.isFinite(game.time?.serverTime) ? game.time!.serverTime : Date.now();
export function colorFor(uuid: string | undefined, scene: Scene | null = typeof canvas === "undefined" ? null : canvas?.scene ?? null) {
  const local = scene?.flags?.[MODULE_ID]?.unassignedColor;
  if (!uuid && isNetworkColor(local)) return local;
  const item = uuid && typeof fromUuidSync === "function" ? fromUuidSync(uuid) : undefined;
  const identity = item && foundry.utils.getProperty(item, NETWORK_COLOR_PATH);
  if (isNetworkColor(identity)) return identity;
  return architectureColor(uuid, setting("netarchColors")?.entries ?? []);
}

export async function saveUnassignedColor(scene: Scene, color: string) {
  requireGM();
  if (scene?.documentName !== "Scene") throw new Error("Choose a scene first.");
  if (!isNetworkColor(color)) throw new Error("Choose a valid color.");
  await scene.setFlag(MODULE_ID, "unassignedColor", color);
  assertStoredChanges(scene, {[`flags.${MODULE_ID}.unassignedColor`]: color});
}

export function architectures() {
  const found = new Map<string, Item>();
  const add = (item: Item) => { if (String(item.type) === "netarch") found.set(item.uuid, item); };
  for (const item of game.items!) add(item);
  for (const actor of game.actors!) for (const item of actor.items) add(item);
  for (const token of canvas?.scene?.tokens ?? []) for (const item of token.actor?.items ?? []) add(item);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function audienceFor(mode: string, runner: TokenDocument | null) {
  if (mode === "all") return { public: true, users: [] };
  if (mode !== "runner") throw new Error("Choose a valid audience.");
  if (!runner?.actor || isAP(runner)) throw new Error("Choose the Netrunner token for a private reveal or pulse.");
  const users = game.users!.filter((user) => !user.isGM
    && runner.actor!.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)).map((user) => user.id);
  if (!users.length) throw new Error("The selected Netrunner has no player owners. Assign its player ownership first.");
  return { public: false, users };
}

export function makePulse(audience: Audience | null, overrides: Partial<Pulse> = {}): Pulse {
  if (!audience) throw new Error("A pulse requires recipients.");
  return {
    id: foundry.utils.randomID(), started: serverNow(),
    duration: Math.max(400, Math.min(5000, Number(setting("pulseDuration")) * 1000 || 1400)),
    count: pulseCount(), loop: false, audience, ...overrides,
  };
}

function checkedDocuments(documents: TokenDocument[]) {
  requireGM();
  const unique = [...new Map(documents.map((doc) => [doc.uuid, doc])).values()];
  if (!unique.length) throw new Error("Select at least one access point.");
  if (unique.some((doc) => !isAP(doc) || !doc.parent || doc.parent.documentName !== "Scene")) {
    throw new Error("Only placed access point tokens can be managed here.");
  }
  return unique;
}

async function updateGroups(documents: TokenDocument[], changes: (doc: TokenDocument) => Record<string, unknown>) {
  const groups = new Map<Scene, Record<string, unknown>[]>();
  for (const doc of documents) {
    if (!groups.has(doc.parent!)) groups.set(doc.parent!, []);
    groups.get(doc.parent!)!.push({ _id: doc.id, hidden: true, ...changes(doc) });
  }
  for (const [scene, updates] of groups) {
    // Foundry may expand or prune the submitted patches in place.
    await scene.updateEmbeddedDocuments("Token", structuredClone(updates));
    for (const update of updates) assertStoredChanges(scene.tokens.get(String(update._id)), update);
  }
}

type RevealOptions={runner?:TokenDocument|null;audience?:string;pulseAudience?:string;pulse?:boolean};
export type APOperation={action:"reveal"|"hide"|"pulse"|"stop"|"controls";runner?:string;changes?:APChanges;
  options?:Omit<RevealOptions,"runner">};

async function editPoints(documents:TokenDocument[],operation:APOperation,runner?:TokenDocument|null) {
  const docs=checkedDocuments(documents);
  const keys=docs.map(doc=>doc.uuid);
  if (remoteGM()) {
    await forward({kind:"points",documents:keys,operation:{...operation,runner:runner?.uuid}});
    return docs.length;
  }
  return serialize(keys,async()=>{
    const current=checkedDocuments(docs.map(doc=>doc.parent!.tokens.get(doc.id!)!));
    switch(operation.action) {
      case "reveal": return reveal(current,{...operation.options,runner});
      case "hide": return hide(current);
      case "stop": return stop(current);
      case "pulse": return pulsePoints(current,{...operation.options,runner});
      case "controls": return controls(current,operation.changes!,{runner});
      default: throw Error("Unknown AP action.");
    }
  });
}
export async function applyRemoteAP(uuids:string[],op:APOperation) {
  const docs=await Promise.all(uuids.map(uuid=>fromUuid(uuid)));
  const runner=op.runner ? await fromUuid(op.runner) : null;
  if (!docs.every(doc=>doc instanceof TokenDocument) || op.runner && !(runner instanceof TokenDocument)) throw Error("AP or runner unavailable.");
  await editPoints(docs,op,runner as TokenDocument|null);
}
export const revealAPs=(docs:TokenDocument[],{runner,...options}:RevealOptions={})=>editPoints(docs,{action:"reveal",options},runner);
export const pulseAPs=(docs:TokenDocument[],{runner,...options}:Pick<RevealOptions,"runner"|"audience">={})=>editPoints(docs,{action:"pulse",options},runner);
export const hideAPs=(docs:TokenDocument[])=>editPoints(docs,{action:"hide"});
export const stopPulses=(docs:TokenDocument[])=>editPoints(docs,{action:"stop"});
export const applyAPControls=(docs:TokenDocument[],changes:APChanges,{runner}:Pick<RevealOptions,"runner">={})=>
  editPoints(docs,{action:"controls",changes:{...changes}},runner);

async function reveal(documents: TokenDocument[], { runner = null, audience = "all", pulseAudience = "all", pulse = setting("autoPulse") }: {runner?: TokenDocument | null; audience?: string; pulseAudience?: string; pulse?: boolean} = {}) {
  const docs = checkedDocuments(documents);
  const recipients = audienceFor(audience, runner);
  const pulseRecipients = pulse ? audienceFor(pulseAudience, runner) : null;
  await updateGroups(docs, (doc) => ({
    [`flags.${MODULE_ID}.discovery`]: mergeDiscovery(apData(doc).discovery, recipients, runner?.uuid),
    [`flags.${MODULE_ID}.pulse`]: pulse ? makePulse(pulseRecipients) : apData(doc).pulse ?? null,
  }));
  return docs.length;
}

async function hide(documents: TokenDocument[]) {
  const docs = checkedDocuments(documents);
  await updateGroups(docs, () => ({ [`flags.${MODULE_ID}.discovery`]: blankDiscovery(), [`flags.${MODULE_ID}.pulse`]: null }));
  return docs.length;
}

async function pulsePoints(documents: TokenDocument[], { runner = null, audience = "all" }: {runner?: TokenDocument | null; audience?: string} = {}) {
  const docs = checkedDocuments(documents).filter((doc) => apData(doc).discovery?.revealed);
  if (!docs.length) throw new Error("Reveal an access point before pulsing it.");
  const recipients = audienceFor(audience, runner);
  await updateGroups(docs, () => ({ [`flags.${MODULE_ID}.pulse`]: makePulse(recipients) }));
  return docs.length;
}

async function stop(documents: TokenDocument[]) {
  const docs = checkedDocuments(documents);
  await updateGroups(docs, () => ({ [`flags.${MODULE_ID}.pulse`]: null }));
  return docs.length;
}

export async function saveAP(doc: TokenDocument, { name, type, netarch, unassignedColor }: APDetails) {
  requireGM();
  if (!isAP(doc)) throw new Error("This token is not an access point.");
  name = String(name ?? "").trim();
  if (!name || name.length > 120) throw new Error("Enter an AP name between 1 and 120 characters.");
  if (!accessPointTypes().some((entry) => entry.id === type) && type !== apData(doc).type) throw new Error("Choose a valid access point type.");
  if (netarch && netarch !== apData(doc).netarch) {
    const item = await fromUuid(netarch) as Item | null;
    if (item?.documentName !== "Item" || String(item.type) !== "netarch") throw new Error("Choose an existing NET Architecture.");
  }
  const scene=doc.parent;
  const changeUnassignedColor=!netarch && unassignedColor!==undefined;
  if (changeUnassignedColor && (scene?.documentName!=="Scene" || !isNetworkColor(unassignedColor))) throw new Error("Choose a valid unassigned access point color.");
  const updates: Record<string, unknown> = { name, [`flags.${MODULE_ID}.type`]: type, [`flags.${MODULE_ID}.netarch`]: netarch || "" };
  if (type !== apData(doc).type && (accessPointTypes({ includeDisabled: true }).some((entry) => entry.img === doc.texture.src) || TYPES.some((entry) => iconPath(entry.id) === doc.texture.src))) updates["texture.src"] = typeImage(type);
  await doc.update(structuredClone(updates));
  assertStoredChanges(doc, updates);
  if (changeUnassignedColor && scene && colorFor("",scene)!==unassignedColor) await saveUnassignedColor(scene,unassignedColor);
}

async function controls(documents: TokenDocument[], changes: APChanges, { runner = null }: {runner?: TokenDocument | null} = {}) {
  const docs = checkedDocuments(documents);
  const { reveal, pulse, showName } = changes;
  if (showName !== undefined && typeof showName !== "boolean") throw new Error("Invalid AP name option.");
  if (reveal !== undefined && !["runner", "all", "hidden", "removeRunner"].includes(reveal)) throw new Error("Invalid reveal option.");
  if (pulse !== undefined && !["five", "loop", "off"].includes(pulse)) throw new Error("Invalid pulse option.");
  if (reveal === undefined && pulse === undefined && showName === undefined) return 0;
  const recipients = reveal && !["hidden", "removeRunner"].includes(reveal) ? audienceFor(reveal, runner) : null;
  const discoveries = new Map<string, Discovery>();
  if (reveal === "removeRunner" && !runner) throw new Error("Choose the Netrunner token to remove access.");
  for (const doc of docs) {
    if (reveal === "runner" || reveal === "removeRunner") discoveries.set(doc.uuid, await privateDiscovery(doc, runner, recipients));
  }
  const startPulse = pulse === "five" || pulse === "loop";
  if (startPulse && docs.some((doc) => reveal === "hidden" || (reveal === "removeRunner" && !discoveries.get(doc.uuid)?.revealed) || (!reveal && !apData(doc).discovery?.revealed))) {
    throw new Error("Reveal every selected AP before pulsing, or choose a reveal option together with the pulse.");
  }
  const pulseRecipients = startPulse ? audienceFor("all", runner) : null;
  await updateGroups(docs, (doc) => {
    const updates: Record<string, unknown> = {};
    if (showName !== undefined) updates[`flags.${MODULE_ID}.showName`] = showName;
    if (reveal !== undefined) updates[`flags.${MODULE_ID}.discovery`] = discoveries.get(doc.uuid) ?? (recipients
      ? mergeDiscovery(blankDiscovery(), recipients, runner?.uuid) : blankDiscovery());
    if (reveal === "hidden" || (reveal === "removeRunner" && !discoveries.get(doc.uuid)?.revealed) || pulse === "off") updates[`flags.${MODULE_ID}.pulse`] = null;
    else if (startPulse) updates[`flags.${MODULE_ID}.pulse`] = makePulse(pulseRecipients, { loop: pulse === "loop" });
    return updates;
  });
  return docs.length;
}

export async function updateActivePulseSpeed(seconds: number) {
  if (!game.user!.isGM || activeGM()?.id !== game.user!.id) return;
  const duration = Math.max(400, Math.min(5000, Number(seconds) * 1000 || 1400));
  const now = serverNow();
  const docs = Array.from(game.scenes!).flatMap((scene) => scene.tokens.contents)
    .filter((doc) => isAP(doc) && apData(doc).discovery?.revealed && pulseProgress(apData(doc).pulse, now) !== null);
  await serialize(docs.map(doc=>doc.uuid),()=>updateGroups(docs.filter(doc=>
    doc.parent?.tokens.get(doc.id!)===doc && pulseProgress(apData(doc).pulse,serverNow())!==null),doc=>{
    const pulse = apData(doc).pulse!;
    const completed = (now - pulse.started) / pulse.duration;
    return {
      [`flags.${MODULE_ID}.pulse.duration`]: duration,
      [`flags.${MODULE_ID}.pulse.started`]: now - completed * duration,
    };
  }));
}
async function privateDiscovery(doc: TokenDocument, runner: TokenDocument | null, recipients: Audience | null) {
  if (!runner) throw new Error("Choose a Netrunner token.");
  const previous = apData(doc).discovery;
  if (!recipients && (!previous?.revealed || previous.public || !previous.runners?.includes(runner.uuid))) {
    return previous ? { ...previous, runnerUsers: [...discoveryRunnerUsers(previous)] } : blankDiscovery();
  }
  const old = previous?.revealed && !previous.public ? previous : blankDiscovery();
  const runnerUsers = discoveryRunnerUsers(old);
  for (const uuid of old.runners ?? []) {
    if (runnerUsers.has(uuid)) continue;
    const [,sceneId,,tokenId]=uuid.split(".");
    const token = sceneId && tokenId && game.scenes?.get(sceneId)?.tokens.get(tokenId) || await fromUuid(uuid) as TokenDocument | null;
    runnerUsers.set(uuid, token?.actor ? game.users!.filter((user) => !user.isGM && token.actor!.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)).map((user) => user.id) : []);
  }
  if (recipients) {
    return mergeDiscovery({ ...old, runnerUsers: [...runnerUsers] }, recipients, runner.uuid);
  }
  const removed = new Set(runnerUsers.get(runner.uuid) ?? []);
  runnerUsers.delete(runner.uuid);
  const retained = new Set([...runnerUsers.values()].flat());
  const users = (old.users ?? []).filter((id) => !removed.has(id) || retained.has(id));
  const runners = (old.runners ?? []).filter((uuid) => uuid !== runner.uuid);
  return users.length ? { ...old, users, runners, runnerUsers: [...runnerUsers] } : blankDiscovery();
}
