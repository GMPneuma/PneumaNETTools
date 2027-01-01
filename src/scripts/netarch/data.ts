export interface Audience { public: boolean; users: string[]; }
export interface Discovery extends Audience { revealed: boolean; runners: string[]; runnerUsers?: [string, string[]][] | Record<string, unknown>; }
export interface Pulse { id: string; started: number; duration: number; count: number; loop: boolean; audience: Audience; }
export interface APData { version: number; accessPoint: boolean; type: string; netarch: string; discovery: Discovery; pulse: Pulse | null; showName: boolean; }
export interface APType { id: string; label: string; img: string; enabled: boolean; }
export interface ArchitectureColor { uuid: string; color: string; }
export interface APChanges { reveal?: "runner" | "all" | "hidden" | "removeRunner"; pulse?: "five" | "loop" | "off"; showName?: boolean; }
export interface APDetails { name: string; type: string; netarch: string; unassignedColor?: string; }
export interface ScannerOptions { scene?: Scene | null; runnerId?: string; result?: number | null; selected?: string[]; messageId?: string | null; }
export interface ScannerRoll { rollCard?:string; ability?: string; entityData?: {actor?: string; token?: string}; resultTotal?: number; }
export interface ScanContext { actorId: string; tokenId: string | null; sceneId: string | null; total: number; }
export interface ScannerChatClass { RenderRollCard(roll: ScannerRoll, ...args: unknown[]): Promise<ChatMessage | undefined>; }
export interface ScannerSettings {
  apTypes: {entries?: APType[]}; revealStyle: string; visionRadius: number; scannerRadius: number;
  showRevealAll: boolean; autoPulse: boolean; pulseCount: number;
  pulseDuration: number; autoScanner: boolean; netarchColors: {entries: ArchitectureColor[]};
}
declare global {
  interface SettingConfig {
    "pneuma-nettools.apTransferComplete": boolean;
    "pneuma-nettools.apTemplateFoldersMoved": boolean;
    "pneuma-nettools.apTypes": ScannerSettings["apTypes"];
    "pneuma-nettools.revealStyle": string;
    "pneuma-nettools.visionRadius": number;
    "pneuma-nettools.scannerRadius": number;
    "pneuma-nettools.showRevealAll": boolean;
    "pneuma-nettools.autoPulse": boolean;
    "pneuma-nettools.pulseCount": number;
    "pneuma-nettools.pulseDuration": number;
    "pneuma-nettools.autoScanner": boolean;
    "pneuma-nettools.netarchColors": ScannerSettings["netarchColors"];
  }
  interface FlagConfig {

    Actor: {"pneuma-nettools": {templateType?: string; bundledActor?: string}};

    ChatMessage: {"pneuma-nettools": {visual?:import("../net-exchange.js").NetVisual; scan?: ScanContext; entryBonus?:object;space?:"netspace";header?:{
      title:string;action?:string;defenseLabel?:string;attackerName?:string;defenderName?:string;defender?:string;defenderActor?:string;ice?:boolean
    }}};
  }
  var libWrapper: {register(module: string, target: string, callback: Function, kind: "WRAPPER" | "MIXED"): void};
  var pneumaNetToolsScannerBridge: {chatClass: ScannerChatClass} | undefined;
}
