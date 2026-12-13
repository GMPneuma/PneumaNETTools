/** Check source data: prepared Actor values may include temporary Active Effects. */
export function assertStoredChanges(document: object | null | undefined, changes: object): void {
  const source = document && ("toObject" in document && typeof document.toObject === "function" ? document.toObject() : document);
  for (const [path, value] of Object.entries(changes)) {
    if (path === "_id") continue;
    const stored = source && foundry.utils.getProperty(source, path);
    const matches = stored && typeof stored === "object" && value && typeof value === "object"
      ? foundry.utils.objectsEqual(stored, value)
      : stored === value;
    if (!source || !matches) {
      throw new Error(`Foundry did not save ${path}. The operation was cancelled or only partially saved.`);
    }
  }
}
