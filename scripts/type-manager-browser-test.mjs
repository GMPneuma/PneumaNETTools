import {prepareWindowPage} from './v13-window-fixture.mjs';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import Handlebars from 'handlebars';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true,channel:process.env.PNEUMA_BROWSER_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined)});
try {
 const page=await browser.newPage({viewport:{width:1000,height:800}});
  await prepareWindowPage(page);
 await page.route('https://types.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<body></body>'});
  if(path.endsWith('/scripts/interface.js')) return route.fulfill({contentType:'text/javascript',
    body:'export const promptForNetArch=async scene=>{if(scene!==apScene) throw Error("Wrong scene"); return window.createResult;};'});
  if(path.endsWith('/scripts/architecture-editor.js')) return route.fulfill({contentType:'text/javascript',
    body:'export const openArchitectureEditor=item=>{window.editedArchitecture=item.uuid;};'});
  try {await route.fulfill({contentType:path.endsWith('.svg')?'image/svg+xml':'text/javascript',body:await readFile(resolve('dist',path.replace(/^\/modules\/pneuma-nettools\//,'')))});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.goto('https://types.test/');
 const types=['computer','camera','turret','door','alarm','generic'].map(id=>({id,label:id[0].toUpperCase()+id.slice(1),img:`modules/pneuma-nettools/assets/${id}.svg`,enabled:true}));
 const html=Handlebars.compile(await readFile('src/templates/type-manager.hbs','utf8'))({types});
 await page.evaluate(html=>document.body.innerHTML=`<section class="window-app pneuma-scanner pneuma-type-manager"><header>Manage Access Point Types</header><section class="window-content">${html}</section></section>`,html);
 // Foundry v12's notes rule is designed for wrapping row forms, not a column form.
 await page.addStyleTag({content:'body{font:14px Arial;background:#333}.pneuma-type-manager{display:flex;flex-direction:column;width:740px;height:640px;background:#eee;margin:20px}.window-content{display:flex;flex-direction:column;overflow:auto;flex:1;min-height:0}.window-content>*{flex:1}form .notes{flex:0 0 100%}input[type=text]{box-sizing:border-box;width:100%;height:30px}button{height:32px}'});
 await page.addStyleTag({content:await readFile('dist/styles/scanner.css','utf8')});
 await page.evaluate(async types=>{
  window.FormApplication=class{activateListeners(){} render(){}};
  window.game={user:{isGM:true},settings:{get:()=>({entries:types})}};
  window.foundry={utils:{randomID:()=> 'new'}};
  window.FilePicker=class{constructor(options){this.options=options}async render(){window.pickerType=this.options.type;this.options.callback('modules/pneuma-nettools/assets/turret.svg')}};
  const {APTypeManager}=await import('/modules/pneuma-nettools/scripts/netarch/type-manager.js');
  game.user.id='gm';game.users={};
  game.settings.set=async(_module,key,value)=>{window.typeWrites.push({key,value});game.settings.get=()=>value;};
  window.typeWrites=[];
  window.manager=new APTypeManager();
  manager.element=document.querySelector('.pneuma-type-manager');
  manager.close=async()=>{window.typeClosed=true;};
  const form=document.querySelector('form');
  form.dataset.applicationPart='body';
  await manager._onRender({},{});
  form.addEventListener('click',event=>{if(event.target.closest('button[type=submit]'))event.preventDefault();});
 },types);
 assert.equal(await page.locator('.ap-type-preview').count(),6);
 const layout=await page.evaluate(()=>{
  const bounds=selector=>document.querySelector(selector).getBoundingClientRect();
  const notes=bounds('.notes'),head=bounds('.ap-type-head'),list=bounds('.ap-types-list'),footer=bounds('.ap-type-footer'),content=bounds('.window-content');
  return {notesHeight:notes.height,headTop:head.top,listHeight:list.height,footerBottom:footer.bottom,contentBottom:content.bottom,scroll:document.querySelector('.window-content').scrollTop};
 });
 assert.ok(layout.notesHeight<70,'Introduction must not consume the full form height');
 assert.ok(layout.listHeight>300,'All six type rows have room to display');
 assert.ok(layout.footerBottom<=layout.contentBottom+1,'Add and Save are visible without scrolling the window');assert.equal(layout.scroll,0);
 const row=page.locator('[data-type-row=camera]');
 await row.locator('[data-field=img]').fill('modules/pneuma-nettools/assets/door.svg');
 assert.match(await row.locator('img').getAttribute('src'),/door.svg$/);
 await row.locator('button').click();assert.match(await row.locator('img').getAttribute('src'),/turret.svg$/);
 assert.equal(await page.evaluate(()=>window.pickerType),'imagevideo');
 await page.evaluate(()=>manager.capture(document.querySelector('form')));
 assert.match(await page.evaluate(()=>manager.types[1].img),/turret.svg$/);
 await row.locator('[data-field=img]').fill('modules/pneuma-nettools/assets/camera.svg');
 await row.locator('[data-field=label]').fill('Security camera');
 await page.getByRole('button',{name:'Save Types'}).click();
 assert.deepEqual(await page.evaluate(()=>[typeWrites.length,typeWrites[0]?.key,typeWrites[0]?.value.entries[1].label,window.typeClosed]),
   [1,'apTypes','Security camera',true]);

 const editor=Handlebars.compile(await readFile('dist/templates/ap-editor.hbs','utf8'))({name:'Camera',color:'#445566',noNet:true,
   nets:[{uuid:'Item.net',label:'Test Net'},{uuid:'Item.legacy',label:'Legacy Net'}]});
 await page.evaluate(async markup=>{
   const hooks={};
   window.Hooks={once(){},on:(name,fn)=>{hooks[name]=fn;return name;},off:(name)=>{delete hooks[name];}};
   window.apHooks=hooks;
   foundry.utils.getProperty=(object,path)=>path.split('.').reduce((value,key)=>value?.[key],object);
   const types=game.settings.get();
   game.settings.get=(_module,key)=>key==='netarchColors' ? {entries:[{uuid:'Item.legacy',color:'#8899aa'}]} : types;
   window.net={documentName:'Item',type:'netarch',uuid:'Item.net',flags:{'pneuma-nettools':{architecture:{network:{color:'#123456'}}}}};
   const legacy={documentName:'Item',type:'netarch',uuid:'Item.legacy'};
   const created={documentName:'Item',type:'netarch',uuid:'Item.created',name:'Security Vault'};
   window.fromUuidSync=uuid=>[net,legacy,created].find(item=>item.uuid===uuid);
   window.fromUuid=async uuid=>fromUuidSync(uuid);
   window.apScene={documentName:'Scene',flags:{'pneuma-nettools':{unassignedColor:'#445566'}},async setFlag(scope,key,value){this.flags[scope][key]=value;}};
   const {registerUI,APEditor}=await import('/modules/pneuma-nettools/scripts/netarch/ui.js');
   registerUI();
   document.body.innerHTML='<div id="token-hud"><div class="col left"><button data-action="config">Open Configuration</button></div></div>'+markup;
   const doc={parent:apScene,flags:{'pneuma-nettools':{accessPoint:true,type:'camera',discovery:{revealed:true}}},
     sheet:{render:force=>{window.tokenOpened=force;}},async update(changes){
       for(const [path,value] of Object.entries(changes)){
         const keys=path.split('.'),last=keys.pop();
         keys.reduce((object,key)=>object[key],this)[last]=value;
       }
     }};
   hooks.renderTokenHUD({object:{document:doc}},document.querySelector('#token-hud'));
   window.apEditor=new APEditor(doc);
   apEditor.bindContent(document.querySelector('.ap-editor-form'));
 },editor);
 assert.equal(await page.locator('#token-hud [data-action=config]').isVisible(),false);
 assert.equal(await page.locator('#token-hud .pneuma-ap-action').count(),4);
 assert.equal(await page.getByRole('button',{name:'Stop pulsing'}).count(),0);
 await page.locator('[name=name]').fill('Unsaved');
 await page.getByRole('button',{name:'Token Properties'}).click();
 assert.equal(await page.evaluate(()=>window.tokenOpened),true);
 assert.equal(await page.locator('[name=name]').inputValue(),'Unsaved');
 const architecture=page.getByLabel('NET Architecture',{exact:true});
 const apColor=page.getByLabel('Access Point color',{exact:true});
 const edit=page.getByRole('button',{name:'Edit',exact:true});
 const create=page.getByRole('button',{name:'Create NetArch',exact:true});
 assert.equal(await apColor.inputValue(),'#445566');
 assert.equal(await edit.isVisible(),false);
 await create.click();
 assert.equal(await architecture.inputValue(),'');
 await apColor.fill('#654321');
 await architecture.selectOption('Item.legacy');
 assert.equal(await create.isVisible(),false);
 assert.equal(await apColor.inputValue(),'#8899aa');
 assert.equal(await apColor.isDisabled(),true);
 await architecture.selectOption('Item.net');
 assert.equal(await apColor.inputValue(),'#123456');
 await edit.click();
 await page.waitForFunction(()=>window.editedArchitecture==='Item.net');
 await page.evaluate(()=>{
   net.flags['pneuma-nettools'].architecture.network.color='#987654';
   apHooks.updateItem(net,{'flags.pneuma-nettools.architecture.network.color':'#987654'});
 });
 assert.equal(await apColor.inputValue(),'#987654');
 assert.equal(await page.locator('[name=name]').inputValue(),'Unsaved');
 await page.evaluate(()=>apEditor.saveForm(null,{name:'Unsaved',type:'camera',netarch:'Item.net'}));
 assert.equal(await page.evaluate(()=>apScene.flags['pneuma-nettools'].unassignedColor),'#445566');
 await architecture.selectOption({label:'Undefined Scene NetArch'});
 assert.equal(await apColor.inputValue(),'#654321');
 assert.equal(await apColor.isEnabled(),true);
 await page.evaluate(()=>apEditor.saveForm(null,{name:'Unsaved',type:'camera',netarch:''}));
 assert.equal(await page.evaluate(()=>apScene.flags['pneuma-nettools'].unassignedColor),'#654321');
 await page.evaluate(()=>window.createResult='Item.created');
 await create.click();
 await edit.waitFor();
 assert.equal(await architecture.inputValue(),'Item.created');
 assert.equal(await apColor.isDisabled(),true);
 assert.equal(await page.locator('[name=name]').inputValue(),'Unsaved');
 assert.equal(await page.evaluate(()=>apEditor.object.flags['pneuma-nettools'].netarch),'');
 await page.evaluate(()=>apEditor.saveForm(null,{name:'Unsaved',type:'camera',netarch:document.querySelector('[name=netarch]').value}));
 assert.equal(await page.evaluate(()=>apEditor.object.flags['pneuma-nettools'].netarch),'Item.created');
 const scanner=Handlebars.compile(await readFile('dist/templates/scanner.hbs','utf8'));
 for(const hasRollCard of [true,false]) for(const showRevealAll of [true,false]){
  const controls=Array.from({length:showRevealAll?5:4},(_,key)=>({key}));
  const markup=scanner({hasRollCard,showRevealAll,hasResult:hasRollCard,result:7,runnerName:'Callie',units:'m',radius:0,
    sceneName:'Dystopian City Junction',runners:[{name:'Callie',selected:true}],pulseCount:5,pulseUnit:'times',
    selectedCount:0,visibleCount:1,totalCount:1,hasRows:true,bulkControls:controls,
    rows:[{name:'Camera (1)',type:'Camera',visible:true,netarch:'2nd NetArch',status:'All players',distanceText:'2.0',controls}]});
  const layout=await page.evaluate(markup=>{
    document.body.innerHTML='<section class="pneuma-scanner pneuma-scanner-panel" style="width:900px;background:#eee"><div class="window-content">'+markup+'</div></section>';
    const host=document.querySelector('.ap-roll-card');
    if(host) host.innerHTML='<article class="chat-message" style="height:150px;width:100%">Scanner</article>';
    const rect=selector=>document.querySelector(selector)?.getBoundingClientRect();
    const columns=selector=>Array.from(document.querySelectorAll(selector+' .ap-toggle'),cell=>cell.getBoundingClientRect().x);
    const list=document.querySelector('.ap-list');
    return {height:rect('.ap-top').height,sceneX:rect('.ap-header').x,controlsX:rect('.ap-top-controls').x,
      previewX:rect('.ap-roll-preview')?.x,previewHeight:rect('.ap-roll-preview')?.height,
      overflow:list.scrollWidth-list.clientWidth,header:columns('.ap-list-header'),rows:columns('.ap-list'),bulk:columns('.ap-bulk-bar')};
  },markup);
  assert.equal(layout.overflow,0);
  assert.deepEqual(layout.header,layout.rows);
  assert.deepEqual(layout.bulk,layout.rows);
  assert.equal(layout.rows.length,controls.length);
  assert.equal(layout.rows[1]-layout.rows[0],56);
  if(hasRollCard){
    assert.equal(layout.sceneX,layout.controlsX);
    assert.ok(layout.previewX>layout.controlsX);
    assert.equal(layout.previewHeight,150);
    assert.ok(layout.height<220);
  } else assert.ok(layout.sceneX>layout.controlsX);
 }
 console.log('Compact Scanner columns, roll preview and checkbox alignment passed.');
 console.log('Access point type layout, preview updates and draft capture passed.');
} finally {await browser.close();}
