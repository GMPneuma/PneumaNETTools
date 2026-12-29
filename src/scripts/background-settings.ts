import {saveSetting} from "./gm-edits.js";
import { archiveBackgrounds, backgroundChoices, DEFAULT_FLOOR_COLOR, entranceSides, renderBackgroundPreview, systemBackgrounds, type SceneBackground } from "./architecture-backgrounds.js";

class BackgroundSettings extends foundry.applications.api.ApplicationV2 {
  static override DEFAULT_OPTIONS: typeof foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS = {
    id:"pnt-background-settings", classes:["pnt-background-settings"], window:{title:"NetArch Scene Backgrounds",resizable:true},
    position:{width:840,height:670},
  };
  private revision=JSON.stringify(game.settings!.get("pneuma-nettools","sceneBackgrounds"));
  private entries = backgroundChoices();
  private original = JSON.stringify(this.entries);

  protected override async _renderHTML() {
    const form = document.createElement("div");
    form.className = "standard-form pnt-background-form";
    const workspace = document.createElement("div");
    workspace.className = "pnt-background-workspace";
    const sidebar = document.createElement("div");
    sidebar.className = "pnt-background-sidebar";
    const list = document.createElement("nav");
    list.className = "pnt-background-list";
    list.setAttribute("aria-label","Scene backgrounds");
    const details = document.createElement("section");
    details.className = "pnt-background-details";
    details.setAttribute("aria-label","Background settings");
    workspace.append(sidebar,details);
    const panels = new Map<SceneBackground,{button:HTMLButtonElement;row:HTMLElement;preview:HTMLElement}>();
    let selected:SceneBackground | undefined;
    function show(entry:SceneBackground) {
      if (entry===selected) return;
      if (selected) {
        const previous=panels.get(selected)!;
        previous.button.removeAttribute("aria-current");
        previous.preview.querySelector("video")?.pause();
        previous.preview.replaceChildren();
        previous.row.hidden=true;
      }
      selected=entry;
      const panel=panels.get(entry)!;
      panel.row.hidden=false;
      panel.button.setAttribute("aria-current","true");
      panel.button.scrollIntoView({block:"nearest"});
      details.scrollTop=0;
      renderBackgroundPreview(panel.preview,entry.src,true);
    }
    function addRow(entry: SceneBackground) {
      const button=document.createElement("button");
      button.type="button";
      const rename=()=>{button.textContent=entry.name.trim() || "New background";};
      rename();
      button.onclick=()=>show(entry);
      list.append(button);
      const row=document.createElement("div");
      row.className="pnt-background-row";
      row.hidden=true;
      const preview=document.createElement("div");
      preview.className="pnt-background-preview";
      panels.set(entry,{button,row,preview});
      const refresh=()=>{if (selected===entry) renderBackgroundPreview(preview,entry.src,true);};
      const field = (parent:HTMLElement, label:string, input:HTMLInputElement | HTMLSelectElement) => {
        const wrap = document.createElement("label");
        wrap.append(label,input);
        parent.append(wrap);
      };
      const textField = (parent:HTMLElement, label:string, value:string, change:(value:string)=>void) => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = value;
        input.required = true;
        input.addEventListener("input",()=>change(input.value));
        field(parent,label,input);
        return input;
      };
      let name:HTMLInputElement | undefined;
      const media=document.createElement("div");
      media.className="pnt-background-media";
      if (archiveBackgrounds.some(preset=>preset.id===entry.id)) {
        const heading=document.createElement("strong");
        heading.textContent=entry.name;
        row.append(heading);
        const path=document.createElement("input");
        path.readOnly=true;
        path.value=path.title=entry.src;
        field(media,"Image or video",path);
      } else {
        const identity=document.createElement("div");
        identity.className="pnt-background-media";
        name = textField(identity,"Name",entry.name,value=>{entry.name=value;rename();});
        const src = textField(media,"Image or video",entry.src,value=>{entry.src=value;});
        src.addEventListener("change",refresh);
        const browse = document.createElement("button");
        browse.type = "button";
        browse.textContent = "Browse";
        browse.addEventListener("click",()=>{
          const picker = new (foundry.applications.apps.FilePicker.implementation ?? foundry.applications.apps.FilePicker)({type:"imagevideo",current:src.value,callback:path=>{
            if (!path) return;
            src.value = entry.src = path;
            refresh();
          }});
          void picker.render({force:true}).catch(error=>ui.notifications?.error(String(error)));
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Remove";
        remove.addEventListener("click",()=>removeEntry(entry));
        identity.append(remove);
        media.append(browse);
        row.append(identity);
      }
      row.append(preview,media);
      const layout = document.createElement("div");
      layout.className = "pnt-background-layout";
      const side = document.createElement("select");
      for (const value of entranceSides) side.add(new Option(value[0]!.toUpperCase()+value.slice(1),value));
      side.value = entry.entranceSide ?? "left";
      side.addEventListener("change",()=>{entry.entranceSide=entranceSides[side.selectedIndex]!;});
      const color = document.createElement("input");
      color.type = "color";
      color.value = entry.gridColor ?? "#000000";
      color.addEventListener("input",()=>{entry.gridColor=color.value;});
      const margin = document.createElement("input");
      margin.type = "number";
      margin.min = "0";
      margin.step = "1";
      margin.required = true;
      margin.value = String(entry.edgeMargin ?? 0);
      margin.addEventListener("input",()=>{entry.edgeMargin=margin.valueAsNumber;});
      field(layout,"Starting side",side);
      field(layout,"Grid color",color);
      const floorField = document.createElement("div");
      floorField.className = "pnt-background-floor-color";
      const floorColor = document.createElement("input");
      floorColor.type = "color";
      floorColor.value = entry.floorColor ?? DEFAULT_FLOOR_COLOR;
      field(floorField,"Floor Color",floorColor);
      const reset = document.createElement("button");
      reset.type = "button";
      reset.title = "Reset Floor Color";
      reset.setAttribute("aria-label",reset.title);
      reset.disabled = entry.floorColor == null;
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-rotate-left";
      icon.setAttribute("aria-hidden","true");
      reset.append(icon);
      floorColor.addEventListener("input",()=>{
        entry.floorColor = floorColor.value;
        reset.disabled = false;
      });
      reset.addEventListener("click",()=>{
        entry.floorColor = null;
        floorColor.value = DEFAULT_FLOOR_COLOR;
        floorColor.focus();
        reset.disabled = true;
      });
      floorField.append(reset);
      layout.append(floorField);
      field(layout,"Edge margin (px)",margin);
      row.append(layout);
      details.append(row);
      return name;
    }

    const removeEntry = (entry:SceneBackground) => {
      const index=this.entries.indexOf(entry);
      this.entries.splice(index,1);
      const next=this.entries[index] ?? this.entries[index-1]!;
      show(next);
      const panel=panels.get(entry)!;
      panel.row.remove();
      panel.button.remove();
      panels.delete(entry);
      panels.get(next)!.button.focus();
    };
    for (const entry of this.entries) addRow(entry);
    show(this.entries[0]!);
    const footer = document.createElement("footer");
    footer.className = "form-footer";
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Add background";
    add.addEventListener("click",()=>{
      const entry = {id:foundry.utils.randomID(),name:"",src:""};
      this.entries.push(entry);
      const name=addRow(entry);
      show(entry);
      name?.focus();
    });
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Save backgrounds";
    save.addEventListener("click", async()=>{
      if (form.inert) return;
      for (const [entry,{row}] of panels) {
        const invalid=row.querySelector<HTMLInputElement>("input:invalid");
        if (invalid) {show(entry);invalid.reportValidity();return;}
      }
      form.inert = true;
      try {
        if (!game.user?.isGM) throw Error("Only a GM can manage scene backgrounds.");
        if (JSON.stringify(backgroundChoices()) !== this.original) throw Error("The background list changed. Reopen it before saving.");
        const entries = this.entries.map(entry=>({...entry,name:entry.name.trim(),src:entry.src.trim()}));
        if (entries.some(entry=>!entry.name || !entry.src)) throw Error("Each background needs a name and an image or video.");
        if (entries.some(entry=>entry.edgeMargin!=null && !Number.isSafeInteger(entry.edgeMargin*2))) throw Error("Enter a valid edge margin in pixels.");
        const names = entries.map(entry=>entry.name.toLowerCase());
        if (new Set(names).size !== names.length) throw Error("Give each background a different name.");
        await saveSetting("sceneBackgrounds",entries,this.revision);
        this.revision=JSON.stringify(entries);
        await this.close();
      } catch (error) {ui.notifications?.error(error instanceof Error ? error.message : String(error));}
      finally {form.inert = false;}
    });
    sidebar.append(list,add);
    footer.append(save);
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "Edge margin reserves pixels on each side. During a rebuild, NETTools reduces the grid size to fit the floors inside that space.";
    const credits = document.createElement("aside");
    credits.className = "pnt-background-credits";
    credits.setAttribute("aria-label","Solutions maps");
    credits.innerHTML = `
      <strong>"The Net - Archive" scene maps are by Solutions maps and are included here by permission.</strong>
      <span>For more great netspace maps look at these:</span>
      <div>
        <a href="https://www.patreon.com/solutionmaps/posts/virtual-reality-156352648?collection=786706" target="_blank" rel="noopener noreferrer">Virtual Reality · Link 1</a>
        <a href="https://www.patreon.com/solutionmaps/posts/virtual-reality-136412440?collection=786706" target="_blank" rel="noopener noreferrer">Virtual Reality · Link 2</a>
        <a href="https://www.patreon.com/solutionmaps/posts/cyberspace-mini-46388533?collection=786706" target="_blank" rel="noopener noreferrer">Cyberspace Mini</a>
      </div>`;
    details.append(hint);
    form.append(workspace,credits,footer);
    return form;
  }

  protected override _replaceHTML(content: HTMLElement, host: HTMLElement) {host.replaceChildren(content);}
}

export function registerBackgroundSettings(onChange:()=>void) {
  game.settings!.register("pneuma-nettools","sceneBackgrounds",{
    scope:"world",config:false,type:Array,default:structuredClone(systemBackgrounds),onChange,
  });
  game.settings!.registerMenu("pneuma-nettools","backgroundMenu",{
    name:"NetArch Scene Backgrounds",label:"Manage Scene Backgrounds",icon:"fa-solid fa-images",
    hint:"Manage NET scene backgrounds, grid and floor colors, starting sides, and edge margins.",type:BackgroundSettings,restricted:true,
  });
}
