'use strict';
/** Static markup only: the workbench never sends anything during render. */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-chain-ui-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
 'components/request-chain-workbench.tsx','components/localized.tsx','lib/request-chain-command.ts','lib/i18n.ts',
 '--target','ES2021','--module','commonjs','--jsx','react-jsx','--esModuleInterop','--resolveJsonModule',
 '--strict','--skipLibCheck','--outDir',output]);
fs.symlinkSync(path.resolve('node_modules'),path.join(output,'node_modules'),'dir');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const Workbench=require(path.join(output,'components/request-chain-workbench.js')).default;
const {RequestChainResult}=require(path.join(output,'components/request-chain-workbench.js'));
const {LanguageProvider}=require(path.join(output,'components/localized.js'));
const dictionary=require('../lib/i18n/zh.json');
after(()=>fs.rmSync(output,{recursive:true,force:true}));
const uid='2f7f2a1c-1111-4222-8333-444455556666';
const render=(locale,element)=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLocale:locale},element));

test('only the fields the chosen transition needs are rendered',()=>{
 const receipt=render('en',React.createElement(Workbench,{operation:'authorization-receipt',target:'PA-0081'}));
 assert.ok(receipt.includes('name="on_behalf_of"'));
 assert.ok(!receipt.includes('name="exception_reason"'));
 const effect=render('en',React.createElement(Workbench,{operation:'release-effect',target:uid}));
 assert.ok(effect.includes('name="exception_reason"'));
 assert.ok(!effect.includes('name="on_behalf_of"'));
 assert.ok(effect.includes('RELEASE_EFFECTOR'));
});

test('a disabled environment says so and offers no send button',()=>{
 for(const locale of ['zh','en']){
  const html=render(locale,React.createElement(Workbench,{operation:'change-close',target:'SCR-142',submissionEnabled:false}));
  assert.ok(html.includes(locale==='zh'?'当前环境不提供该状态推进。':'The transition is not available in this environment.'));
  assert.ok(!html.includes(locale==='zh'?'发送已确认请求':'Send confirmed request'));
  assert.ok(html.includes('SCR-142')&&html.includes('CHANGE_CLOSER'));
 }
});

test('bilingual preparation is editable and mentions the class of operation',()=>{
 for(const locale of ['zh','en']){
  const html=render(locale,React.createElement(Workbench,{operation:'test-receive',target:'TR-7'}));
  assert.ok(html.includes(locale==='zh'?'生成精确请求':'Prepare exact request'));
  assert.ok(html.includes(locale==='zh'?'接收测试单':'Receive the test release'));
  assert.ok(html.includes('name="actor_name"')&&html.includes('name="reason"'));
 }
});

test('a confirmed result names the recorded status, the request id and the original audit link',()=>{
 const command={operation:'change-close',target:'SCR-142',body:{request_id:uid,actor_name:'Closer',reason:'Done'}};
 const html=render('en',React.createElement(RequestChainResult,{state:{phase:'confirmed',error:null,command,
   receipt:{status:'CLOSED',applied:true}}}));
 assert.ok(html.includes('CLOSED'));
 assert.ok(html.includes(uid));
 assert.ok(html.includes('/activity/EVT-SCR-CLOSE-'+uid.replaceAll('-','')));
 assert.ok(html.includes('This receipt proves only that one transition was recorded.'));
});

test('an unknown outcome keeps the audit number instead of claiming success',()=>{
 const command={operation:'release-effect',target:uid,body:{request_id:uid,actor_name:'Effector',reason:'Ship',exception_reason:null}};
 const zh=render('zh',React.createElement(RequestChainResult,{state:{phase:'unknown',error:'outcome_unknown',command,receipt:null}}));
 assert.ok(zh.includes(dictionary['The outcome is unknown. Keep the request ID and the audit event number.']));
 assert.ok(!zh.includes(dictionary['Recorded status']));
});
