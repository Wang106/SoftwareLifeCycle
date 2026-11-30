'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
function load(file,resolve){
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText;
 const module={exports:{}};
 new Function('require','module','exports',code)(resolve||require,module,module.exports);
 return module.exports;
}
const selection=load('lib/release-target-selection.ts');
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,'0')}`;
const query={kind:'application',limit:100,offset:0};
const applicationItem=(n=1,extra={})=>({id:id(n),version:'ASR-'+n,status:'DRAFT',customer:'North Customer',project:'Platform',base_id:id(9),base_version:'SSR-1',snapshot_no:'SNAP-1',...extra});
function applicationPage(items=[applicationItem()],extra={}){
 return {kind:'application',total:items.length,limit:100,offset:0,next_offset:null,items,...extra};
}
function standardPage(items=[{id:id(2),version:'SSR-1',status:'RELEASED',software:{code:'BMS',name:'Battery'},supplier:{code:'SUP',name:'Supplier'}}],extra={}){
 return {kind:'standard',total:items.length,limit:100,offset:0,next_offset:null,items,...extra};
}

test('catalog pages become release choices with software or product text and canonical UUIDs',()=>{
 const application=selection.parseReleaseCatalogPage(applicationPage([applicationItem(1,{id:id(1).toUpperCase(),project:null})]),query);
 assert.equal(application.items[0].id,id(1));
 assert.equal(application.items[0].releaseType,'APPLICATION');
 assert.equal(application.items[0].product,'North Customer');
 assert.equal(application.nextOffset,null);
 const standard=selection.parseReleaseCatalogPage(standardPage(),{kind:'standard',limit:100,offset:0});
 assert.deepEqual(standard.items[0],{id:id(2),version:'SSR-1',releaseType:'STANDARD',product:'Battery / BMS',status:'RELEASED'});
 const missing=selection.parseReleaseCatalogPage(standardPage([{id:id(3),version:'SSR-0',status:'DRAFT',software:null,supplier:null}]),{kind:'standard',limit:100,offset:0});
 assert.equal(missing.items[0].product,'Not recorded');
});

test('release catalog parsing rejects altered pages and accepts only an exact empty tail',()=>{
 const valid=applicationPage();
 for(const page of [
  {...valid,private:'secret'},{...valid,kind:'standard'},{...valid,limit:50},{...valid,offset:1},{...valid,total:2},
  {...valid,next_offset:100},{...valid,items:[applicationItem(1,{customer:''})]},{...valid,items:[applicationItem(1,{id:'not-a-uuid'})]},
  {...valid,items:[applicationItem(1),applicationItem(1)]},{...valid,items:[applicationItem(1,{version:'bad\nversion'})]},
  {...valid,items:[applicationItem(1,{base_id:'bad'})]},standardPage([{...standardPage().items[0],software:{code:'BMS',name:'Battery',extra:true}}]),
 ]) assert.equal(selection.parseReleaseCatalogPage(page,page.kind==='standard'?{kind:'standard',limit:100,offset:0}:query),null);
 const tail={kind:'application',total:1,limit:100,offset:100,next_offset:null,items:[]};
 assert.equal(selection.parseReleaseCatalogPage(tail,{kind:'application',limit:100,offset:100}).items.length,0);
 assert.equal(selection.parseReleaseCatalogPage({...tail,items:[applicationItem()]},{kind:'application',limit:100,offset:100}),null);
});

test('release option query accepts one bounded catalog page and no extra fields',()=>{
 const params=new URLSearchParams('kind=standard&limit=100&offset=0');
 assert.deepEqual(selection.parseReleaseTargetQuery(params),{kind:'standard',limit:100,offset:0});
 for(const raw of ['kind=application&limit=0&offset=0','kind=other&limit=100&offset=0','kind=application&limit=100&offset=-1','kind=application&limit=100&offset=0&q=1','kind=application&kind=standard&limit=100&offset=0','limit=100&offset=0'])
  assert.equal(selection.parseReleaseTargetQuery(new URLSearchParams(raw)),null);
});

test('release option route reads only the matching catalog page and hides invalid payloads',async()=>{
 const calls=[];
 const route=load('app/api/release-target-options/route.ts',name=>name.endsWith('/api')?{apiGet:async path=>{calls.push(path);return applicationPage();}}:name.endsWith('/release-target-selection')?selection:require(name));
 const ok=await route.GET(new Request('https://app.test/api/release-target-options?kind=application&limit=100&offset=0'));
 assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');
 assert.equal(calls[0],'/api/v1/release-catalog/application?limit=100&offset=0');
 assert.equal((await ok.json()).items[0].version,'ASR-1');
 calls.length=0;
 for(const raw of ['?kind=application&limit=100&offset=0&q=1','?kind=releases&limit=100&offset=0','']){
  const denied=await route.GET(new Request('https://app.test/api/release-target-options'+raw));
  assert.equal(denied.status,400);assert.deepEqual(await denied.json(),{error:'invalid_request'});
 }
 assert.equal(calls.length,0);
 const post=route.POST();assert.equal(post.status,405);assert.equal(post.headers.get('allow'),'GET');
 const unavailable=load('app/api/release-target-options/route.ts',name=>name.endsWith('/api')?{apiGet:async()=>null}:name.endsWith('/release-target-selection')?selection:require(name));
 const down=await unavailable.GET(new Request('https://app.test/api/release-target-options?kind=standard&limit=100&offset=0'));
 assert.equal(down.status,503);assert.deepEqual(await down.json(),{error:'release_catalog_unavailable'});
 const leaked=load('app/api/release-target-options/route.ts',name=>name.endsWith('/api')?{apiGet:async()=>({...applicationPage(),private:'secret'})}:name.endsWith('/release-target-selection')?selection:require(name));
 const hidden=await leaked.GET(new Request('https://app.test/api/release-target-options?kind=application&limit=100&offset=0'));
 assert.equal(hidden.status,503);assert.equal(JSON.stringify(await hidden.json()).includes('secret'),false);
});

test('commands page enables release selection from the public API base without granting submission',async()=>{
 const code=ts.transpileModule(fs.readFileSync('app/commands/page.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 async function run(env){const Workbench=props=>props,module={exports:{}},auth=new Proxy({authConfig:async()=>({session:{}})},{get:(obj,key)=>key in obj?obj[key]:()=>false});
  new Function('require','module','exports','process',code)(name=>name==='next/headers'?{cookies:async()=>({getAll:()=>[]})}:name==='next/link'?({children})=>children:name.endsWith('/browser-auth')?auth:name.endsWith('/browser-session')?{SESSION_COOKIE:'cookie',resolveSession:async()=>null}:name.endsWith('/command-workbench')?{__esModule:true,default:Workbench}:name.endsWith('/command-draft')?{resourceTypes:['RELEASE']}:name.endsWith('/localized')?{Localized:({children})=>children,LocalizedAttributes:({children})=>children}:require(name),module,module.exports,{env});
  const tree=await module.exports.default({searchParams:Promise.resolve({operation:'snapshot',target:id(1)})});
  const nodes=node=>{if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return[];return[node,...nodes(node.props&&node.props.children)];};
  return nodes(tree).find(node=>node.type===Workbench).props;}
 assert.equal((await run({})).releaseSelectionEnabled,false);
 assert.equal((await run({API_BASE_URL:''})).releaseSelectionEnabled,false);
 const enabled=await run({NEXT_PUBLIC_API_URL:'https://api.test'});
 assert.equal(enabled.releaseSelectionEnabled,true);assert.equal(enabled.submissionEnabled,false);assert.equal(enabled.initialTarget,id(1));
 assert.equal(JSON.stringify(enabled).includes('https://api.test'),false);
});
