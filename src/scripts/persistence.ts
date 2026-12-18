// Foundry may resolve a cancelled update without throwing. Check the specific
// fields this operation owns, including deletion keys, before committing its costs.
function matches(actual:unknown,expected:unknown):boolean {
  if (actual===expected) return true;
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length===expected.length &&
    expected.every((value,i)=>matches(actual[i],value));
  if (!expected || typeof expected!=="object" || !actual || typeof actual!=="object") return false;
  return Object.entries(expected).every(([key,value])=>value===undefined ||
    matches((actual as Record<string,unknown>)[key],value));
}

export function verifySaved(doc:object,changes:Record<string,unknown>) {
  for (const [path,expected] of Object.entries(changes)) {
    const key=path.replace(".-=",".");
    const actual=foundry.utils.getProperty(doc,key);
    if (!matches(actual,key===path ? expected : undefined))
      throw Error("Foundry did not save "+key+". Check the document before retrying.");
  }
}

export async function saveChecked(doc:Scene|Actor|TokenDocument|Combatant|ChatMessage|Item|Combat,changes:Record<string,unknown>) {
  const expected=structuredClone(changes);
  // Foundry can normalize HTML. The card's flags are the authoritative state.
  if (Object.keys(expected).some(key=>key.startsWith("flags."))) delete expected.content;
  await doc.update(changes);
  verifySaved(doc,expected);
}
