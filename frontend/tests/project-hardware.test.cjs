'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

function compile(file, stubs = {}) {
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2021,
      jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true}
  }).outputText;
  const m = {exports:{}};
  new Function('module','exports','require',code)(m,m.exports, name=>stubs[name] ?? require(name));
  return m.exports;
}

const lib = compile('lib/project-hardware.ts');
const id = n => 'a0bb10ca-a000-4000-b000-' + String(n).padStart(12,'0');
const project = id(1), customer = id(2);
const row = {assignment_id:id(3), internal_project_id:id(4), internal_project_code:'PACK',
  supplier_id:id(5), supplier_code:'S1', supplier_name:'Example', model_id:id(6), model_code:'M',
  hardware_id:id(7), hardware_code:'A'};
const payload = {project_id:project,customer_id:customer,has_more:false,items:[row]};

test('hardware path only permits fixed UUIDs and bounded page offsets',()=>{
  assert.equal(lib.hardwarePath(project,customer,25),
    '/api/v1/selection-context/projects/'+project+'/bms-hardware?customer_id='+customer+'&limit=25&offset=25');
  for(const offset of [-1,3,100025,NaN]) assert.equal(lib.hardwarePath(project,customer,offset),null);
  assert.equal(lib.hardwarePath(project+'/other',customer,0),null);
  assert.equal(lib.hardwarePath(project,customer+'&x=y',0),null);
});

test('hardware results reject changed context, duplicate assignments and unexpected fields',()=>{
  assert.deepEqual(lib.parseHardware(payload,project,customer),{items:[row],hasMore:false});
  for(const delta of [{project_id:id(9)},{customer_id:id(9)},{has_more:true},{items:[row,row]},
    {items:[{...row,token:'private'}]},{items:[{...row,hardware_code:''}]},{items:[null]}])
    assert.equal(lib.parseHardware({...payload,...delta},project,customer),null);
});

test('identical labels never combine different suppliers or internal projects',()=>{
  const groups = lib.groupHardware([row,{...row,assignment_id:id(8),hardware_id:id(9),hardware_code:'B'},
    {...row,supplier_id:id(10),model_id:id(11)},{...row,internal_project_id:id(12)}]);
  assert.deepEqual(groups.map(g=>g.length),[2,1,1]);
});

test('registration pins candidates and receipts to the selected scope and request',()=>{
  const scope={project_id:project,customer_id:customer};
  const list=lib.registrationInput({...scope,offset:0});
  const {assignment_id,...candidate}=row;
  const response={...payload,items:[candidate]};
  assert.deepEqual(lib.registrationResult(response,list),{items:[candidate],has_more:false});
  assert.equal(lib.registrationResult({...response,customer_id:id(8)},list),null);
  assert.equal(lib.registrationResult(payload,list),null);
  const write={...scope,request_id:id(9),internal_project_id:id(4),supplier_id:id(5),
    model_id:id(6),hardware_id:id(7),reason:'Fit'};
  assert.deepEqual(lib.registrationInput(write),write);
  for(const delta of [{offset:0},{request_id:'abc'},{reason:'  '},{reason:'a'.repeat(501)},{actor:id(3)}])
    assert.equal(lib.registrationInput({...write,...delta}),null);
  const audit_event_no='BMS-HW-'+id(9).replaceAll('-','');
  const receipt={assignment_id,request_id:id(9),audit_event_no};
  assert.deepEqual(lib.registrationResult(receipt,write),{assignment_id,audit_event_no});
  assert.equal(lib.registrationResult({...receipt,request_id:id(8)},write),null);
  assert.equal(lib.registrationResult({...receipt,audit_event_no:'other'},write),null);
});

test('private page guards the read and distinguishes empty, unavailable and registered rows', async()=>{
  let calls=0, enabled=false, result={state:'unavailable'};
  const Page=compile('app/projects/[id]/hardware/page.tsx',{
    '../../../../components/hardware-registration':()=>null,
    'next/headers':{cookies:async()=>({get:()=>({value:'fake'})})},
    'next/link':({children,href})=>React.createElement('a',{href},children),
    '../../../../lib/project-hardware':lib,
    '../../../../lib/browser-auth':{authConfig:async()=>({session:{}}),privateDistributionSelectionConfigured:()=>enabled},
    '../../../../lib/browser-session':{readProjectHardware:async()=>{calls++;return result;}},
    '../../../../lib/api':{apiGet:async()=>null},
    '../../../../components/localized':{Localized:({children})=>children}
  }).default;
  const render=async (query={customer})=>renderToStaticMarkup(await Page({params:{id:project},searchParams:query}));
  assert.match(await render(),/disabled/);
  enabled=true;
  assert.match(await render({customer:[customer]}),/unavailable/);
  assert.equal(calls,0);
  assert.match(await render(),/unavailable/);
  result={state:'ready',items:[],hasMore:false};
  assert.match(await render(),/No hardware assigned/);
  result={state:'ready',items:[row],hasMore:true};
  const html=await render();
  assert.match(html,/Example/);
  assert.match(html,/offset=25/);
  assert.doesNotMatch(html,/fake/);
});
