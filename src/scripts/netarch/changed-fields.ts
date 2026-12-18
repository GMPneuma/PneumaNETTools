/** Match nested/dotted updates and Foundry deletion keys without inspecting unrelated state. */
export function changesSeatFields(changes: object, fields: readonly string[]): boolean {
  const visit = (value: object, prefix = ""): boolean => Object.entries(value).some(([key, child]) => {
    const path = `${prefix}${key}`.split(".").map(part => part.startsWith("-=") ? part.slice(2) : part).join(".");
    if (fields.some(field => path === field || path.startsWith(`${field}.`))) return true;
    if (!fields.some(field => field.startsWith(`${path}.`))) return false;
    if (child && typeof child === "object" && !Array.isArray(child) && Object.keys(child).length) return visit(child, `${path}.`);
    return true;
  });
  return visit(changes);
}

export function commandOnly(changes:object) {
  let found=false;
  function visit(data:object,prefix=""):boolean {
    return Object.entries(data).every(([key,value])=>{
      const path=prefix+key;
      if (path==="_id") return true;
      if (path==="flags.pneuma-nettools.request" || path==="flags.pneuma-nettools.reply") {
        found=true;
        return true;
      }
      return (path==="flags" || path==="flags.pneuma-nettools") && !!value && typeof value==="object" && visit(value,path+".");
    });
  }
  return !!changes && visit(changes) && found;
}
