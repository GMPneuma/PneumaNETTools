type SceneTools = Record<string, {tools: Record<string, unknown>}>;

export function addSceneButton(controls: SceneTools, group: string, name: string, title: string, icon: string, onChange: () => unknown): void {
  const tools = controls[group]?.tools;
  if (!tools || tools[name] || !game.user?.isGM) return;
  tools[name] = {name, title, icon, order: Object.keys(tools).length, button: true, onChange};
}

export type {SceneTools};
