'use strict';
// Exercise actual Next production handlers and bilingual SSR with auth disabled.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const net = require('node:net');
async function port() {
 const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const result=server.address().port;await new Promise(resolve=>server.close(resolve));return result;
}
async function main() {
 const selected=await port(),base=`http://127.0.0.1:${selected}`;
 const child=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(selected)],{
  env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',BROWSER_OIDC_MODE:'disabled',BROWSER_SESSION_MODE:'disabled',GRANT_STATUS_SUBMISSION_MODE:'disabled',
   GRANT_STATUS_APPROVED_API_BASE_URL:'',GRANT_STATUS_APPROVED_APP_ORIGIN:'',
   ADMIN_REGISTRATION_SUBMISSION_MODE:'disabled',ADMIN_REGISTRATION_APPROVED_API_BASE_URL:'',ADMIN_REGISTRATION_APPROVED_APP_ORIGIN:'',
   PRINCIPAL_STATUS_SUBMISSION_MODE:'disabled',PRINCIPAL_STATUS_APPROVED_API_BASE_URL:'',PRINCIPAL_STATUS_APPROVED_APP_ORIGIN:'',
   FIRST_COMMAND_SUBMISSION_MODE:'disabled',FIRST_COMMAND_APPROVED_API_BASE_URL:'',FIRST_COMMAND_APPROVED_APP_ORIGIN:'',
   EVIDENCE_COMMAND_SUBMISSION_MODE:'disabled',EVIDENCE_COMMAND_APPROVED_API_BASE_URL:'',EVIDENCE_COMMAND_APPROVED_APP_ORIGIN:'',
   ACCEPTANCE_CORRECTION_SUBMISSION_MODE:'disabled',ACCEPTANCE_CORRECTION_APPROVED_API_BASE_URL:'',ACCEPTANCE_CORRECTION_APPROVED_APP_ORIGIN:'',
   IMPACT_CORRECTION_SUBMISSION_MODE:'disabled',IMPACT_CORRECTION_APPROVED_API_BASE_URL:'',IMPACT_CORRECTION_APPROVED_APP_ORIGIN:'',
   IMPACT_WITHDRAWAL_SUBMISSION_MODE:'disabled',IMPACT_WITHDRAWAL_APPROVED_API_BASE_URL:'',IMPACT_WITHDRAWAL_APPROVED_APP_ORIGIN:'',
   RESOURCE_COMMAND_SUBMISSION_MODE:'disabled',RESOURCE_COMMAND_APPROVED_API_BASE_URL:'',RESOURCE_COMMAND_APPROVED_APP_ORIGIN:'',
   PRODUCTION_COMMAND_SUBMISSION_MODE:'disabled',PRODUCTION_COMMAND_APPROVED_API_BASE_URL:'',PRODUCTION_COMMAND_APPROVED_APP_ORIGIN:'',
   DISTRIBUTION_COMMAND_SUBMISSION_MODE:'disabled',DISTRIBUTION_COMMAND_APPROVED_API_BASE_URL:'',DISTRIBUTION_COMMAND_APPROVED_APP_ORIGIN:'',
   GOVERNANCE_COMMAND_SUBMISSION_MODE:'disabled',GOVERNANCE_COMMAND_APPROVED_API_BASE_URL:'',GOVERNANCE_COMMAND_APPROVED_APP_ORIGIN:'',
   INTAKE_SUBMISSION_MODE:'disabled',INTAKE_APPROVED_API_BASE_URL:'',INTAKE_APPROVED_APP_ORIGIN:'',
   REQUEST_CHAIN_SUBMISSION_MODE:'disabled',REQUEST_CHAIN_APPROVED_API_BASE_URL:'',REQUEST_CHAIN_APPROVED_APP_ORIGIN:'',
   ASSEMBLY_SUBMISSION_MODE:'disabled',ASSEMBLY_APPROVED_API_BASE_URL:'',ASSEMBLY_APPROVED_APP_ORIGIN:'',
   RELEASE_CHAIN_REVOCATION_SUBMISSION_MODE:'disabled',RELEASE_CHAIN_REVOCATION_APPROVED_API_BASE_URL:'',RELEASE_CHAIN_REVOCATION_APPROVED_APP_ORIGIN:'',
   APPLICATION_COMPONENT_DECLARATION_MODE:'disabled',APPLICATION_COMPONENT_DECLARATION_APPROVED_API_BASE_URL:'',APPLICATION_COMPONENT_DECLARATION_APPROVED_APP_ORIGIN:'',
   APPLICATION_RELEASE_CREATION_MODE:'disabled',APPLICATION_RELEASE_CREATION_APPROVED_API_BASE_URL:'',APPLICATION_RELEASE_CREATION_APPROVED_APP_ORIGIN:'',
   OIDC_CLIENT_SECRET:'',BROWSER_SESSION_KEY:'',API_BASE_URL:'',NEXT_PUBLIC_API_BASE_URL:'',NEXT_PUBLIC_API_URL:''},stdio:['ignore','pipe','pipe'],
 });
 let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{logs=(logs+chunk).slice(-12000);});
 try {
  let ready=false;
  for(let i=0;i<300;i++){
   if(child.exitCode!==null)throw Error(`Next exited: ${logs}`);
   try{const response=await fetch(base+'/auth/session',{signal:AbortSignal.timeout(1000)});if(response.status===503){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(ready,`Next did not become ready: ${logs}`);
  for(const [language,message,htmlLanguage] of [['zh','此环境暂未开放登录。','zh-CN'],['en','Login is not available in this environment.','en']]){
   const response=await fetch(base+'/account',{headers:{Cookie:`slc_language=${language}`}});
   assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));const html=await response.text();assert.ok(html.includes(message));assert.ok(html.includes(`lang="${htmlLanguage}"`));assert.ok(!html.includes('<form'));
   console.log(`Account SSR ${language}: 200, login unavailable and no login form`);
   const registration=await fetch(base+'/account/grants/new',{headers:{Cookie:`slc_language=${language}`}});
   assert.equal(registration.status,200);assert.ok(registration.headers.get('cache-control').includes('no-store'));
   const registrationHtml=await registration.text();assert.ok(registrationHtml.includes(message));
   assert.ok(!registrationHtml.includes('<form'));assert.ok(!registrationHtml.includes('name="subject"'));
   console.log(`Registration SSR ${language}: 200, private/no-store, unavailable and no identity form`);
   for(const path of ['/account/principals','/account/principals/12345678-1234-1234-1234-123456789abc']){
    const privatePage=await fetch(base+path,{headers:{Cookie:`slc_language=${language}`}});
    assert.equal(privatePage.status,200);assert.ok(privatePage.headers.get('cache-control').includes('no-store'));
    const privateHtml=await privatePage.text();assert.ok(privateHtml.includes(message));assert.ok(!privateHtml.includes('<form'));
    console.log(`Identity SSR ${language} ${path}: 200, private/no-store, disabled and no form`);
   }
  }
  for(const [language,title,sendLabel] of [['zh','准备生命周期请求','发送已确认的业务请求'],['en','Prepare a lifecycle request','Send confirmed business request']]) {
   for(const operation of ['impact','acceptance','resource']) {
    const response=await fetch(base+'/commands?operation='+operation,{headers:{Cookie:`slc_language=${language}`}});
    assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));
    const html=await response.text();assert.ok(html.includes(title));assert.ok(!html.includes(sendLabel));
    assert.ok(html.includes('name="target"'));assert.ok(html.includes(language==='zh'?'资源引用':'resource reference'));
    assert.ok(html.includes('name="recoveryText"'));assert.ok(html.includes(language==='zh'?'恢复原业务请求':'Restore an original business request'));
    assert.ok(html.includes(language==='zh'?'不会自动发送或查询':'never sends or queries automatically'));
    console.log(`Command SSR ${language} ${operation}: 200, no-store, preparation without send capability`);
   }
  }
  for(const [language,title,sendLabel] of [['zh','替代一个影响判断','发送已确认的更正请求'],['en','Replace an impact judgment','Send confirmed correction request']]) {
   const params=new URLSearchParams({operation:'impact-correction',target:'ISS-1',release:'23456789-1234-1234-1234-123456789abc',snapshot:'45678901-1234-1234-1234-123456789abc',predecessor:'89012345-1234-1234-1234-123456789abc',previous_decision:'AFFECTED'});
   const response=await fetch(base+'/commands?'+params,{headers:{Cookie:`slc_language=${language}`}});
   assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));
   const html=await response.text();assert.ok(html.includes(title));assert.ok(!html.includes(sendLabel));
   for(const field of ['predecessor','previousDecision','correctionReason','importText'])assert.ok(html.includes(`name="${field}"`));
   assert.ok(html.includes(params.get('predecessor')));assert.ok(html.includes(language==='zh'?'导入更正恢复且不发送':'Import correction recovery without sending'));
   console.log(`Impact correction SSR ${language}: 200, no-store, separate disabled preparation and audit-only import`);
  }
  for(const [language,title,sendLabel] of [['zh','撤销影响判断','发送已确认的撤销请求'],['en','Withdraw an impact judgment','Send confirmed withdrawal request']]) {
   const params=new URLSearchParams({operation:'impact-withdrawal',target:'ISS-1',release:'23456789-1234-1234-1234-123456789abc',snapshot:'45678901-1234-1234-1234-123456789abc',predecessor:'89012345-1234-1234-1234-123456789abc',previous_decision:'AFFECTED'});
   const response=await fetch(base+'/commands?'+params,{headers:{Cookie:`slc_language=${language}`}});assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));
   const html=await response.text();assert.ok(html.includes(title));assert.ok(!html.includes(sendLabel));for(const field of ['predecessor','previousDecision','correctionReason','importText'])assert.ok(html.includes(`name="${field}"`));
   assert.ok(html.includes(language==='zh'?'导入撤销恢复文本但不发送':'Import withdrawal recovery without sending'));
   console.log(`Impact withdrawal SSR ${language}: 200, no-store, separate disabled preparation and audit-only import`);
  }
  for(const [language,message] of [['zh','登录失败，请重试。'],['en','Sign-in failed. Please try again.']]) {
   const response=await fetch(base+'/account?auth=failed',{headers:{Cookie:`slc_language=${language}`}});assert.equal(response.status,200);assert.ok((await response.text()).includes(message));console.log(`Account error SSR ${language}: translated generic failure`);
  }
  for(const [language,message] of [['zh','尚未确认退出成功，请重试退出登录。'],['en','Sign-out could not be confirmed. Please retry signing out.']]) {
   const response=await fetch(base+'/account?auth=logout_failed',{headers:{Cookie:`slc_language=${language}`}});assert.equal(response.status,200);assert.ok((await response.text()).includes(message));console.log(`Account logout error SSR ${language}: translated retry message`);
  }
  for(const [route,method,status] of [['login','GET',405],['login','POST',503],['callback','GET',503],['session','GET',503],['logout','POST',503],['grant-status','GET',405],['grant-status','POST',503],['admin-registration','GET',405],['admin-registration','POST',503],['principal-status','GET',405],['principal-status','POST',503],['first-command','GET',405],['first-command','POST',503],['first-command-receipt','GET',405],['first-command-receipt','POST',503],['impact-correction','GET',405],['impact-correction','POST',503],['impact-correction-receipt','GET',405],['impact-correction-receipt','POST',503],['impact-withdrawal','GET',405],['impact-withdrawal','POST',503],['impact-withdrawal-receipt','GET',405],['impact-withdrawal-receipt','POST',503],['acceptance-correction','GET',405],['acceptance-correction','POST',503],['acceptance-correction-receipt','GET',405],['acceptance-correction-receipt','POST',503],['evidence-command','GET',405],['evidence-command','POST',503],['evidence-command-receipt','GET',405],['evidence-command-receipt','POST',503],['resource-command','GET',405],['resource-command','POST',503],['resource-command-receipt','GET',405],['resource-command-receipt','POST',503],['production-command','GET',405],['production-command','POST',503],['production-command-receipt','GET',405],['production-command-receipt','POST',503],['distribution-command','GET',405],['distribution-command','POST',503],['distribution-command-receipt','GET',405],['distribution-command-receipt','POST',503],['governance-command','GET',405],['governance-command','POST',503],['governance-command-receipt','GET',405],['governance-command-receipt','POST',503],['release-chain-revocation','GET',405],['release-chain-revocation','POST',503],['release-chain-revocation-receipt','GET',405],['release-chain-revocation-receipt','POST',503]]){
   const response=await fetch(`${base}/auth/${route}`,{method,headers:{Origin:base},redirect:'manual'});
   assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);
   const data=await response.json();assert.equal(data.error,status===405?'method_not_allowed':route==='grant-status'?'grant_submission_disabled':route==='admin-registration'?'registration_submission_disabled':route==='principal-status'?'principal_submission_disabled':route.startsWith('first-command')?'first_submission_disabled':route.startsWith('impact-correction')?'impact_correction_disabled':route.startsWith('impact-withdrawal')?'impact_withdrawal_disabled':route.startsWith('acceptance-correction')?'acceptance_correction_disabled':route.startsWith('evidence-command')?'evidence_submission_disabled':route.startsWith('resource-command')?'resource_submission_disabled':route.startsWith('production-command')?'production_submission_disabled':route.startsWith('distribution-command')?'distribution_submission_disabled':route.startsWith('governance-command')?'governance_submission_disabled':route.startsWith('release-chain-revocation')?'release_chain_revocation_disabled':'login_not_configured');
   console.log(`Next production route ${method} /auth/${route}: ${status}, private/no-store`);
  }
  // Additive ASR preparation checks: no identity, API base or write capability.
  for(const [language,title,message,sendLabel] of [
   ['zh','新建应用发布草稿','当前无法在线保存。公开样例保持只读，真实身份尚未配置。','提交空 DRAFT 草稿'],
   ['en','Create application release draft','Currently cannot save online. The public sample is read-only; real identity is not configured.','Submit empty DRAFT'],
  ]) {
   const response=await fetch(base+'/releases/application/new',{headers:{Cookie:`slc_language=${language}`},redirect:'manual'});
   assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));
   assert.equal(response.headers.get('location'),null);
   const html=await response.text();assert.ok(html.includes(title));assert.ok(html.includes(message));
   assert.ok(html.includes('<form'));assert.ok(!html.includes(sendLabel));assert.ok(!/<input\b[^>]*type="file"/i.test(html));
   const fieldset=html.match(/<fieldset\b[^>]*>[\s\S]*?<\/fieldset>/)?.[0];assert.ok(fieldset);
   assert.ok(!/^<fieldset\b[^>]*\bdisabled(?:[=\s>])/.test(fieldset));
   for(const field of ['project_id','standard_base_release_id','version','release_notes','reason']) {
    const tag=fieldset.match(new RegExp('<(?:input|textarea|select)\\b[^>]*id="asr-'+field+'"[^>]*>'))?.[0];
    assert.ok(tag,`ASR ${language}: editable ${field} exists`);
    assert.ok(!/\b(?:disabled|readonly)(?:[=\s>])/i.test(tag),`ASR ${language}: ${field} remains editable`);
   }
   assert.ok(html.includes(language==='zh'?'不选择':'No selection'));
   console.log(`Application release creation SSR ${language}: 200, no-store, five editable fields, cannot save online and no upload/send`);
  }
  for(const route of ['application-release-context','application-release-create','application-release-receipt']) {
   for(const [method,status,error] of [['GET',405,'method_not_allowed'],['POST',503,'application_release_creation_disabled']]) {
    const response=await fetch(`${base}/auth/${route}`,{method,headers:{Origin:base},redirect:'manual'});
    assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);
    assert.deepEqual(await response.json(),{error});
    console.log(`Next production ASR route ${method} /auth/${route}: ${status}, private/no-store`);
   }
  }
  // Component preparation has its own disabled routes and never enables uploads.
  const releaseId='22222222-2222-4222-8222-222222222222';
  for(const [language,title,message] of [
   ['zh','声明应用发布组件','当前无法在线保存。公开样例保持只读，真实身份尚未配置。'],
   ['en','Declare application release component','Currently cannot save online. The public sample is read-only; real identity is not configured.'],
  ]) {
   const response=await fetch(base+'/releases/application/'+releaseId+'/components/new',{headers:{Cookie:`slc_language=${language}`},redirect:'manual'});
   assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));assert.equal(response.headers.get('location'),null);
   const html=await response.text();assert.ok(html.includes(title));assert.ok(html.includes(message));
   assert.ok(!/<input\b[^>]*type="file"/i.test(html));
   const fieldset=html.match(/<fieldset\b[^>]*>[\s\S]*?<\/fieldset>/)?.[0];assert.ok(fieldset);assert.ok(!/^<fieldset\b[^>]*\bdisabled(?:[=\s>])/.test(fieldset));
   for(const field of ['component_definition_id','base_component_id','version','reason']){
    const tag=fieldset.match(new RegExp('<(?:input|textarea)\\b[^>]*id="asr-'+field+'"[^>]*>'))?.[0];assert.ok(tag);assert.ok(!/\b(?:disabled|readonly)(?:[=\s>])/i.test(tag));
   }
   const target=fieldset.match(/<input\b[^>]*id="asr-release_id"[^>]*>/)?.[0];assert.ok(target?.includes(releaseId));assert.ok(/\breadonly(?:[=\s>])/i.test(target));
   assert.ok(!html.includes(language==='zh'?'提交组件声明':'Submit component declaration'));
   console.log(`Application component SSR ${language}: exact ASR, editable preparation, no-store and no upload/send`);
  }
  // The request-chain proxy is default-off like every other write route.
  for(const [method,status,error] of [['GET',405,'method_not_allowed'],['POST',503,'request_chain_disabled']]){
   const response=await fetch(base+'/auth/request-chain',{method,headers:{Origin:base},redirect:'manual'});
   assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');
   assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);
   assert.deepEqual(await response.json(),{error});
   console.log(`Next production request chain route ${method} /auth/request-chain: ${status}, private/no-store`);
  }
  // The intake proxy is default-off like every other write route.
  for(const [method,status,error] of [['GET',405,'method_not_allowed'],['POST',503,'intake_disabled']]){
   const response=await fetch(base+'/auth/intake',{method,headers:{Origin:base},redirect:'manual'});
   assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');
   assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);
   assert.deepEqual(await response.json(),{error});
   console.log(`Next production intake route ${method} /auth/intake: ${status}, private/no-store`);
  }
  // Release assembly and baseline writes are default-off like every other write route.
  for(const [method,status,error] of [['GET',405,'method_not_allowed'],['POST',503,'assembly_disabled']]){
   const response=await fetch(base+'/auth/release-assembly',{method,headers:{Origin:base},redirect:'manual'});
   assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');
   assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);
   assert.deepEqual(await response.json(),{error});
   console.log(`Next production assembly route ${method} /auth/release-assembly: ${status}, private/no-store`);
  }
  for(const [route,title,disabled] of [
   ['/release-assembly','Release assembly','Assembly and baseline writes are not available in this environment.'],
   ['/baselines','Baseline packages','A baseline is a reusable manifest template. Each release that copies it still freezes its own snapshot.'],
   ['/baselines/new','Baseline packages','One baseline draft. The API decides whether the signed-in person may write it.'],
  ]){
   const response=await fetch(base+route,{headers:{Cookie:'slc_language=en'},redirect:'manual'});
   assert.equal(response.status,200);assert.ok(response.headers.get('cache-control').includes('no-store'));
   const html=await response.text();assert.ok(html.includes(title),route);
   if(route==='/baselines')assert.ok(html.includes('Baseline catalog unavailable'));
   else{
    assert.ok(html.includes(disabled),route);
    assert.ok(!html.includes('Send confirmed request'),route);
    assert.ok(html.includes('name="actor_name"'),route);
    assert.ok(!html.includes('<input type="checkbox" checked=""'),route);
   }
   console.log(`Assembly SSR ${route}: 200, no-store, write gate closed and no send`);
  }
  for(const route of ['application-component-context','application-component-create','application-component-receipt']){
   for(const [method,status,error] of [['GET',405,'method_not_allowed'],['POST',503,'application_component_declaration_disabled']]){
    const response=await fetch(`${base}/auth/${route}`,{method,headers:{Origin:base},redirect:'manual'});
    assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.ok(response.headers.get('vary').includes('Cookie'));assert.equal(response.headers.get('location'),null);assert.deepEqual(await response.json(),{error});
    console.log(`Next production ASRC route ${method} /auth/${route}: ${status}, private/no-store`);
   }
  }
 } finally {
  child.kill('SIGTERM');
  if(child.exitCode===null)await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(()=>{child.kill('SIGKILL');resolve();},2000)).then(()=>{})]);
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});



