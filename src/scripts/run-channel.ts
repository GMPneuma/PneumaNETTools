import type {NetRollOptions} from "./net-roll.js";

export const MODULE_ID = "pneuma-nettools";
const requestPath = "flags." + MODULE_ID + ".request";
const replyPath = "flags." + MODULE_ID + ".reply";

export interface Command {
  sceneId: string;
  edit?:import("./gm-edits.js").Edit;
  action: "quickhack" | "gmEdit" | "demonAction" | "enlistDemon" | "entryBonus" | "smithy" | "allowEntry" | "blockEntry" | "requireAP" | "allowDirectEntry" | "join" | "joinStealth" | "watch" | "leaveWatch" | "out" | "safeOut" | "unsafeOut" | "endRunner" | "grantActions" | "backdoor" | "act" | "defend" | "cancelExchange" | "publish" | "hide" | "linkHere" | "createHere" | "unlink" | "deleteArch" | "revealPathfinder";
  levels?:number;
  damageAction?:"roll"|"apply";
  bonus?: number;
  rollOptions?:NetRollOptions;
  activity?: {id:string; target?:string; program?:string; targetProgram?:string; deviceUuid?:string;
    sourceAvatar?:string; allowed?:string[]; disguise?:string};
  messageId?:string;
  missing?:boolean;
  architectureUuid?: string;
  endRun?: boolean;
  netArchName?: string;
  runId: string | null;
  turnKey: string;
  bodyUuid: string | null;
  accessPointUuid: string | null;
  total: number | null;
}

interface Request extends Command { id: string }
interface Reply { id: string; error: string | null; architectureUuid?: string }
let handler: (command: Command, user: User) => Promise<void | string>;
let barrier=Promise.resolve();
const locks=new Map<string,Promise<void>>();
const pending = new Map<string, (reply: Reply) => void>();

// Reserve every shared document before starting work. Unscoped maintenance waits for all lanes.
export function onGMQueue<T>(action:()=>Promise<T>,keys?:readonly string[]) {
  const resources=new Set(keys);
  const waits=resources.size ? Array.from(resources,key=>locks.get(key) ?? barrier) : [...locks.values()];
  const task=Promise.all([barrier,...waits]).then(()=>{
    if (!game.user?.isActiveGM) throw Error("An active GM is required to run NETTools.");
    return action();
  });
  const tail=task.then(()=>{},()=>{});
  if (!resources.size) barrier=tail;
  for (const key of resources) locks.set(key,tail);
  void tail.then(()=>{for (const key of resources) if (locks.get(key)===tail) locks.delete(key);});
  return task;
}

function bodyResources(uuid:string) {
  const parts=/^Scene\.([^.]+)\.Token\.([^.]+)$/.exec(uuid);
  const body=parts && game.scenes?.get(parts[1]!)?.tokens.get(parts[2]!);
  return body?.actorLink && body.actorId ? [uuid,"Actor."+body.actorId] : [uuid];
}

export function sceneResources(scene:Scene) {
  const keys=[scene.uuid || "Scene."+scene.id];
  const get=(path:string)=>foundry.utils.getProperty(scene,"flags."+MODULE_ID+"."+path);
  const architecture=get("links.architectureUuid") ?? get("sourceArchitecture");
  if (typeof architecture==="string") keys.push(architecture);
  const members=get("run.members") ?? (get("run") ? [get("run")] : []);
  for (const member of members as {combatId?:string;userId?:string;bodyUuid?:string}[]) {
    if (member.userId) keys.push("User."+member.userId);
    if (member.bodyUuid) keys.push(...bodyResources(member.bodyUuid));
    if (member.combatId) keys.push("Combat."+member.combatId);
  }
  const physical=get("links.meatspaceSceneUuid");
  const owner=get("ownerTokenId");
  const owners=get("ownerActorIds");
  if (Array.isArray(owners)) for (const id of owners) keys.push("Actor."+id);
  const actorId=typeof owner==="string" && scene.tokens.get(owner)?.actorId;
  if (actorId) keys.push("Actor."+actorId);
  if (typeof physical==="string" && get("run")) keys.push(physical);
  return keys;
}

function submit(command:Command,user:User) {
  if (command.action==="gmEdit") {
    if (!user.isGM || !command.edit) return Promise.reject(Error("Only a GM can edit NETTools settings and access points."));
    return import("./gm-edits.js").then(({applyRemote})=>applyRemote(command.edit!));
  }
  const scene=game.scenes?.get(command.sceneId);
  const admin=["linkHere","createHere","deleteArch","unlink"].includes(command.action);
  const keys=scene && !admin ? [...sceneResources(scene),"User."+user.id] : undefined;
  if (keys && typeof command.bodyUuid==="string") keys.push(...bodyResources(command.bodyUuid));
  if (keys && (command.action==="demonAction" || command.action==="enlistDemon" || command.action==="join" || command.action==="joinStealth")) {
    const physical=foundry.utils.getProperty(scene!,"flags."+MODULE_ID+".links.meatspaceSceneUuid");
    if (typeof physical==="string") {
      keys.push(physical);
      for (const combat of game.combats ?? []) if (combat.active && (combat.scene?.uuid===physical ||
        !combat.scene && combat.combatants.some(row=>row.token?.parent?.uuid===physical || "Scene."+row.sceneId===physical)))
        keys.push("Combat."+combat.id);
    }
  }
  return onGMQueue(()=>handler(command,user),keys);
}

const requests=new Map<string,Map<string,Promise<Reply>>>();
const completed=new Map<string,string[]>();
const retries=new Map<string,string>();
// A User update carries the submitting user's ID in Foundry's hook. Regular players can
// submit on their own User document even when they lack the Query Other Users permission.
export function registerCommands(process: typeof handler) {
  handler = process;
  Hooks.on("updateUser", (user, changes, _options, authorId) => {
    const get = (path: string) => foundry.utils.getProperty(changes, path);
    const response = get(replyPath);
    if (user.id === game.user?.id && authorId === game.users?.activeGM?.id && typeof response === "string") {
      let reply: Reply;
      try { reply = JSON.parse(response); } catch { return; }
      if (reply?.id) {
        const finish=pending.get(reply.id);
        if (finish) finish(reply);
        else for (const [signature,id] of retries) if (id===reply.id) retries.delete(signature);
      }
    }
    const json = get(requestPath);
    if (!game.user?.isActiveGM || authorId !== user.id || typeof json !== "string") return;
    let request: Request;
    try { request = JSON.parse(json); } catch { return; }
    if (!request || typeof request.id !== "string" || request.id.length > 64) return;
    const respond = (reply: Reply) => user.update({
      [replyPath]: JSON.stringify({...reply, attempt:foundry.utils.randomID()}),
    });
    const userId=user.id!;
    const history=requests.get(userId) ?? new Map<string,Promise<Reply>>();
    let work=history.get(request.id);
    if (!work) {
      const saved=foundry.utils.getProperty(user,replyPath);
      let prior:Reply|undefined;
      try {prior=typeof saved==="string" ? JSON.parse(saved) : undefined;} catch { /* Old reply. */ }
      work=prior?.id===request.id ? Promise.resolve(prior) :
        submit(request,user).then(architectureUuid=>({id:request.id,error:null,...(architectureUuid ? {architectureUuid} : {})}),
          error=>({id:request.id,error:String(error.message ?? error)}));
      history.set(request.id,work);
      requests.set(userId,history);
      void work.then(()=>{
        const recent=completed.get(userId) ?? [];
        recent.push(request.id);
        if (recent.length>64) history.delete(recent.shift()!);
        completed.set(userId,recent);
      });
    }
    void work.then(respond)
      .catch(error => console.error(MODULE_ID, error));
  });
}

export function sendCommand(command: Command & {action:"createHere"}): Promise<void | string>;
export function sendCommand(command: Command): Promise<void>;
export async function sendCommand(command: Command): Promise<void | string> {
  const user = game.user;
  if (!user || !game.users?.activeGM) throw Error("An active GM is required to run NETTools.");
  if (user.isActiveGM) return submit(command, user);
  if (pending.size) throw Error("Wait for the previous NET action to finish.");
  const signature=JSON.stringify(command);
  const id=retries.get(signature) ?? foundry.utils.randomID();
  return new Promise<void | string>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      retries.set(signature,id);
      if (retries.size>64) retries.delete(retries.keys().next().value!);
      reject(Error("The GM did not reply. Check the run before trying again."));
    }, 15000);
    const finish = (reply: Reply) => {
      if (pending.get(id)!==finish) return;
      clearTimeout(timer);
      pending.delete(id);
      retries.delete(signature);
      if (reply.error) reject(Error(reply.error)); else resolve(reply.architectureUuid);
    };
    pending.set(id, finish);
    void user.update({[requestPath]: JSON.stringify({...command, id,attempt:foundry.utils.randomID()})})
      .catch(error => finish({id, error: String(error.message ?? error)}));
  });
}
