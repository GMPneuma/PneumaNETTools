// Check document flags directly so moved records stay excluded even with Crew Tools disabled.
export function isCrewJournal(journal:JournalEntry) {
  const marked=(doc:object)=>!!foundry.utils.getProperty(doc,"flags.pneuma-crewtools");
  if (marked(journal) || journal.pages.contents.some(marked)) return true;
  for (let folder=journal.folder;folder;folder=folder.folder) {
    if (/^Crew\s*Tools(?:-GM)?$/i.test(folder.name)) return true;
  }
  return false;
}

export function linkedPage(uuid:string) {
  const match=/^JournalEntry\.([^.]+)\.JournalEntryPage\.([^.]+)$/.exec(uuid);
  if (!match) return;
  const journal=game.journal?.get(match[1]!);
  return journal && !isCrewJournal(journal) ? journal.pages.get(match[2]!) : undefined;
}

export async function grantPageAccess(page:JournalEntryPage,user:User) {
  if (user.isGM || page.testUserPermission(user,"OBSERVER")) return;
  await page.update({["ownership."+user.id]:CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER});
  if (!page.testUserPermission(user,"OBSERVER")) throw Error("Journal Page permission did not update.");
}
