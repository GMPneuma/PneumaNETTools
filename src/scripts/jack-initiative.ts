const demonPath="flags.pneuma-nettools.autoDemon";

export function automaticDemon(row:Combatant) {
  return foundry.utils.getProperty(row,demonPath)===true;
}

export async function preserveInitiativeTurn(combat:Combat,current:string|null|undefined) {
  if (!combat.started || !current || combat.combatant?.id===current) return;
  const index=combat.turns.findIndex(row=>row.id===current);
  if (index>=0) await combat.update({turn:index});
}

export function demonInitiativeBase(rows:Combatant[]) {
  return Math.max(20,Math.max(0,...rows.map(row=>row.initiative ?? 0))+1);
}

export async function enlistNetDemons(combat:Combat,scene:Scene) {
  const missing=scene.tokens.filter(token=>String(token.actor?.type)==="demon" &&
    Number(foundry.utils.getProperty(token.actor!,"system.stats.rez.value"))>0 &&
    !combat.combatants.some(row=>row.token?.uuid===token.uuid || row.sceneId===scene.id && row.tokenId===token.id));
  if (!missing.length) return;
  const current=combat.combatant?.id;
  const base=demonInitiativeBase(combat.combatants.contents);
  const added=await combat.createEmbeddedDocuments("Combatant",missing.map((token,index)=>({actorId:token.actorId,sceneId:scene.id,
    tokenId:token.id,initiative:base+index,flags:{"pneuma-nettools":{autoDemon:true}}})));
  await preserveInitiativeTurn(combat,current);
  if (added.length!==missing.length) throw Error("The Demons could not enter initiative.");
}

// Called on the active GM within the serialized Jack In command. A rolled body
// remains in Meatspace even when the connection subsequently fails.
export async function enlistBody(combat:Combat,body:TokenDocument,existing?:Combatant) {
  const round=combat.round;
  const current=combat.combatant?.id;
  const row=existing ?? (await combat.createEmbeddedDocuments("Combatant",[{actorId:body.actorId,sceneId:body.parent!.id,tokenId:body.id}]))[0];
  if (!row?.id) throw Error("Could not add the runner to initiative.");
  try {
    if (row.initiative==null) await combat.rollInitiative([row.id],{updateTurn:false});
    if (!combat.active || !combat.started || combat.round!==round || combat.combatant?.id!==current ||
        combat.combatants.get(row.id)!==row || row.token?.uuid!==body.uuid)
      throw Error("The encounter changed. Try Jack In again.");
    if (!Number.isFinite(row.initiative)) throw Error("Initiative was not saved.");
    return row;
  } catch(error) {
    if (!existing && row.initiative==null && combat.combatants.get(row.id)===row)
      await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
    throw error;
  }
}
