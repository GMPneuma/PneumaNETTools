import {saveSetting} from "./gm-edits.js";
import {gearCatalog,gearSettings,type GearTab} from "./deck-gear.js";

export function gearPanel(tab:GearTab,changed:()=>void){
  const options=gearSettings();
  const keys=Object.keys(gearCatalog[tab]);
  const entries=Object.entries(gearCatalog[tab]);
  const snapshot=()=>JSON.stringify(keys.map(key=>gearSettings()[key]));
  let original=snapshot();
  const draft:typeof options={};
  for(const [key,[,,description,value]] of entries)draft[key]={enabled:true,description,value,...options[key]};
  let saved=JSON.stringify(draft);
  const element=document.createElement("div");
  element.className="pnt-reference-form";
  element.innerHTML=`<div class="pnt-reference-workspace">
    <aside class="pnt-reference-sidebar"><label class="pnt-reference-search"><i class="fas fa-search"></i>
      <input type="search" aria-label="Search gear" placeholder="Search"></label>
      <nav class="pnt-reference-list" aria-label="${tab==="decks"?"Cyberdecks":"Hardware"}"></nav></aside>
    <section class="pnt-reference-detail"><div class="pnt-reference-fields">
      <h3></h3><label>Description<textarea rows="3"></textarea></label>
      <label class="pnt-gear-enable"><span>Enable Automation</span><input type="checkbox"></label>
      <label class="pnt-gear-value"><span></span><input type="number" min="1" max="99" step="1" required></label>
      <p class="pnt-gear-effect"></p></div></section></div>`;
  const nav=element.querySelector("nav")!;
  const description=element.querySelector("textarea")!;
  const enabled=element.querySelector<HTMLInputElement>('[type="checkbox"]')!;
  const amount=element.querySelector<HTMLInputElement>('[type="number"]')!;
  const info=element.querySelector(".pnt-gear-effect")!;
  const editor=element.querySelector<HTMLElement>(".pnt-reference-fields")!;
  let selected=keys[0]!;
  const select=(key:string)=>{
    selected=key;
    const [,detail]=entries.find(([id])=>id===key)!;
    const [,name,effect,value,unit]=detail;
    const entry=draft[key]!;
    for(const b of nav.querySelectorAll("button"))b.setAttribute("aria-current",String(b.value===key));
    editor.hidden=false;
    element.querySelector("h3")!.textContent=name;
    info.textContent=effect;
    description.value=entry.description??effect;
    enabled.checked=entry.enabled;
    amount.parentElement!.hidden=amount.disabled=value===undefined;
    element.querySelector("span")!.textContent=unit??"";
    amount.value=entry.value==null?"":String(entry.value);
  };
  for(const [key,[,name]] of entries){
    const b=document.createElement("button");
    b.type="button";b.value=key;b.textContent=name;
    b.onclick=()=>select(key);
    nav.append(b);
  }
  const search=element.querySelector<HTMLInputElement>('[type="search"]')!;
  search.oninput=()=>{
    for(const b of nav.querySelectorAll("button"))b.hidden=!b.textContent?.toLowerCase().includes(search.value.trim().toLowerCase());
    const first=nav.querySelector<HTMLButtonElement>("button:not([hidden])");
    if(!first)editor.hidden=true;
    else if(!nav.querySelector('button[aria-current="true"]:not([hidden])')||editor.hidden)select(first.value);
  };
  description.oninput=()=>{draft[selected]!.description=description.value;changed();};
  enabled.onchange=()=>{draft[selected]!.enabled=enabled.checked;changed();};
  amount.oninput=()=>{draft[selected]!.value=amount.valueAsNumber;changed();};
  select(selected);
  return {element,dirty:()=>saved!==JSON.stringify(draft),validate(){
    if(snapshot()!==original)throw Error("The gear settings changed. Reopen the catalog.");
    for(const key of keys){
      const n=draft[key]!.value;
      if(n!==undefined && (!Number.isInteger(n)||n<1||n>99)){
        search.value="";search.oninput?.(new Event("input"));select(key);
        ui.notifications?.warn("Enter a whole number from 1 to 99.");return false;
      }
    }
    return true;
  },async save(){
    await saveSetting("deckOptions",draft,original);
    original=snapshot();saved=JSON.stringify(draft);
  }};
}
