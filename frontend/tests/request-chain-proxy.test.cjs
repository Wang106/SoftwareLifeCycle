'use strict';
/** One proxy for the five request-chain transitions; no network in these tests. */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-chain-proxy-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
  'lib/browser-auth.ts','lib/request-chain-command.ts','--target','ES2021','--module','commonjs',
  '--strict','--skipLibCheck','--outDir',output]);
const modules=new Map();
function load(file){if(modules.has(file))return modules.get(file);const exports={};modules.set(file,exports);
  vm.runInNewContext(fs.readFileSync(path.join(output,file+'.js'),'utf8'),{exports,
    require:name=>name==='server-only'?{}:name==='jose'?require('jose'):load(name.replace('./','')),
    crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob,AbortSignal,fetch,URL,URLSearchParams,Request,Response});
  return exports;}
const auth=load('browser-auth'),session=load('browser-session'),protocol=load('request-chain-command');
after(()=>fs.rmSync(output,{recursive:true,force:true}));
const uid=n=>`${n}2345678-1234-1234-1234-123456789abc`,principal=uid(3),sid=uid(7),origin='https://app.example.test';
const env={BROWSER_OIDC_MODE:'code',BROWSER_SESSION_MODE:'encrypted',BROWSER_SESSION_KEY:Buffer.alloc(32,9).toString('base64url'),
  BROWSER_SESSION_ORIGIN:origin,API_BASE_URL:'https://api.example.test',OIDC_ISSUER_URL:'https://id.example.test/',
  OIDC_AUDIENCE:'software-api',OIDC_CLIENT_ID:'software-web',OIDC_AUTHORIZATION_URL:'https://id.example.test/authorize',
  OIDC_TOKEN_URL:'https://id.example.test/token',OIDC_JWKS_URL:'https://id.example.test/jwks',
  REQUEST_CHAIN_SUBMISSION_MODE:'enabled',REQUEST_CHAIN_APPROVED_API_BASE_URL:'https://api.example.test',
  REQUEST_CHAIN_APPROVED_APP_ORIGIN:origin};
const close={operation:'change-close',target:'SCR-142',body:{request_id:uid(2),actor_name:'Declared closer',reason:'Delivered and verified'}};
const effect={operation:'release-effect',target:uid(1),body:{request_id:uid(4),actor_name:'Declared effector',reason:'Ready to ship',exception_reason:null}};
const receiptCommand={operation:'authorization-receipt',target:'PA-0081',body:{request_id:uid(5),actor_name:'Declared recorder',reason:'Line confirmed',on_behalf_of:'Line 3 shift lead'}};
function receipt(c){const echo=c.operation==='release-effect'?{release_id:c.target}
  :c.operation==='authorization-receipt'?{authorization_no:c.target}
  :c.operation==='change-close'?{change_no:c.target}:{test_release_no:c.target};
  return {status:'CLOSED',applied:true,...echo};}
async function fixture(){const config=await auth.authConfig(env),now=Math.floor(Date.now()/1000);
  const value=await session.sealCookie(config.session,session.SESSION_COOKIE,{v:2,sid,binding:config.session.binding,
    issued:now,expires:now+300,principal,token:'synthetic-token'});
  return{cookie:session.SESSION_COOKIE+'='+value,me:(patch={})=>({principal:{id:principal,principal_type:'USER',display_name:'Synthetic operator'},
    browser_session_id:sid,read_only_mode:false,active_grant_counts:{GLOBAL:0,PROJECT:1,SOFTWARE:0},...patch})};}
function request(w,body=close,options={}){return new Request(origin+'/auth/request-chain',{method:options.method||'POST',
  headers:{Origin:options.origin||origin,'Sec-Fetch-Site':options.site||'same-origin','Content-Type':options.type||'application/json',
    ...(w?{Cookie:w.cookie}:{}),...options.headers},
  ...(options.method==='GET'?{}:{body:options.raw===undefined?JSON.stringify(body):options.raw})});}
function privateResponse(r){assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('pragma'),'no-cache');
  assert.equal(r.headers.get('vary'),'Cookie');assert.equal(r.headers.get('referrer-policy'),'no-referrer');}

test('exact default-off gate refuses every patch without network',async()=>{
  for(const patch of [{REQUEST_CHAIN_SUBMISSION_MODE:undefined},{REQUEST_CHAIN_SUBMISSION_MODE:'true'},
    {REQUEST_CHAIN_APPROVED_API_BASE_URL:env.API_BASE_URL+'/'},{REQUEST_CHAIN_APPROVED_APP_ORIGIN:origin+'/'}]){
    let calls=0;const r=await auth.handleRequestChain(request(null),{...env,...patch},async()=>calls++);
    assert.equal(r.status,503);assert.equal((await r.json()).error,'request_chain_disabled');privateResponse(r);assert.equal(calls,0);}
});

test('POST same-origin JSON bounded request only',async()=>{
  for(const [options,status]of [[{method:'GET'},405],[{origin:'https://other.test'},403],[{site:'cross-site'},403],
    [{type:'text/plain'},415],[{raw:'{'},400],[{raw:'x'.repeat(8193)},413]]){
    let calls=0;const r=await auth.handleRequestChain(request(null,close,options),env,async()=>calls++);
    assert.equal(r.status,status);assert.equal(calls,0);privateResponse(r);}
});

test('an anonymous or read-only session never reaches the backend',async()=>{
  let posts=0;
  const anonymous=await auth.handleRequestChain(request(null),env,async url=>{assert.ok(url.endsWith('/security/me'));return Response.json({error:'session_required'},{status:401});});
  assert.equal(anonymous.status,401);
  const w=await fixture();
  const readOnly=await auth.handleRequestChain(request(w),env,async(url,init)=>{assert.equal(init.method||'GET','GET');return Response.json(w.me({read_only_mode:true}));});
  assert.equal(readOnly.status,403);assert.equal((await readOnly.json()).error,'read_only_mode');assert.equal(posts,0);
});

test('the transition posts the fixed path and declared body, then projects the receipt',async()=>{
  for(const [command,path0]of [[close,'/api/v1/changes/SCR-142/close'],
    [{operation:'test-receive',target:'TR-7',body:{request_id:uid(6),actor_name:'Declared owner',reason:'Accepted'}},'/api/v1/testing/releases/TR-7/receive'],
    [{operation:'test-close',target:'TR-7',body:{request_id:uid(8),actor_name:'Declared owner',reason:'Finished'}},'/api/v1/testing/releases/TR-7/close'],
    [effect,`/api/v1/releases/${uid(1)}/effect`],[receiptCommand,'/api/v1/authorizations/PA-0081/receipt']]){
    const w=await fixture();
    const r=await auth.handleRequestChain(request(w,command),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      assert.equal(url,env.API_BASE_URL+path0);assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),command.body);assert.equal(init.headers['X-Browser-Session'],sid);
      return Response.json(receipt(command));});
    assert.equal(r.status,200);const body=await r.json();
    assert.deepEqual(body,{operation:command.operation,target:command.target,status:'CLOSED',applied:true});
    privateResponse(r);}
});

test('a separation-of-duties refusal stays itself and is not a generic conflict',async()=>{
  const w=await fixture();
  const r=await auth.handleRequestChain(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'separation_of_duties'},{status:403});});
  assert.equal(r.status,403);assert.equal((await r.json()).error,'separation_of_duties');
});

test('an effect without an effective decision reports the required approval',async()=>{
  const w=await fixture();
  const r=await auth.handleRequestChain(request(w,effect),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'approval_required'},{status:409});});
  assert.equal(r.status,409);assert.equal((await r.json()).error,'approval_required');
});

test('a malformed success body is inconclusive, never a confirmed transition',async()=>{
  const w=await fixture();
  for(const value of [{},{...receipt(close),applied:'yes'},{...receipt(close),change_no:'OTHER'},{...receipt(close),change_no:42}]){
    const r=await auth.handleRequestChain(request(w),env,async(url,init)=>{
      if(url.endsWith('/security/me'))return Response.json(w.me());
      return Response.json(value);});
    assert.equal(r.status,502);assert.equal((await r.json()).error,'outcome_unknown');}
});

test('unknown upstream failures are inconclusive rather than success',async()=>{
  const w=await fixture();
  const r=await auth.handleRequestChain(request(w),env,async(url,init)=>{
    if(url.endsWith('/security/me'))return Response.json(w.me());
    return Response.json({detail:'teapot'},{status:418});});
  assert.equal(r.status,502);
});

test('the fixed table rejects unknown operations, extra keys and malformed identifiers',async()=>{
  for(const value of [null,[],{},{operation:'deploy',target:'SCR-1',body:close.body},
    {...close,extra:true},{...close,body:{...close.body,role:'RELEASE_EFFECTOR'}},
    {operation:'change-close',target:'SCR 1',body:close.body},
    {operation:'release-effect',target:'not-a-uuid',body:effect.body},
    {operation:'authorization-receipt',target:'PA-0081',body:{...receiptCommand.body,on_behalf_of:'  '}}])
    assert.equal(protocol.parseChainCommand(value),null,JSON.stringify(value));
  const w=await fixture();let calls=0;
  const r=await auth.handleRequestChain(request(w,{...close,extra:true}),env,async url=>{calls++;return Response.json(w.me());});
  assert.equal(r.status,400);assert.equal(calls,0);
});

test('the audit number is derived from the request id for a later lookup',()=>{
  assert.equal(protocol.chainAuditEventNo(close),'EVT-SCR-CLOSE-'+uid(2).replaceAll('-',''));
  assert.equal(protocol.chainAuditEventNo(effect),'EVT-REL-EFFECT-'+uid(4).replaceAll('-',''));
  assert.equal(protocol.chainAuditEventNo(receiptCommand),'EVT-PA-RECEIPT-'+uid(5).replaceAll('-',''));
});
