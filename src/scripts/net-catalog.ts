import {gearPanel} from "./deck-catalog.js";
import {objectPanel} from "./architecture-catalog-ui.js";
import {referencePanel} from "./reference-settings.js";
import {promptBlackIcePrograms} from "./black-ice-programs.js";

const titles={netActions:"NET Actions",programs:"Programs",objects:"NET Objects",decks:"Cyberdecks",hardware:"Hardware"};
type Tab=keyof typeof titles;
let catalog:NetCatalog|undefined;

class NetCatalog extends foundry.applications.api.ApplicationV2 {
  static override DEFAULT_OPTIONS:typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS={
    id:"pnt-net-catalog",classes:["pnt-reference-settings","pneuma-architecture-catalog"],
    window:{title:"NET Catalog",resizable:true},position:{width:800,height:600},
  };
  readonly refreshed=new Set<()=>void>();
  private panels=new Map<Tab,ReturnType<typeof referencePanel>>();
  private active:Tab="netActions";
  private saving=false;
  private shell=document.createElement("form");
  private body=document.createElement("div");
  private status=document.createElement("span");
  private blackIcePrograms=document.createElement("button");
  private tabs=new Map<Tab,HTMLButtonElement>();

  constructor(){
    super();
    this.shell.className="pnt-net-catalog";
    this.shell.noValidate=true;
    const bar=document.createElement("nav");
    bar.className="pnt-catalog-tabs";
    bar.setAttribute("aria-label","NET Catalog");
    for (const key of Object.keys(titles) as Tab[]) {
      const button=document.createElement("button");
      button.type="button";
      button.textContent=titles[key];
      button.onclick=()=>this.select(key);
      this.tabs.set(key,button);
      bar.append(button);
    }
    this.body.className="pnt-catalog-body";
    const footer=document.createElement("footer");
    footer.className="pnt-reference-footer";
    this.status.setAttribute("role","status");
    const cancel=document.createElement("button");
    cancel.type="button";
    cancel.textContent="Cancel";
    cancel.onclick=()=>void this.close();
    const save=document.createElement("button");
    save.type="submit";
    save.innerHTML='<i class="fas fa-floppy-disk" aria-hidden="true"></i>Save catalog';
    this.blackIcePrograms.type="button";
    this.blackIcePrograms.textContent="Create Black ICE Programs";
    this.blackIcePrograms.onclick=async()=>{
      this.blackIcePrograms.disabled=true;
      try { await promptBlackIcePrograms(); }
      catch (error) { ui.notifications?.error(String((error as Error).message ?? error)); }
      finally { this.blackIcePrograms.disabled=false; }
    };
    footer.append(this.status,this.blackIcePrograms,cancel,save);
    this.shell.append(bar,this.body,footer);
    this.shell.onsubmit=event=>{event.preventDefault();void this.save();};
  }

  private changed=()=>{
    const names=[...this.panels].filter(([,panel])=>panel.dirty()).map(([key])=>titles[key]);
    this.status.textContent=names.length ? "Unsaved changes · "+names.join(", ") : "";
  };

  select(key:Tab){
    if (this.saving) return;
    let panel=this.panels.get(key);
    if (!panel) {
      panel=key==="objects" ? objectPanel(this.changed) : key==="decks"||key==="hardware" ? gearPanel(key,this.changed) : referencePanel(key,this.changed);
      this.panels.set(key,panel);
    }
    this.active=key;
    this.blackIcePrograms.hidden=key!=="programs";
    for (const [id,button] of this.tabs) button.setAttribute("aria-pressed",String(id===key));
    if (this.body.firstChild!==panel.element) this.body.replaceChildren(panel.element);
    this.changed();
  }

  private async save(){
    if (this.saving) return;
    const edits=[...this.panels].filter(([,panel])=>panel.dirty());
    let current=this.active;
    const saved:string[]=[];
    try {
      if (!game.user?.isGM) throw Error("Only a GM can edit the NET Catalog.");
      for (const [key,panel] of edits) {
        current=key;
        const invalid=panel.element.querySelector<HTMLInputElement>(":invalid");
        if (invalid) { this.select(key); invalid.reportValidity(); return; }
        if (!panel.validate()) { this.select(key); return; }
      }
      // The object catalog performs its own validation before its settings write.
      this.saving=this.shell.inert=true;
      const objects=edits.findIndex(([key])=>key==="objects");
      if (objects>0) edits.unshift(...edits.splice(objects,1));
      for (const [key,panel] of edits) {
        current=key;
        await panel.save();
        saved.push(titles[key]);
        if (key==="objects") for (const refresh of this.refreshed) refresh();
      }
    } catch(error) {
      this.saving=this.shell.inert=false;
      this.select(current);
      const reason=error instanceof Error ? error.message : String(error);
      ui.notifications?.error(saved.length ? "Saved "+saved.join(", ")+". Could not save "+titles[current]+". "+reason : reason);
      return;
    }
    this.saving=false;
    await this.close();
  }

  protected override async _renderHTML(){return this.shell;}
  protected override _replaceHTML(content:HTMLElement,host:HTMLElement){host.replaceChildren(content);}
  override async close(options?:{animate?:boolean}):Promise<this>{
    if (this.saving) return this;
    await super.close(options);
    if (catalog===this) catalog=undefined;
    return this;
  }
}

export async function openNetCatalog(tab:Tab="netActions",onObjectsSaved?:()=>void){
  if (!game.user?.isGM) throw Error("Only a GM can edit the NET Catalog.");
  const app=catalog??=new NetCatalog();
  if (onObjectsSaved) app.refreshed.add(onObjectsSaved);
  app.select(tab);
  if (app.rendered) app.bringToFront();
  else await app.render({force:true});
}
