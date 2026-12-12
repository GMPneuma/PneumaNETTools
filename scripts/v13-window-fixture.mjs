// Shared v13 application contracts used by the isolated UI fixtures.
export function installWindowFixture() {
  const g = globalThis;
  const foundry = g.foundry ??= {};
  if (foundry.applications?.api?.ApplicationV2) return;
  const apps = foundry.applications ??= {};
  class ApplicationV2 extends EventTarget {
    constructor(options = {}) {
      super();
      const defaults = this.constructor.DEFAULT_OPTIONS ?? {};
      this.options = {...defaults, ...options, window: {...defaults.window, ...options.window}};
      this.position = {...defaults.position, ...options.position};
      this.data = {title: this.options.window.title};
      this.id = this.options.id;
    }
    bringToFront() {this.raised = (this.raised ?? 0) + 1;}
    setPosition(position = {}) {
      Object.assign(this.position, position);Object.assign(this.options, position);this.fixtureDialog?.setPosition?.(position);
      if (this.element?.style) for (const [k,v] of Object.entries(position)) this.element.style[k] = typeof v === 'number' ? v+'px' : v;
      return this.position;
    }
    async _prepareContext() {return {};}
    get title() {return this.options.window.title;}
    _onRender() {}
    _onClose() {}
    async render() {
      if (typeof document === 'undefined' || !document.createElement) {
        if (this.panel && g.Dialog) new g.Dialog(this.panel).render();
        this.rendered = true; return this;
      }
      if (this.panel && !this.constructor.PARTS) {
        const app = this;
        const dialog = new g.Dialog({...this.panel, buttons:{}, render(html) {
          app.element = html[0] ?? html;
          app.rendered = true;
          app.panel.render?.(html);
        }}, {...this.options, ...this.position});
        this.fixtureDialog = dialog;
        Object.assign(this.options, this.position); this.options.title = this.options.window.title;
        dialog.options ??= {};
        dialog.options.title = this.options.title;
        dialog.render(true);
        if (g.latestDialog === dialog) {this.data=dialog.data;g.latestDialog = this;}
        return this;
      }
      const template = this.constructor.PARTS.body.template;
      const data = await this._prepareContext({});
      const markup = template.endsWith('scene-creator.hbs') ? await g.renderSceneTemplate(data)
        : template.endsWith('modular-creator.hbs') ? await g.template(data)
        : await (g.renderHazardTemplate ?? g.renderTemplate)(template,data);
      if (!this.element) {
        this.element = document.createElement('section');
        this.element.className = ['application',...(this.options.classes ?? [])].join(' ');
        if (this.id) this.element.id=this.id;
        this.element.innerHTML = '<header class="window-header"></header><section class="window-content"></section>';
        this.element.querySelector('header').textContent=this.options.window.title;
        this.element.style.position='relative';
        document.body.append(this.element);
        g.dialogs?.push(this); g.latestApp=this;
        this.setPosition(this.position);
      }
      const content=this.element.querySelector('.window-content');
      content.innerHTML=markup;content.firstElementChild.dataset.applicationPart='body';
      this.rendered=true;
      await this._onRender({}, {});
      return this;
    }
    async close() {
      if (this.fixtureDialog) await this.fixtureDialog.close();
      else {this._onClose({});if (this.element !== globalThis.document?.body) this.element?.remove?.();}
      this.rendered=false;g.formClosed=true;
      return this;
    }
  }
  class DialogV2 extends EventTarget {
    constructor(options) {
      super();this.options=options;
      const buttons=Object.fromEntries(options.buttons.map(b=>[b.action,{...b,callback:html=>{
        this.element=html?.[0]??html??this.element;return b.callback?.(null,null,this);
      }}]));
      this.dialog=new g.Dialog({title:options.window.title,content:options.content,buttons,default:options.buttons.find(b=>b.default)?.action,
        render:html=>{this.element=html[0]??html;this.dispatchEvent(new Event('render'));},
        close:()=>this.dispatchEvent(new Event('close'))},options.position);
    }
    render() {return this.dialog.render(true);}
    close() {return this.dialog.close();}
    static confirm(options){return g.Dialog.confirm(options);}
    static prompt(options){return g.Dialog.prompt({title:options.window.title,content:options.content,label:options.ok.label,
      options:{...options.position,id:options.id},callback:html=>options.ok.callback(null,{form:html[0]},{}),rejectClose:options.rejectClose});}
  }
  apps.api={...apps.api,ApplicationV2,HandlebarsApplicationMixin:base=>base,DialogV2};
  apps.handlebars ??= {renderTemplate: (...args) => renderTemplate(...args), loadTemplates: (...args) => loadTemplates(...args)};
  apps.apps ??= {};
  class DefaultPicker {static browse(...args) {return g.FilePicker.browse(...args);}}
  Object.defineProperty(apps.apps,'FilePicker',{configurable:true,get:()=>typeof g.FilePicker === 'function' ? g.FilePicker : DefaultPicker});
  apps.sheets ??= {};
  Object.defineProperty(apps.sheets,'NoteConfig',{configurable:true,get:()=>g.NoteConfig});
  apps.ux={FormDataExtended: g.FormDataExtended ?? class {constructor(form){
    this.object=Object.fromEntries(new FormData(form));for(const field of form.querySelectorAll('input[type=checkbox][name]'))this.object[field.name]=field.checked;
  }}};
  if (!g.$) g.$=element=>{
    if (element?.find || Array.isArray(element)) return element;
    const nodes = [element];
    nodes.find=selector=>{const rows=Array.from(element?.querySelectorAll?.(selector)??[]);rows.on=(event,fn)=>rows.forEach(row=>row.addEventListener(event,fn));return rows;};
    return nodes;
  };
}

export function bindWindowFixture(install) {
  let world = globalThis.foundry ?? {};
  Object.defineProperty(globalThis, "foundry", {configurable: true, get: () => world,
    set: value => {world = value;install();}});
  install();
}
export async function prepareWindowPage(page) {
  const content = '(' + bindWindowFixture.toString() + ')(' + installWindowFixture.toString() + ')';
  await page.addInitScript({content});
  await page.addScriptTag({content});
}
