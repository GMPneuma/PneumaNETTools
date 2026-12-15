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
  window.FilePicker=class{constructor(options){this.options=options}async render(){this.options.callback('modules/pneuma-nettools/assets/turret.svg')}};
  const {APTypeManager}=await import('/modules/pneuma-nettools/scripts/netarch/type-manager.js');
  window.manager=new APTypeManager();manager.bindContent(document.querySelector('form'));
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
 await page.evaluate(()=>manager.capture(document.querySelector('form')));
 assert.match(await page.evaluate(()=>manager.types[1].img),/turret.svg$/);
 await row.locator('[data-field=img]').fill('modules/pneuma-nettools/assets/camera.svg');

 const editor=Handlebars.compile(await readFile('dist/templates/ap-editor.hbs','utf8'))({name:'Camera'});
 await page.evaluate(async markup=>{
   const hooks={};
   window.Hooks={once(){},on:(name,fn)=>{hooks[name]=fn;}};
   const {registerUI,APEditor}=await import('/modules/pneuma-nettools/scripts/netarch/ui.js');
   registerUI();
   document.body.innerHTML='<div id="token-hud"><div class="col left"><button data-action="config">Open Configuration</button></div></div>'+markup;
   const doc={flags:{'pneuma-nettools':{accessPoint:true,discovery:{revealed:true}}},
     sheet:{render:force=>{window.tokenOpened=force;}}};
   hooks.renderTokenHUD({object:{document:doc}},document.querySelector('#token-hud'));
   new APEditor(doc).bindContent(document.querySelector('.ap-editor-form'));
 },editor);
 assert.equal(await page.locator('#token-hud [data-action=config]').isVisible(),false);
 assert.equal(await page.locator('#token-hud .pneuma-ap-action').count(),4);
 assert.equal(await page.getByRole('button',{name:'Stop pulsing'}).count(),0);
 await page.locator('[name=name]').fill('Unsaved');
 await page.getByRole('button',{name:'Token Properties'}).click();
 assert.equal(await page.evaluate(()=>window.tokenOpened),true);
 assert.equal(await page.locator('[name=name]').inputValue(),'Unsaved');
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
