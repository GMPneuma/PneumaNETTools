export type GearTab="decks"|"hardware";
type Spec=[source:string,name:string,description:string,value?:number,unit?:string];
const decks={
  advanced:["PuGtYLlDTvSiBEKz","Kirama Advanced Deck","Treat unsafe exits as safe while the deck is working. EMP disablement still forces an unsafe exit."],
  entry:["fVIM3FiEpnx5ha1f","Kirama Entry Deck","Treat unsafe exits as safe while the deck is working. EMP disablement still forces an unsafe exit."],
  training:["QbTwGu5hr1Ty9tlp","Kirama Training Deck","Limit connection range and double incoming brain damage.",2,"Range (m/yd)"],
  microMate:["WyKK67Ii0oOYOS3d","MicroMate","Multiply incoming brain damage.",2,"Damage multiplier"],
  scout:["G52izEikFPz8IftP","Microtech Scout","Offer a free Pathfinder check on entry."],
  warrior:["6SLvZUo4JER4sFWn","Microtech Warrior","Offer free Armor activation on entry."],
  hummingbird:["us01uD7Iko8X91G8","Hummingbird","Grant additional NET Actions each turn.",1,"Extra actions"],
  kestrel:["k4nLy56kpKLTctaO","Kestrel 2","Offer free Speedy Gonzalvez activations on entry.",2,"Maximum copies"],
  phoenix:["rkLqCqLvZ26DyYDz","Phoenix","Restore destroyed programs after a safe exit."],
} satisfies Record<string,Spec>;
const hardware={
  backup:["DWfusJuwJXXt59bA","Backup Drive","Automatically restore destroyed non-Black ICE programs when combat ends, or on Jack Out outside combat. Removing the drive clears backups."],
  hardened:["uFrp6fXRYfuorIwk","Hardened Circuitry","Exclude the deck from EMP and Microwaver targeting in CombatTools, including cascading effects."],
  insulation:["AgwuTwzg7UeI1xch","Insulated Wiring","Prevent program ignition."],
  barrier:["kDGBW4aA2wJ9KjUF","KRASH Barrier","Block forced disconnection from programs and Black ICE. EMP disablement and loss of AP range still force unsafe exits."],
  range:["Ut1OZZP1KFC8o6IB","Range Upgrade","Extend AP range for Jack In and movement. The Kirama Training Deck's range takes priority.",8,"Range (m/yd)"],
  aerie:["mZYAzfiDVvrInz2h","Aerie","Raven destroys its targeted Defender."],
  bushido:["exOe2dlYZYps3g21","Bushido Accelerator","Increase Killer SPD for each installed copy.",2,"SPD per copy"],
  sequencer:["2BWPnJqXqz2kCjwy","Defense Sequencer","Rez unused Armor next turn after losing active Armor."],
  feline:["BaeRhbjlaBcA4Bjz","Feline Instinct","Increase that Sabertooth's damage for each destruction this run.",1,"Extra d6 per destruction"],
  hangry:["yX1le8igdQn64AUG","Hangry Hangry Dragon","Restore Dragon to full REZ after it destroys a program."],
  smithy:["4lQ54pxcVlCLKaie","Smithy","Swap all Sword and Banhammer programs as a Meat Action."],
  trap:["0SNhtwJWwKfeSfRu","Snaketrap","Prevent the first random program destruction each run."],
  mist:["djaT25YA4Jug9WfX","Swamp Mist","Replace Wisp's brain damage dice.",2,"Damage dice (d6)"],
  swifty:["YZXwCLLK4t6UeyfW","Swifty Clean","Roll Cloak twice and keep the higher result. Once per run."],
} satisfies Record<string,Spec>;
export const gearCatalog={decks,hardware};
type Key=keyof typeof decks|keyof typeof hardware;
const specs:Record<Key,Spec>={...decks,...hardware};
type Options=Record<string,{enabled:boolean;value?:number;description?:string}>;
declare global { interface SettingConfig { "pneuma-nettools.deckOptions":Options } }
export const gearSettings=()=>game.settings?.get("pneuma-nettools","deckOptions") ?? {};
export function registerGear(){
  game.settings!.register("pneuma-nettools","deckOptions",{scope:"world",config:false,type:Object,default:{}});
}
export type DeckItem=Item & {getInstalledItems?(type:string):Item[];installItems?(items:Item[]):Promise<unknown>};
export function currentDeck(actor?:Actor|null):DeckItem|undefined {
  return (actor as (Actor & {getEquippedCyberdeck?():DeckItem})|undefined)?.getEquippedCyberdeck?.()
    ?? actor?.items?.find(item=>String(item.type)==="cyberdeck" && foundry.utils.getProperty(item,"system.equipped")==="equipped");
}
export function deckDisabled(actor?:Actor|null){
  const deck=currentDeck(actor);
  const module=game.modules?.get("pneuma-combattools") as {active?:boolean;api?:{empDisabled?:(item:Item)=>boolean}}|undefined;
  return !!(deck && module?.active && module.api?.empDisabled?.(deck));
}
export function source(item:Item){
  return String(foundry.utils.getProperty(item,"_stats.compendiumSource") ?? foundry.utils.getProperty(item,"flags.core.sourceId") ?? "").split(".").pop();
}
export function matchesGear(item:Item,key:Key){
  const [id,name]=specs[key];
  const label=(item.name ?? "").trim().toLowerCase();
  return source(item)===id || label===name.toLowerCase() ||
    label.replace(/^(raven microcyb(?:ernetics)?|zetatech) /,"")===name.toLowerCase();
}
export function installedHardware(deck?:DeckItem){
  const result=new Map<string|Item,Item>();
  for(const type of ["itemUpgrade","cyberdeckhardware","hardware"])
    for(const item of deck?.getInstalledItems?.(type) ?? []) result.set(item.id ?? item,item);
  return [...result.values()];
}
export function gear(actor:Actor|null|undefined,key:Key):number{
  const deck=currentDeck(actor);
  if (!deck || deckDisabled(actor)) return 0;
  const option=gearSettings()[key];
  if (option?.enabled===false) return 0;
  const count=key in decks ? Number(matchesGear(deck,key)) : installedHardware(deck).filter(item=>matchesGear(item,key)).length;
  if (!count) return 0;
  const amount=option?.value ?? specs[key][3] ?? 1;
  return amount*(key==="bushido" ? count : 1);
}
export const protectedExit=(actor?:Actor|null)=>!!(gear(actor,"advanced") || gear(actor,"entry"));
export const brainMultiplier=(actor?:Actor|null)=>gear(actor,"microMate") || (gear(actor,"training") ? 2 : 1);
export const connectionRange=(actor?:Actor|null)=>gear(actor,"training") || gear(actor,"range") || 6;

export function deckHardened(deck:DeckItem){
  return gearSettings().hardened?.enabled!==false && (foundry.utils.getProperty(deck,"system.providesHardening")===true ||
    installedHardware(deck).some(item=>matchesGear(item,"hardened")||foundry.utils.getProperty(item,"system.providesHardening")===true));
}
