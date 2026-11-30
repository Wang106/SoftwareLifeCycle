'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const output=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'slc-release-target-'));
require('node:child_process').execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),
 'components/command-workbench.tsx','components/localized.tsx','--target','ES2021','--module','commonjs','--jsx','react-jsx',
 '--esModuleInterop','--resolveJsonModule','--strict','--skipLibCheck','--outDir',output]);
fs.symlinkSync(path.resolve('node_modules'),path.join(output,'node_modules'),'dir');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const Component=require(path.join(output,'components/command-workbench.js')).default;
const Selector=require(path.join(output,'components/release-target-selector.js')).default;
const {LanguageProvider}=require(path.join(output,'components/localized.js'));
const dictionary=require('../lib/i18n/zh.json');
const uid=(prefix,n=1)=>`${prefix}-1234-1234-1234-${String(n).padStart(12,'0')}`;
const release=uid('11111111'),standard=uid('22222222'),manual=uid('33333333');
const applicationItem=n=>({id:uid('11111111',n),version:'ASR-'+n,status:'DRAFT',customer:'North Customer',project:'Platform',base_id:standard,base_version:'SSR-1',snapshot_no:'SNAP-1'});
function applicationPage(offset=0,total=1){const count=Math.min(100,Math.max(0,total-offset));
 return {kind:'application',total,limit:100,offset,next_offset:offset+100<total?offset+100:null,items:Array.from({length:count},(_,index)=>applicationItem(offset+index+1))};}
function standardPage(){return {kind:'standard',total:1,limit:100,offset:0,next_offset:null,items:[{id:standard,version:'SSR-9',status:'RELEASED',software:{code:'BMS',name:'Battery'},supplier:{code:'SUP',name:'Supplier'}}]};}
const workbenchProps=()=>({initialOperation:'snapshot',initialTarget:release,initialStep:'',initialContext:{},submissionEnabled:true,recoveryEnabled:true,releaseSelectionEnabled:true});
function nodesOf(root){function nodes(node){if(arguments.length===0)node=root;if(Array.isArray(node))return node.flatMap(item=>nodes(item));if(!node||typeof node!=='object')return[];return[node,...nodes(node.props?node.props.children:undefined)];}return nodes;}
function textOf(root){function text(node){if(arguments.length===0)node=root;if(Array.isArray(node))return node.map(item=>text(item)).join('');if(typeof node==='string'||typeof node==='number')return String(node);return node&&typeof node==='object'?text(node.props?node.props.children:undefined):'';}return text;}
function workbenchHarness(initial=workbenchProps()){
 const values=[],effects=[];let index=0,tree,work=[],current=initial;
 const hooks={useState(initialState){const i=index++;if(!(i in values))values[i]=initialState;return[values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next;}];},
  useRef(initialState){const i=index++;if(!(i in values))values[i]={current:initialState};return values[i];},
  useEffect(fn,deps){const i=index++,old=effects[i];if(!old||deps.some((dep,position)=>!Object.is(dep,old.deps[position])))work.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(output,'components/command-workbench.js'),'utf8'),{exports,
  require:name=>name==='react'?hooks:name==='./localized'?{Localized:({children})=>children}:name==='./first-command-result'?require(path.join(output,'components/first-command-result.js')):
   name==='react/jsx-runtime'||name==='next/link'?require(name):require(path.resolve(output,'components',name)),
  crypto:globalThis.crypto,window:{addEventListener(){},removeEventListener(){},location:{origin:'https://app.test'}},navigator:{clipboard:{writeText:async()=>{}}},Error,JSON});
 const nodes=()=>nodesOf(tree)(),text=()=>textOf(tree)();
 function rerender(next=current){current=next;index=0;work=[];tree=exports.default(current);for(const fn of work)fn();return tree;}
 function target(){return nodes().find(item=>item.props&&item.props.name==='target');}
 function selector(){return nodes().find(item=>item.type===Selector);}
 function button(label){return nodes().find(item=>item.type==='button'&&textOf(item)()===label);}
 rerender();
 return {render:rerender,nodes,text,target,selector,button,props:()=>current};
}
function selectorHarness(changes={}){
 const values=[],effects=[];let index=0,tree,work=[],applied=[],current={contextKey:'key',enabled:true,locked:false,target:'',onSelect:id=>{applied.push(id);return true;},...changes};
 const hooks={useState(initialState){const i=index++;if(!(i in values))values[i]=initialState;return[values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next;}];},
  useRef(initialState){const i=index++;if(!(i in values))values[i]={current:initialState};return values[i];},
  useEffect(fn,deps){const i=index++,old=effects[i];if(!old||deps.some((dep,position)=>!Object.is(dep,old.deps[position])))work.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(output,'components/release-target-selector.js'),'utf8'),{exports,
  require:name=>name==='react'?hooks:name==='./localized'?{Localized:({children})=>children}:name==='react/jsx-runtime'?require(name):name.includes('release-target-selection')?require(path.join(output,'lib/release-target-selection.js')):require(name),
  fetch:(...args)=>globalThis.fetch(...args),AbortController,AbortSignal,Error,JSON});
 const nodes=()=>nodesOf(tree)(),text=()=>textOf(tree)();
 function rerender(next=current){current=next;index=0;work=[];tree=exports.default(current);for(const fn of work)fn();return tree;}
 function button(label){return nodes().find(item=>item.type==='button'&&textOf(item)()===label);}
 rerender();
 return {render:rerender,nodes,text,button,applied,props:()=>current};
}
async function flush(){await new Promise(resolve=>setTimeout(resolve,0));await new Promise(resolve=>setTimeout(resolve,0));}
function optionText(select,read){return [].concat(select.props.children).flat().filter(item=>item&&item.props&&item.props.value).map(item=>read(item));}
after(()=>fs.rmSync(output,{recursive:true,force:true}));

test('dropdown selection fills the release UUID and manual clear restores entry',()=>{
 const h=workbenchHarness();assert.equal(h.selector().props.enabled,true);assert.equal(h.selector().props.target,release);assert.equal(h.target().props.value,release);assert.equal(h.target().props.readOnly,false);
 assert.equal(h.selector().props.onSelect('not-a-uuid'),false);assert.equal(h.target().props.value,release);
 assert.equal(h.selector().props.onSelect(standard),true);h.render();assert.equal(h.target().props.value,standard);assert.equal(h.target().props.readOnly,true);
 h.target().props.onChange({target:{value:manual}});h.render();assert.equal(h.target().props.value,standard);
 h.button('Switch to manual entry and clear selected context').props.onClick();h.render();assert.equal(h.target().props.value,'');assert.equal(h.target().props.readOnly,false);
 h.target().props.onChange({target:{value:manual}});h.render();h.nodes().find(item=>item.type==='form').props.onSubmit({preventDefault(){}});h.render();
 assert.ok(h.text().includes('/api/v1/releases/'+manual+'/create-snapshot'));
});

test('URL prefill can be prepared when release selection is disabled and does not fetch',async()=>{
 let calls=0;const old=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw new Error('unexpected');};
 try{const h=workbenchHarness({...workbenchProps(),releaseSelectionEnabled:false});await flush();h.render();
  assert.equal(calls,0);assert.equal(h.selector().props.onSelect(standard),false);assert.equal(h.target().props.value,release);assert.equal(h.target().props.readOnly,false);
  h.nodes().find(item=>item.type==='form').props.onSubmit({preventDefault(){}});h.render();assert.ok(h.text().includes('/api/v1/releases/'+release+'/create-snapshot'));
 }finally{globalThis.fetch=old;}
});

test('an uncertain snapshot command rejects a later release selection',async()=>{
 const h=workbenchHarness();assert.equal(h.selector().props.onSelect(standard),true);h.render();
 h.nodes().find(item=>item.type==='form').props.onSubmit({preventDefault(){}});h.render();
 h.nodes().find(item=>item.type==='input'&&item.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();
 const old=globalThis.fetch;try{globalThis.fetch=async()=>{throw new Error('lost');};await h.button('Send confirmed business request').props.onClick();h.render();
  assert.equal(h.selector().props.locked,true);assert.equal(h.selector().props.onSelect(release),false);h.render();assert.equal(h.target().props.value,standard);
 }finally{globalThis.fetch=old;}
});

test('created releases load into labeled choices and selecting one does not send a write',async()=>{
 const calls=[];const old=globalThis.fetch;globalThis.fetch=async url=>{calls.push(String(url));return Response.json(String(url).includes('kind=standard')?standardPage():applicationPage());};
 try{const h=selectorHarness({target:release});await flush();h.render();
  assert.deepEqual(calls,[ '/api/release-target-options?kind=application&limit=100&offset=0','/api/release-target-options?kind=standard&limit=100&offset=0']);
  const select=h.nodes().find(item=>item.props&&item.props.name==='releaseTarget');assert.equal(select.props.value,release);
  const labels=optionText(select,item=>textOf(item)());
  assert.ok(labels.some(label=>label.includes('ASR-1')&&label.includes('APPLICATION')&&label.includes('North Customer / Platform')&&label.includes('DRAFT')&&label.includes(release.slice(0,8))));
  assert.ok(labels.some(label=>label.includes('SSR-9')&&label.includes('STANDARD')&&label.includes('Battery / BMS')&&label.includes('RELEASED')&&label.includes(standard.slice(0,8))));
  select.props.onChange({target:{value:standard}});h.render();assert.deepEqual(h.applied,[standard]);assert.equal(calls.length,2);
 }finally{globalThis.fetch=old;}
});

test('catalog failure keeps manual entry available and retry requests the catalogs again',async()=>{
 const old=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return new Response('nope',{status:503,headers:{'Content-Type':'text/plain'}});};
 try{const h=selectorHarness({target:release});await flush();h.render();assert.equal(h.nodes().find(item=>item.props&&item.props.name==='releaseTarget'),undefined);
  assert.ok(h.text().includes('Created releases are unavailable. Enter the release UUID manually.'));assert.equal(h.applied.length,0);
  const before=calls;h.button('Retry loading created releases').props.onClick();h.render();await flush();h.render();assert.ok(calls>before);assert.equal(h.applied.length,0);
 }finally{globalThis.fetch=old;}
});

test('the next page appends choices and a replaced context ignores the previous payload',async()=>{
 const old=globalThis.fetch;const calls=[];
 try{globalThis.fetch=async url=>{calls.push(String(url));const offset=Number(new URL(url,'https://app.test').searchParams.get('offset'));
   return Response.json(String(url).includes('kind=standard')?standardPage():applicationPage(offset,101));};
  const h=selectorHarness();await flush();h.render();
  const count=()=>optionText(h.nodes().find(item=>item.props&&item.props.name==='releaseTarget'),()=>'').length;
  assert.equal(count(),101);h.button('Load more created releases').props.onClick();await flush();h.render();
  assert.ok(calls.includes('/api/release-target-options?kind=application&limit=100&offset=100'));assert.equal(count(),102);
  const resolvers=[];globalThis.fetch=async()=>new Promise(resolve=>resolvers.push(resolve));
  const stale=selectorHarness();assert.equal(resolvers.length,2);stale.render({...stale.props(),contextKey:'next',target:manual});
  resolvers[0](Response.json(applicationPage()));resolvers[1](Response.json(standardPage()));await flush();stale.render();
  assert.equal(stale.nodes().find(item=>item.props&&item.props.name==='releaseTarget'),undefined);assert.equal(stale.applied.length,0);
 }finally{globalThis.fetch=old;}
});

test('release choice copy is bilingual and disabled selection performs no read',async()=>{
 for(const label of ['Created releases','Choose a created release','Loading created releases…','Load more created releases','Retry loading created releases','Created releases loaded','Created releases are unavailable. Enter the release UUID manually.','No created releases were returned. Enter the release UUID manually.','Release selection is unavailable in this session. Manual release UUID entry remains available.','Choosing a release fills its UUID only. It does not permit a snapshot, and manual UUID entry stays available.','Each choice lists the version, release type, software or product, status and a UUID summary.','Selected release UUID applied to preparation only. No request was sent.'])
  assert.match(dictionary[label],/[\u4e00-\u9fff]/,label);
 let calls=0;const old=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw new Error('unexpected');};
 try{const h=selectorHarness({enabled:false,target:release});await flush();h.render();assert.equal(calls,0);
  assert.ok(h.text().includes('Release selection is unavailable in this session. Manual release UUID entry remains available.'));
 }finally{globalThis.fetch=old;}
 const sentence='Release selection is unavailable in this session. Manual release UUID entry remains available.';
 const node=React.createElement(Selector,{contextKey:'key',enabled:false,target:release,onSelect:()=>false});
 for(const locale of ['zh','en']){const html=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLocale:locale},node));
  assert.ok(html.includes(locale==='zh'?dictionary[sentence]:sentence));
  assert.ok(html.includes(locale==='zh'?dictionary['Created releases']:'Created releases'));assert.ok(!html.includes(release));}
});
