'use strict';
/** One proxy for the three intake creations; no network in these tests. */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-intake-proxy-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
  'lib/browser-auth.ts','lib/intake-command.ts','--target','ES2021','--module','commonjs',
  '--strict','--skipLibCheck','--outDir',output]);
const modules=new Map();
function load(file){if(modules.has(file))return modules.get(file);const exports={};modules.set(file,exports);
  vm.runInNewContext(fs.readFileSync(path.join(output,file+'.js'),'utf8'),{exports,
    require:name=>name==='server-only'?{}:name==='jose'?require('jose'):load(name.replace('./','')),
    crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob,AbortSignal,fetch,URL,URLSearchParams,Request,Response});
  return exports;}
const auth=load('browser-auth'),session=load('browser-session'),protocol=load('intake-command');
after(()=>fs.rmSync(output,{recursive:true,force:true}));
const uid=n=>`${n}2345678-1234-1234-1234-123456789abc`,principal=uid(3),sid=uid(7),origin='https://app.example.test';
const env={BROWSER_OIDC_MODE:'code',BROWSER_SESSION_MODE:'encrypted',BROWSER_SESSION_KEY:Buffer.alloc(32,9).toString('base64url'),
  BROWSER_SESSION_ORIGIN:origin,API_BASE_URL:'https://api.example.test',OIDC_ISSUER_URL:'https://id.example.test/',
  OIDC_AUDIENCE:'software-api',OIDC_CLIENT_ID:'software-web',OIDC_AUTHORIZATION_URL:'https://id.example.test/authorize',
  OIDC_TOKEN_URL:'https://id.example.test/token',OIDC_JWKS_URL:'https://id.example.test/jwks',
  INTAKE_SUBMISSION_MODE:'enabled',INTAKE_APPROVED_API_BASE_URL:'https://api.example.test',
  INTAKE_APPROVED_APP_ORIGIN:origin};
const customer={operation:'create-customer',body:{request_id:uid(2),actor_name:'Declared admin',reason:'New customer',
  code:'ACME',name:'ACME Motors',region:'APAC'}};
const project={operation:'create-project',body:{request_id:uid(4),actor_name:'Declared admin',reason:'New project',
  customer_id:uid(2),project_code:'ACME-BMS',name:'BMS platform',vehicle_platform:null}};
const change={operation:'create-change',body:{request_id:uid(5),actor_name:'Declared requester',reason:'Field report',
  request_no:'SCR-900',title:'Torque derating',source:'FIELD',scope:'PROJECT',change_type:'FIX',
  software_id:uid(6),project_id:uid(4),customer_id:null,background:null,requirement:'Derate above 60C'}};
function receipt(c){const echo=c.operation==='create-customer'?{code:c.body.code}
  :c.operation==='create-project'?{project_code:c.body.project_code}:{change_no:c.body.request_no};
  return {status:'ACTIVE',created:true,...echo};}
async function fixture(){const config=await auth.authConfig(env),now=Math.floor(Date.now()/1000);
  const value=await session.sealCookie(config.session,session.SESSION_COOKIE,{v:2,sid,binding:config.session.binding,
    issued:now,expires:now+300,principal,token:'synthetic-token'});
  return{cookie:session.SESSION_COOKIE+'='+value,me:(patch={})=>({principal:{id:principal,principal_type:'USER',display_name:'Synthetic administrator'},
    browser_session_id:sid,read_only_mode:false,active_grant_counts:{GLOBAL:0,PROJECT:1,SOFTWARE:0},...patch})};}
function request(w,body=customer,options={}){return new Request(origin+'/auth/intake',{method:options.method||'POST',
  headers:{Origin:options.origin||origin,'Sec-Fetch-Site':options.site||'same-origin','Content-Type':options.type||'application/json',
    ...(w?{Cookie:w.cookie}:{}),...options.headers},
  ...(options.method==='GET'?{}:{body:options.raw===undefined?JSON.stringify(body):options.raw})});}
function privateResponse(r){assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('pragma'),'no-cache');
  assert.equal(r.headers.get('vary'),'Cookie');assert.equal(r.headers.get('referrer-policy'),'no-referrer');}

test('the default-off gate refuses every patch without network',async()=>{
  for(const patch of [{INTAKE_SUBMISSION_MODE:undefined},{INTAKE_SUBMISSION_MODE:'true'},
    {INTAKE_APPROVED_API_BASE_URL:env.API_BASE_URL+'/'},{INTAKE_APPROVED_APP_ORIGIN:origin+'/'}]){
    let calls=0;const r=await auth.handleIntake(request(null),{...env,...patch},async()=>calls++);
    assert.equal(r.status,503);assert.equal((await r.json()).error,'intake_disabled');privateResponse(r);assert.equal(calls,0);}
});

test('POST same-origin JSON bounded request only',async()=>{
  for(const [options,status]of [[{method:'GET'},405],[{origin:'https://other.test'},403],[{site:'cross-site'},403],
    [{type:'text/plain'},415],[{raw:'{'},400],[{raw:'x'.repeat(16385)},413]]){
    let calls=0;const r=await auth.handleIntake(request(null,customer,options),env,async()=>calls++);
    assert.equal(r.status,status);assert.equal(calls,0);privateResponse(r);}
});

test('an anonymous or read-only session never reaches the backend',async()=>{
  let posts=0;
  const anonymous=await auth.handleIntake(request(null),env,async url=>{assert.ok(url.endsWith('/security/me'));return Response.json({error:'session_required'},{status:401});});
  assert.equal(anonymous.status,401);
  const w=await fixture();
  const readOnly=await auth.handleIntake(request(w),env,async(url,init)=>{assert.equal(init.method||'GET','GET');return Response.json(w.me({read_only_mode:true}));});
  assert.equal(readOnly.status,403);assert.equal((await readOnly.json()).error,'read_only_mode');assert.equal(posts,0);
});

test('each creation posts its fixed path and declared body, then projects the receipt',async()=>{
  for(const [command,path0]of [[customer,'/api/v1/customers'],[project,'/api/v1/projects'],[change,'/api/v1/changes']]){
    const w=await fixture();
    const r=await auth.handleIntake(request(w,command),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      assert.equal(url,env.API_BASE_URL+path0);assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),command.body);assert.equal(init.headers['X-Browser-Session'],sid);
      return Response.json(receipt(command));});
    assert.equal(r.status,200);const body=await r.json();
    assert.deepEqual(body,{operation:command.operation,
      reference:command.operation==='create-customer'?'ACME':command.operation==='create-project'?'ACME-BMS':'SCR-900',
      status:'ACTIVE',created:true});
    privateResponse(r);}
});

test('a duplicate or refused creation stays explicit',async()=>{
  const w=await fixture();
  const duplicate=await auth.handleIntake(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'customer code already exists'},{status:409});});
  assert.equal(duplicate.status,409);assert.equal((await duplicate.json()).error,'already_exists');
  const missing=await auth.handleIntake(request(w,project),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'customer not found'},{status:404});});
  assert.equal(missing.status,404);assert.equal((await missing.json()).error,'customer_not_found');
  const denied=await auth.handleIntake(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'insufficient_scope'},{status:403});});
  assert.equal(denied.status,403);assert.equal((await denied.json()).error,'forbidden');
});

test('a malformed success body is inconclusive, never a confirmed creation',async()=>{
  const w=await fixture();
  for(const value of [{},{...receipt(customer),created:'yes'},{...receipt(customer),code:'OTHER'},{...receipt(customer),code:42}]){
    const r=await auth.handleIntake(request(w),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      return Response.json(value);});
    assert.equal(r.status,502);assert.equal((await r.json()).error,'outcome_unknown');}
});

test('the fixed table rejects unknown operations, extra keys and malformed values',async()=>{
  for(const value of [null,[],{},{operation:'create-user',body:customer.body},
    {...customer,extra:true},{...customer,body:{...customer.body,role:'PROJECT_ADMIN'}},
    {operation:'create-customer',body:{...customer.body,code:'ACME MOTORS'}},
    {operation:'create-customer',body:{...customer.body,region:'MARS'}},
    {operation:'create-project',body:{...project.body,customer_id:'not-a-uuid'}},
    {operation:'create-change',body:{...change.body,change_type:'REWRITE'}},
    {operation:'create-change',body:{...change.body,title:'   '}}])
    assert.equal(protocol.parseIntakeCommand(value),null,JSON.stringify(value));
  const w=await fixture();let calls=0;
  const r=await auth.handleIntake(request(w,{...customer,extra:true}),env,async url=>{calls++;return Response.json(w.me());});
  assert.equal(r.status,400);assert.equal(calls,0);
});

test('the audit number is derived from the request id for a later lookup',()=>{
  assert.equal(protocol.intakeAuditEventNo(customer),'EVT-CUST-CREATE-'+uid(2).replaceAll('-',''));
  assert.equal(protocol.intakeAuditEventNo(project),'EVT-PROJ-CREATE-'+uid(4).replaceAll('-',''));
  assert.equal(protocol.intakeAuditEventNo(change),'EVT-SCR-CREATE-'+uid(5).replaceAll('-',''));
});
