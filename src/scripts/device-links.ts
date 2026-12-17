import {linksFor} from "./access.js";
import {hasDeviceControl} from "./run.js";
import {onGMQueue} from "./run-channel.js";
import {isAP} from "./netarch/model.js";

const architecturePath="flags.pneuma-nettools.architecture";
const builtPath="flags.pneuma-nettools.builtLayout";
type Entry={properties?:Record<string,string|number>};
type Layout={floors?:{slots?:Entry[];objects?:Entry[]}[]};
type Rewrite={write(layout:Layout):Promise<unknown>;before:Layout;after:Layout};

function rewrite(layout:Layout|undefined,previous:string,replacement:string) {
  if (!layout?.floors?.some(floor=>(floor.slots ?? floor.objects ?? []).some(entry=>entry.properties?.tokenUuid===previous))) return;
  const next=foundry.utils.deepClone(layout);
  for (const floor of next.floors!) for (const entry of floor.slots ?? floor.objects ?? [])
    if (entry.properties?.tokenUuid===previous) entry.properties.tokenUuid=replacement;
  return next;
}

/** Keep authored and built device links in sync with a scene token replacement. */
export async function withReplacedDeviceLinks(previous:TokenDocument,replacement:TokenDocument,apply:()=>Promise<void>) {
  if (!game.user?.isGM || typeof apply!=="function" || !previous.parent || previous.parent!==replacement.parent ||
      previous===replacement || previous.parent.tokens.get(previous.id!)!==previous ||
      previous.parent.tokens.get(replacement.id!)!==replacement)
    throw Error("Choose two existing tokens on the same scene to update Control Node links.");
  if (isAP(replacement)) throw Error("Access Points cannot be linked to Control Nodes.");
  async function collectEdits() {
    const edits:Rewrite[]=[];
    const add=(doc:Scene|Item,path:string)=>{
      const before=foundry.utils.getProperty(doc,path) as Layout|undefined;
      const after=rewrite(before,previous.uuid,replacement.uuid);
      if (!before || !after) return;
      edits.push({before,after,async write(layout){
        if (!await doc.update({[path]:layout} as object)) throw Error("A Control Node link update was cancelled.");
      }});
    };
    const items=new Map<string,Item>();
    for (const item of game.items ?? []) if (String(item.type)==="netarch") items.set(item.uuid,item);
    for (const scene of game.scenes ?? []) {
      add(scene,builtPath);
      const links=linksFor(scene);
      const uuid=links?.architectureUuid;
      if (!uuid || items.has(uuid) || links?.meatspaceSceneUuid!==previous.parent!.uuid) continue;
      const item=await fromUuid(uuid);
      if (item instanceof Item && String(item.type)==="netarch") items.set(uuid,item);
    }
    for (const item of items.values()) add(item,architecturePath);
    return edits;
  }
  if (!game.user.isActiveGM) {
    if (hasDeviceControl(previous) || (await collectEdits()).length)
      throw Error("The active GM must replace a token linked to a Control Node.");
    return apply();
  }
  await onGMQueue(async()=>{
    if (hasDeviceControl(previous))
      throw Object.assign(new Error("Release the device from NET control before replacing its token."),{code:"NET_DEVICE_CONTROL_ACTIVE"});
    const edits=await collectEdits();
    const written:Rewrite[]=[];
    try {
      for (const edit of edits) {
        await edit.write(edit.after);
        written.push(edit);
      }
      await apply();
    } catch (error) {
      const rollback=await Promise.allSettled(written.reverse().map(edit=>edit.write(edit.before)));
      if (rollback.some(result=>result.status==="rejected"))
        throw Object.assign(new Error("Control Node links could not be fully restored. Both tokens were retained for repair.",{cause:error}),
          {code:"NET_DEVICE_LINK_ROLLBACK"});
      throw error;
    }
  });
}
