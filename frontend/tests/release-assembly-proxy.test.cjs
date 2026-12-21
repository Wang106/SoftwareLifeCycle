'use strict';
/** One proxy for release assembly and the three baseline writes; no network in these tests. */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-assembly-proxy-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
  'lib/browser-auth.ts','lib/release-assembly-command.ts','--target','ES2021','--module','commonjs',
  '--strict','--skipLibCheck','--outDir',output]);
const modules=new Map();
function load(file){if(modules.has(file))return modules.get(file);const exports={};modules.set(file,exports);
  vm.runInNewContext(fs.readFileSync(path.join(output,file+'.js'),'utf8'),{exports,
    require:name=>name==='server-only'?{}:name==='jose'?require('jose'):load(name.replace('./','')),
    crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob,AbortSignal,fetch,URL,URLSearchParams,Request,Response});
  return exports;}
const auth=load('browser-auth'),session=load('browser-session'),protocol=load('release-assembly-command');
after(()=>fs.rmSync(output,{recursive:true,force:true}));
const uid=n=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789abc',principal=uid(3),sid=uid(7),origin='https://app.example.test';
const sha='a'.repeat(64);
const env={BROWSER_OIDC_MODE:'code',BROWSER_SESSION_MODE:'encrypted',BROWSER_SESSION_KEY:Buffer.alloc(32,9).toString('base64url'),
  BROWSER_SESSION_ORIGIN:origin,API_BASE_URL:'https://api.example.test',OIDC_ISSUER_URL:'https://id.example.test/',
  OIDC_AUDIENCE:'software-api',OIDC_CLIENT_ID:'software-web',OIDC_AUTHORIZATION_URL:'https://id.example.test/authorize',
  OIDC_TOKEN_URL:'https://id.example.test/token',OIDC_JWKS_URL:'https://id.example.test/jwks',
  ASSEMBLY_SUBMISSION_MODE:'enabled',ASSEMBLY_APPROVED_API_BASE_URL:'https://api.example.test',
  ASSEMBLY_APPROVED_APP_ORIGIN:origin};
const declared=[{component_code:'BMS-CTRL',component_version:'1.4.0',filename:'bms.hex',artifact_type:'FIRMWARE',
  storage_reference:'releases/bms.hex',sha256:sha,classification:'CONFIDENTIAL',distribution_level:'INTERNAL_ONLY',
  ai_access_policy:'DENY',rules:[]}];
const sent=[{component_code:'BMS-CTRL',component_version:'1.4.0',delta_type:'ADDED',filename:'bms.hex',
  artifact_type:'FIRMWARE',storage_reference:'releases/bms.hex',sha256:sha,controlled:true,
  classification:'CONFIDENTIAL',distribution_level:'INTERNAL_ONLY',ai_access_policy:'DENY',file_size:null,rules:[]}];
const assemble={operation:'assemble-release',target:'',body:{request_id:uid(2),actor_name:'Declared maintainer',
  reason:'Assemble from the inline manifest',release_type:'APPLICATION',version:'2.0.0',software_id:uid(6),
  project_id:uid(4),standard_base_release_id:null,baseline_package_id:null,release_notes:null,items:declared}};
const fromBaseline={operation:'assemble-release',target:'',body:{...assemble.body,request_id:uid(8),
  baseline_package_id:uid(9),items:null}};
const draft={operation:'baseline-create',target:'',body:{request_id:uid(10),actor_name:'Declared maintainer',
  reason:'Draft the reusable manifest',software_id:uid(6),name:'BMS baseline',source_standard_release_id:null,items:declared}};
const copy={operation:'baseline-create',target:'',body:{...draft.body,request_id:uid(11),
  source_standard_release_id:uid(12),items:null}};
const freeze={operation:'baseline-freeze',target:'BL-0001',body:{request_id:uid(13),actor_name:'Declared maintainer',reason:'Freeze it'}};
const retire={operation:'baseline-retire',target:'BL-0001',body:{request_id:uid(14),actor_name:'Declared maintainer',reason:'Retire it'}};
function hex(c){return c.body.request_id.replaceAll('-','');}
function assembleReceipt(c,extra={}){
  const copied=c.body.baseline_package_id!==null;
  return {request_id:c.body.request_id,release_id:uid(20),release_type:c.body.release_type,version:c.body.version,
    status:'DRAFT',snapshot_id:uid(21),snapshot_no:'SN-0001',content_hash:sha,artifact_count:1,
    manifest_source:copied?'BASELINE':'INLINE',baseline_no:copied?'BL-0001':null,baseline_content_hash:copied?sha:null,
    manifest_hash:sha,audit_event_no:'EVT-RASM-'+hex(c),created:true,...extra};
}
function draftReceipt(c,extra={}){
  return {request_id:c.body.request_id,baseline_id:uid(30),baseline_no:'BL-0001',name:c.body.name,
    software_id:c.body.software_id,status:'DRAFT',item_count:1,content_hash:null,
    source_standard_release_id:c.body.source_standard_release_id,audit_event_no:'EVT-BL-CREATE-'+hex(c),created:true,...extra};
}
function transitionReceipt(c,status,extra={}){
  return {request_id:c.body.request_id,baseline_id:uid(30),baseline_no:c.target,status,item_count:1,content_hash:sha,
    audit_event_no:(c.operation==='baseline-freeze'?'EVT-BL-FREEZE-':'EVT-BL-RETIRE-')+hex(c),created:true,...extra};
}
async function fixture(){const config=await auth.authConfig(env),now=Math.floor(Date.now()/1000);
  const value=await session.sealCookie(config.session,session.SESSION_COOKIE,{v:2,sid,binding:config.session.binding,
    issued:now,expires:now+300,principal,token:'synthetic-token'});
  return{cookie:session.SESSION_COOKIE+'='+value,me:(patch={})=>({principal:{id:principal,principal_type:'USER',display_name:'Synthetic maintainer'},
    browser_session_id:sid,read_only_mode:false,active_grant_counts:{GLOBAL:0,PROJECT:1,SOFTWARE:1},...patch})};}
function request(w,body=assemble,options={}){return new Request(origin+'/auth/release-assembly',{method:options.method||'POST',
  headers:{Origin:options.origin||origin,'Sec-Fetch-Site':options.site||'same-origin','Content-Type':options.type||'application/json',
    ...(w?{Cookie:w.cookie}:{}),...options.headers},
  ...(options.method==='GET'?{}:{body:options.raw===undefined?JSON.stringify(body):options.raw})});}
function privateResponse(r){assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('pragma'),'no-cache');
  assert.equal(r.headers.get('vary'),'Cookie');assert.equal(r.headers.get('referrer-policy'),'no-referrer');}

test('the default-off gate refuses every write without network',async()=>{
  for(const patch of [{ASSEMBLY_SUBMISSION_MODE:undefined},{ASSEMBLY_SUBMISSION_MODE:'true'},
    {ASSEMBLY_APPROVED_API_BASE_URL:env.API_BASE_URL+'/'},{ASSEMBLY_APPROVED_APP_ORIGIN:origin+'/'}]){
    let calls=0;const r=await auth.handleAssembly(request(null),{...env,...patch},async()=>calls++);
    assert.equal(r.status,503);assert.equal((await r.json()).error,'assembly_disabled');privateResponse(r);assert.equal(calls,0);}
});

test('POST same-origin JSON bounded request only',async()=>{
  for(const [options,status]of [[{method:'GET'},405],[{origin:'https://other.test'},403],[{site:'cross-site'},403],
    [{type:'text/plain'},415],[{raw:'{'},400],[{raw:'x'.repeat(131073)},413]]){
    let calls=0;const r=await auth.handleAssembly(request(null,assemble,options),env,async()=>calls++);
    assert.equal(r.status,status);assert.equal(calls,0);privateResponse(r);}
});

test('an anonymous or read-only session never reaches the backend',async()=>{
  let posts=0;
  const anonymous=await auth.handleAssembly(request(null),env,async url=>{assert.ok(url.endsWith('/security/me'));return Response.json({error:'session_required'},{status:401});});
  assert.equal(anonymous.status,401);
  const w=await fixture();
  const readOnly=await auth.handleAssembly(request(w),env,async(url,init)=>{assert.equal(init.method||'GET','GET');return Response.json(w.me({read_only_mode:true}));});
  assert.equal(readOnly.status,403);assert.equal((await readOnly.json()).error,'read_only_mode');assert.equal(posts,0);
});

test('each write posts its fixed path and normalized exact body, then projects the receipt',async()=>{
  const cases=[
    [assemble,'/api/v1/releases/assembly',c=>assembleReceipt(c),{...assemble.body,items:sent},'2.0.0','/releases/application/'+uid(20)],
    [fromBaseline,'/api/v1/releases/assembly',c=>assembleReceipt(c),{...fromBaseline.body,items:null},'2.0.0','/releases/application/'+uid(20)],
    [draft,'/api/v1/baselines',c=>draftReceipt(c),{...draft.body,items:sent},'BL-0001','/baselines/BL-0001'],
    [copy,'/api/v1/baselines',c=>draftReceipt(c),{...copy.body,items:null},'BL-0001','/baselines/BL-0001'],
    [freeze,'/api/v1/baselines/BL-0001/freeze',c=>transitionReceipt(c,'FROZEN'),freeze.body,'BL-0001','/baselines/BL-0001'],
    [retire,'/api/v1/baselines/BL-0001/retire',c=>transitionReceipt(c,'RETIRED'),retire.body,'BL-0001','/baselines/BL-0001'],
  ];
  for(const [command,path0,receipt,expectedBody,reference,resource]of cases){
    const w=await fixture();
    const r=await auth.handleAssembly(request(w,command),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      assert.equal(url,env.API_BASE_URL+path0);assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),expectedBody);assert.equal(init.headers['X-Browser-Session'],sid);
      return Response.json(receipt(command));});
    assert.equal(r.status,200);const body=await r.json();
    assert.equal(body.operation,command.operation);assert.equal(body.reference,reference);
    assert.equal(body.resource,resource);assert.equal(body.created,true);
    assert.equal(body.request_id,command.body.request_id);
    assert.ok(Array.isArray(body.details)&&body.details.length>0);
    privateResponse(r);}
});

test('a backend refusal stays itself instead of flattening into a generic conflict',async()=>{
  const w=await fixture();
  const cases=[
    [freeze,409,'baseline_not_frozen','baseline_not_frozen'],[freeze,409,'baseline_retired','baseline_retired'],
    [draft,422,'manifest_incomplete:bms.hex','manifest_incomplete:bms.hex'],
    [assemble,422,'duplicate_component_version','duplicate_component_version'],
    [assemble,422,'snapshot_rejected:controlled artifact requires sha256','snapshot_rejected:controlled artifact requires sha256'],
    [assemble,409,'baseline_content_diverged','baseline_content_diverged'],
    [assemble,404,'component_not_found:BMS-CTRL','component_not_found:BMS-CTRL'],
    [assemble,404,'software_not_found','software_not_found'],
    [assemble,403,'read_only_mode','read_only_mode'],
  ];
  for(const [command,status,detail,error]of cases){
    const r=await auth.handleAssembly(request(w,command),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      return Response.json({detail},{status});});
    assert.equal(r.status,status);assert.equal((await r.json()).error,error);}
  const denied=await auth.handleAssembly(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'insufficient_scope'},{status:403});});
  assert.equal(denied.status,403);assert.equal((await denied.json()).error,'forbidden');
  const malformed=await auth.handleAssembly(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:[{loc:['body','version'],msg:'too long'}]},{status:422});});
  assert.equal(malformed.status,422);assert.equal((await malformed.json()).error,'invalid_request');
  const barePrefix=await auth.handleAssembly(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'manifest_incomplete:'},{status:422});});
  assert.equal(barePrefix.status,422);assert.equal((await barePrefix.json()).error,'invalid_request');
});

test('a malformed success body is inconclusive, never a confirmed creation',async()=>{
  const w=await fixture();
  const cases=[
    [assemble,{}],[assemble,{...assembleReceipt(assemble),release_id:'not-a-uuid'}],
    [assemble,{...assembleReceipt(assemble),content_hash:'A'.repeat(64)}],
    [assemble,{...assembleReceipt(assemble),created:'yes'}],
    [assemble,{...assembleReceipt(assemble),request_id:uid(77)}],
    [assemble,{...assembleReceipt(assemble),manifest_source:'BASELINE'}],
    [fromBaseline,{...assembleReceipt(fromBaseline),manifest_source:'INLINE',baseline_no:null,baseline_content_hash:null}],
    [draft,{...draftReceipt(draft),name:'Other baseline'}],
    [draft,{...draftReceipt(draft),baseline_no:'BL-0001; rm'}],
    [freeze,{...transitionReceipt(freeze,'FROZEN'),status:'RETIRED'}],
    [retire,{...transitionReceipt(retire,'RETIRED'),baseline_no:'BL-0002'}],
  ];
  for(const [command,value]of cases){
    const r=await auth.handleAssembly(request(w,command),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      return Response.json(value);});
    assert.equal(r.status,502,JSON.stringify(value).slice(0,120));assert.equal((await r.json()).error,'outcome_unknown');}
});

test('the fixed table rejects unknown operations, extra keys and malformed values',async()=>{
  for(const value of [null,[],{},{operation:'delete-release',target:'',body:assemble.body},
    {...assemble,extra:true},{...assemble,body:{...assemble.body,status:'ACTIVE'}},
    {operation:'assemble-release',target:'BL-0001',body:assemble.body},
    {...draft,body:{...draft.body,release_type:'STANDARD'}},
    {operation:'assemble-release',target:'',body:{...assemble.body,release_type:'PATCH'}},
    {operation:'assemble-release',target:'',body:{...assemble.body,release_type:'STANDARD'}},
    {operation:'assemble-release',target:'',body:{...assemble.body,release_type:'STANDARD',project_id:null,standard_base_release_id:uid(9)}},
    {operation:'assemble-release',target:'',body:{...assemble.body,project_id:null}},
    {operation:'assemble-release',target:'',body:{...assemble.body,baseline_package_id:uid(9)}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:null}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],owner:'me'}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],sha256:'A'.repeat(64)}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],classification:'SECRET'}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],component_code:' BMS'}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],delta_type:'REMOVED'}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],file_size:-1}]}},
    {operation:'assemble-release',target:'',body:{...assemble.body,items:[{...declared[0],rules:[
      {recipient_type:'CUSTOMER',purpose:'PRODUCTION',decision:'ALLOW',recipient_code:'CUS-1'},
      {recipient_type:'CUSTOMER',purpose:'PRODUCTION',decision:'DENY',recipient_code:'CUS-1'}]}]}},
    {...draft,body:{...draft.body,items:null}},
    {...draft,body:{...draft.body,source_standard_release_id:uid(12)}},
    {operation:'baseline-create',target:'BL-0001',body:draft.body},
    {operation:'baseline-freeze',target:'BL 0001',body:freeze.body},
    {operation:'baseline-retire',target:'',body:retire.body},
    {operation:'baseline-freeze',target:'BL-0001',body:{...freeze.body,request_id:'00000000-0000-0000-0000-000000000000'}},
    {operation:'baseline-freeze',target:'BL-0001',body:{...freeze.body,request_id:uid(13).toUpperCase()}},
    {operation:'baseline-freeze',target:'BL-0001',body:{...freeze.body,reason:'two\nlines'}}])
    assert.equal(protocol.parseAssemblyCommand(value),null,JSON.stringify(value).slice(0,160));
  const w=await fixture();let calls=0;
  const r=await auth.handleAssembly(request(w,{...assemble,extra:true}),env,async url=>{calls++;return Response.json(w.me());});
  assert.equal(r.status,400);assert.equal(calls,0);
});

test('optional manifest fields normalize to the exact server shape',()=>{
  const minimal=[{component_code:'BMS-CTRL',filename:'bms.hex',artifact_type:'HEX',storage_reference:'releases/bms.hex',
    classification:'PUBLIC',distribution_level:'EXTERNAL',ai_access_policy:'EXTERNAL_AI_ALLOWED',
    rules:[{recipient_type:'CUSTOMER',purpose:'PRODUCTION',decision:'APPROVAL_REQUIRED'}]}];
  const parsed=protocol.parseAssemblyCommand({operation:'assemble-release',target:'',body:{...assemble.body,items:minimal}});
  assert.ok(parsed);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.body.items)),[{component_code:'BMS-CTRL',component_version:null,
    delta_type:'ADDED',filename:'bms.hex',artifact_type:'HEX',storage_reference:'releases/bms.hex',sha256:null,
    controlled:true,classification:'PUBLIC',distribution_level:'EXTERNAL',ai_access_policy:'EXTERNAL_AI_ALLOWED',
    file_size:null,rules:[{recipient_type:'CUSTOMER',purpose:'PRODUCTION',decision:'APPROVAL_REQUIRED',recipient_code:null}]}]);
  const standard=protocol.parseAssemblyCommand({operation:'assemble-release',target:'',body:{...assemble.body,
    release_type:'STANDARD',project_id:null,standard_base_release_id:null}});
  assert.ok(standard);assert.equal(standard.body.release_type,'STANDARD');
  // A standard release takes no project and no base release, exactly like the server rule.
  assert.equal(protocol.parseAssemblyCommand({operation:'assemble-release',target:'',body:{...assemble.body,
    release_type:'STANDARD',project_id:null,standard_base_release_id:uid(9)}}),null);
  assert.equal(protocol.parseAssemblyCommand({operation:'assemble-release',target:'',body:{...assemble.body,
    release_type:'STANDARD',project_id:uid(4),standard_base_release_id:null}}),null);
});

test('the projected receipt is accepted by the page-side reader and a tampered link is not',()=>{
  const command=protocol.parseAssemblyCommand(draft);assert.ok(command);
  const receipt=protocol.projectAssemblyReceipt(draftReceipt(draft),command);
  assert.ok(receipt);assert.equal(receipt.resource,'/baselines/BL-0001');
  assert.deepEqual(protocol.readAssemblyReceipt(JSON.parse(JSON.stringify(receipt))),receipt);
  assert.equal(protocol.readAssemblyReceipt({...receipt,resource:'javascript:alert(1)'}),null);
  assert.equal(protocol.readAssemblyReceipt({...receipt,details:[{label:'x'}]}),null);
});

test('the audit number is derived from the request id for a later lookup',()=>{
  assert.equal(protocol.assemblyAuditEventNo(assemble),'EVT-RASM-'+hex(assemble));
  assert.equal(protocol.assemblyAuditEventNo(draft),'EVT-BL-CREATE-'+hex(draft));
  assert.equal(protocol.assemblyAuditEventNo(freeze),'EVT-BL-FREEZE-'+hex(freeze));
  assert.equal(protocol.assemblyAuditEventNo(retire),'EVT-BL-RETIRE-'+hex(retire));
});