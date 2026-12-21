'use strict';
/** Static markup only: the workbench never sends anything during render. */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-assembly-ui-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
 'components/assembly-workbench.tsx','components/localized.tsx','lib/release-assembly-command.ts','lib/i18n.ts',
 '--target','ES2021','--module','commonjs','--jsx','react-jsx','--esModuleInterop','--resolveJsonModule',
 '--strict','--skipLibCheck','--outDir',output]);
fs.symlinkSync(path.resolve('node_modules'),path.join(output,'node_modules'),'dir');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {default:Workbench,AssemblyResult}=require(path.join(output,'components/assembly-workbench.js'));
const {LanguageProvider}=require(path.join(output,'components/localized.js'));
const dictionary=require('../lib/i18n/zh.json');
after(()=>fs.rmSync(output,{recursive:true,force:true}));
const uid='2f7f2a1c-1111-4222-8333-444455556666';
const render=(locale,element)=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLocale:locale},element));

test('only the fields the chosen write needs are rendered',()=>{
 const draft=render('en',React.createElement(Workbench,{operation:'baseline-create'}));
 assert.ok(draft.includes('name="name"')&&draft.includes('name="software_id"')&&draft.includes('name="source_standard_release_id"'));
 assert.ok(draft.includes('name="manifest"'));
 assert.ok(!draft.includes('name="release_type"'));
 assert.ok(draft.includes('SOFTWARE_MAINTAINER'));
 const assemble=render('en',React.createElement(Workbench,{operation:'assemble-release'}));
 for(const field of ['release_type','version','software_id','project_id','standard_base_release_id','baseline_package_id','release_notes','manifest'])
  assert.ok(assemble.includes('name="'+field+'"'),field);
 const freeze=render('en',React.createElement(Workbench,{operation:'baseline-freeze',target:'BL-0001'}));
 assert.ok(freeze.includes('BL-0001'));
 assert.ok(freeze.includes('name="reason"')&&!freeze.includes('name="manifest"'));
 assert.ok(!freeze.includes('name="name"'));
 assert.ok(freeze.includes('Freeze the baseline package'));
});

test('a disabled environment says so and offers no send button',()=>{
 for(const locale of ['zh','en']){
  const html=render(locale,React.createElement(Workbench,{operation:'assemble-release',submissionEnabled:false}));
  assert.ok(html.includes(locale==='zh'?'当前环境不提供装配与基线写入。':'Assembly and baseline writes are not available in this environment.'));
  assert.ok(!html.includes(locale==='zh'?'发送已确认请求':'Send confirmed request'));
  assert.ok(html.includes(locale==='zh'?(dictionary['SOFTWARE_MAINTAINER']??'SOFTWARE_MAINTAINER'):'SOFTWARE_MAINTAINER'));
 }
});

test('bilingual preparation is editable and names the operation',()=>{
 for(const locale of ['zh','en']){
  const html=render(locale,React.createElement(Workbench,{operation:'baseline-create'}));
  assert.ok(html.includes(locale==='zh'?'生成精确请求':'Prepare exact request'));
  assert.ok(html.includes(locale==='zh'?dictionary['Draft a baseline package']:'Draft a baseline package'));
  assert.ok(html.includes('name="actor_name"')&&html.includes('name="reason"'));
  assert.ok(html.includes(locale==='zh'?'清单条目（JSON）':'Manifest items (JSON)'));
 }
});

test('a confirmed result names the recorded status, the request id and both original links',()=>{
 const command={operation:'assemble-release',target:'',body:{request_id:uid,actor_name:'Maintainer',reason:'Assemble',
  release_type:'APPLICATION',version:'2.0.0'}};
 const receipt=protocolReceipt();
 const html=render('en',React.createElement(AssemblyResult,{state:{phase:'confirmed',error:null,command,receipt}}));
 assert.ok(html.includes('2.0.0'));
 assert.ok(html.includes('DRAFT'));
 assert.ok(html.includes(uid));
 assert.ok(html.includes('/activity/EVT-RASM-'+uid.replaceAll('-','')));
 assert.ok(html.includes('/releases/application/'+uid));
 assert.ok(html.includes('This receipt proves only that one row, one audit event and one snapshot were recorded.'));
 assert.ok(html.includes('SN-0001'));
});

test('an unknown outcome keeps the audit number instead of claiming success',()=>{
 const command={operation:'baseline-freeze',target:'BL-0001',body:{request_id:uid,actor_name:'Maintainer',reason:'Freeze'}};
 for(const locale of ['zh','en']){
  const html=render(locale,React.createElement(AssemblyResult,{state:{phase:'unknown',error:'outcome_unknown',command,receipt:null}}));
  assert.ok(html.includes(locale==='zh'?dictionary['The outcome is unknown. Keep the request ID and the audit event number.']
   :'The outcome is unknown. Keep the request ID and the audit event number.'));
  assert.ok(!html.includes(locale==='zh'?dictionary['Recorded reference']:'Recorded reference'));
  assert.ok(!html.includes(locale==='zh'?dictionary['Recorded status']:'Recorded status'));
 }
});

function protocolReceipt(){
 return {operation:'assemble-release',request_id:uid,reference:'2.0.0',status:'DRAFT',created:true,
  audit_event_no:'EVT-RASM-'+uid.replaceAll('-',''),resource:'/releases/application/'+uid,
  details:[{label:'Release ID',value:uid},{label:'Snapshot number',value:'SN-0001'}]};
}