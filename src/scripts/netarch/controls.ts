import type {APChanges, APData} from "./data.js";
import { pulseProgress } from "./model.js";
import { setting, pulseLabel } from "./settings.js";
export const CONTROL_OPTIONS = [
  { key: "runner", group: "reveal", label: "Reveal to Netrunner" },
  { key: "all", group: "reveal", label: "Reveal to all" },
  { key: "five", group: "pulse", get label() { return pulseLabel(); } },
  { key: "loop", group: "pulse", label: "Pulse forever" },
  { key: "showName", group: "showName", label: "Show AP name" },
] as const;
export const visibleControls = () => CONTROL_OPTIONS.filter((option) => option.key !== "all" || setting("showRevealAll") !== false);

export function controlState({discovery, pulse, showName}: Partial<APData>, now: number, runnerUuid: string | null | undefined = undefined): Record<string, boolean> {
  const active = discovery?.revealed && pulseProgress(pulse, now) !== null;
  return { runner: Boolean(discovery?.revealed && !discovery.public && (runnerUuid === undefined || (runnerUuid && discovery.runners?.includes(runnerUuid)))), all: Boolean(discovery?.revealed && discovery.public),
    five: Boolean(active && !pulse?.loop), loop: Boolean(active && pulse?.loop), showName: Boolean(showName) };
}
export function bulkControls(states: Record<string, boolean>[], changes: APChanges, options = visibleControls()) {
  return options.map((option) => {
    const count = states.filter((state) => state[option.key]).length;
    const dirty = changes[option.group] !== undefined;
    return { ...option, checked: dirty ? (option.group === "showName" ? changes.showName : changes[option.group] === option.key) : states.length > 0 && count === states.length,
      mixed: !dirty && count > 0 && count < states.length };
  });
}
export function controlChange(group: string | undefined, key: string | undefined, checked: boolean): APChanges {
  if (!CONTROL_OPTIONS.some(option => option.group === group && option.key === key)) throw new Error("Invalid AP control.");
  if (group === "showName") return { showName: checked };
  if (group === "reveal" && key === "runner" && !checked) return { reveal: "removeRunner" };
  return { [group!]: checked ? key : group === "reveal" ? "hidden" : "off" } as APChanges;
}
