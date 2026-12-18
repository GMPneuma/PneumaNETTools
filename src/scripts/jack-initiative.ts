// Called on the active GM within the serialized Jack In command. A rolled body
// remains in Meatspace even when the connection subsequently fails.
export async function enlistBody(combat:Combat,body:TokenDocument) {
  const round=combat.round;
  const current=combat.combatant?.id;
  const [row]=await combat.createEmbeddedDocuments("Combatant",[{actorId:body.actorId,sceneId:body.parent!.id,tokenId:body.id}]);
  if (!row?.id) throw Error("Could not add the runner to initiative.");
  try {
    if (row.initiative==null) await combat.rollInitiative([row.id],{updateTurn:false});
    if (!combat.active || !combat.started || combat.round!==round || combat.combatant?.id!==current ||
        combat.combatants.get(row.id)!==row || row.token?.uuid!==body.uuid)
      throw Error("The encounter changed. Try Jack In again.");
    if (!Number.isFinite(row.initiative)) throw Error("Initiative was not saved.");
    return row;
  } catch(error) {
    if (row.initiative==null && combat.combatants.get(row.id)===row)
      await combat.deleteEmbeddedDocuments("Combatant",[row.id]);
    throw error;
  }
}
