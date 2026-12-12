import type {ScannerSettings} from "./data.js";
import { MODULE_ID } from "./constants.js";

export const setting = <K extends keyof ScannerSettings>(key: K): ScannerSettings[K] => game.settings!.get(MODULE_ID, key) as ScannerSettings[K];

export function pulseCount() {
  const count = Number(setting("pulseCount"));
  return Number.isFinite(count) ? Math.max(1, Math.min(20, Math.floor(count))) : 5;
}
export const pulseLabel = () => { const count = pulseCount(); return `Pulse ${count} ${count === 1 ? "time" : "times"}`; };

export function registerSettings(onChange: () => void) {
  game.settings!.register(MODULE_ID,"apTransferComplete",{scope:"world",config:false,type:Boolean,default:false});
  game.settings!.register(MODULE_ID,"apTemplateFoldersMoved",{scope:"world",config:false,type:Boolean,default:false});
  const defaults = {scope: "world", config: true, onChange} as const;
  game.settings!.register(MODULE_ID, "apTypes", {...defaults, config: false, type: Object, default: {} });
  Hooks.on("renderSettingsConfig", (_app, html) => groupNetToolsSettings(html));
  game.settings!.register(MODULE_ID, "revealStyle", {...defaults,
    name: "AP reveal style", hint: "Show AP artwork over fog, or also provide a small circle of vision around it.",
    type: String, default: "fog", choices: { fog: "Above fog of war", vision: "Small vision circle" },
  });
  game.settings!.register(MODULE_ID, "visionRadius", {...defaults,
    name: "Vision-circle radius", hint: "Measured in the scene's distance units. A value of 0.5 means half a meter on meter-based maps.",
    type: Number, default: 0.5, range: { min: 0.1, max: 10, step: 0.1 },
  });
  game.settings!.register(MODULE_ID, "scannerRadius", {...defaults,
    name: "Default Scanner selection radius", hint: "A GM selection filter, not a rules limit. Zero lists every AP. Adjustable in the Scanner window.",
    type: Number, default: 0,
  });
  game.settings!.register(MODULE_ID, "showRevealAll", {...defaults, name: "Show 'Reveal to all' option", hint: "Show the Reveal to all column and bulk checkbox in the Scanner window. Existing discoveries are unchanged.", type: Boolean, default: true });
  game.settings!.register(MODULE_ID, "autoPulse", {...defaults, name: "Pulse when revealing an AP", hint: "Start a pulse by default when a macro reveals an AP. In the Scanner window, choose a pulse separately.", type: Boolean, default: true });
  game.settings!.register(MODULE_ID, "pulseCount", {...defaults, name: "Number of pulses", hint: "Used by finite pulses and the Scanner checkbox labels. Looping is selected in the AP list.", type: Number, default: 5, range: { min: 1, max: 20, step: 1 } });
  game.settings!.register(MODULE_ID, "pulseDuration", {...defaults, name: "Seconds per pulse", hint: "Lower values pulse faster. Saving updates running pulses as well as new pulses.", onChange: async (value: number) => { try { const { updateActivePulseSpeed } = await import("./actions.js"); await updateActivePulseSpeed(value); } catch (error) { ui.notifications?.error((error instanceof Error ? error.message : String(error))); } finally { onChange?.(); } }, type: Number, default: 1.4, range: { min: 0.4, max: 5, step: 0.1 } });
  game.settings!.register(MODULE_ID, "autoScanner", {...defaults, name: "Open GM controls after a Scanner roll", type: Boolean, default: true });
  game.settings!.register(MODULE_ID, "netarchColors", {...defaults, config: false, type: Object, default: { entries: [] } });
}

const settingsSections = [
  { title:"NetRunning", keys:["allowStealthNetrunning","netCatalogMenu","backgroundMenu"] },
  { title:"Access Points", keys:["manageTypes","revealStyle","visionRadius","scannerRadius","showRevealAll","autoPulse","pulseCount","pulseDuration","autoScanner"] },
] as const;

export function groupNetToolsSettings(html: JQuery | HTMLElement) {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root || root.querySelector(".pnt-settings-section")) return;
  const rowFor = (key: string) => {
    const id = MODULE_ID + "." + key;
    return root.querySelector(`[name="${id}"], button[data-key="${id}"], button[data-submenu="${id}"]`)
      ?.closest<HTMLElement>(".form-group");
  };
  const dashboard = rowFor("dashboard");
  const sections = settingsSections.map(({title,keys})=>({title,rows:keys.flatMap(key=>rowFor(key) ?? [])}));
  const rows = new Set(sections.flatMap(section=>section.rows));
  if (dashboard) rows.add(dashboard);
  const first = Array.from(root.querySelectorAll<HTMLElement>(".form-group")).find(row=>rows.has(row));
  if (!first) return;

  // Move the native rows so Foundry keeps their input, menu, and category bindings.
  const marker = document.createComment("NETTools settings");
  first.before(marker);
  if (dashboard) marker.before(dashboard);
  for (const {title,rows} of sections) {
    if (!rows.length) continue;
    const section = document.createElement("fieldset");
    section.className = "pnt-settings-section";
    section.dataset.category = MODULE_ID;
    const legend = document.createElement("legend");
    legend.textContent = title;
    section.append(legend,...rows);
    marker.before(section);
  }
  marker.remove();

  const style = root.querySelector<HTMLSelectElement>(`[name="${MODULE_ID}.revealStyle"]`);
  const radiusRow = rowFor("visionRadius");
  if (!style || !radiusRow) return;
  const sync = () => {
    const disabled = style.value !== "vision";
    radiusRow.querySelectorAll("input").forEach(input=>{ input.disabled = disabled; });
    radiusRow.classList.toggle("ap-radius-disabled",disabled);
  };
  style.addEventListener("change",sync);
  sync();
}
