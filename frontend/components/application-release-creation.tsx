'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {usePathname,useSearchParams} from 'next/navigation';
import {Localized} from './localized';
import {parseProjectCatalog,type ProjectChoice} from '../lib/application-release-form-options';
import {parseReleaseCatalogPage,type ReleaseChoice} from '../lib/release-target-selection';
import {CreationSubmission,parseTarget,parseContext,parseCommand,readCreationResponse,verifyContextDigest,exportCreationRecovery,importCreationRecovery,type Command,type CreationState} from '../lib/application-release-creation';
const catalogUnavailable='Project and standard release lists are unavailable. No selection remains valid.';
const catalogEmpty='No projects or standard releases were returned. No selection remains valid.';

async function readJson(url:string,signal:AbortSignal){
 const response=await fetch(url,{headers:{Accept:'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error',signal});
 const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()??'';
 if(!response.ok||(type!=='application/json'&&!type.endsWith('+json')))throw new Error('unavailable');
 return response.json() as Promise<unknown>;
}
async function readProjects(offset:number,signal:AbortSignal){
 const page=parseProjectCatalog(await readJson(`/api/application-release-form-options?kind=project&limit=100&offset=${offset}`,signal),{limit:100,offset});
 if(!page)throw new Error('unavailable');
 return page;
}
async function readStandards(offset:number,signal:AbortSignal){
 const page=parseReleaseCatalogPage(await readJson(`/api/release-target-options?kind=standard&limit=100&offset=${offset}`,signal),{kind:'standard',limit:100,offset});
 if(!page)throw new Error('unavailable');
 return page;
}

export default function ApplicationReleaseCreation({enabled=false}:{enabled?:boolean}){
 const pathname=usePathname(),query=useSearchParams();
 const [fields,setFields]=useState({project_id:'',standard_base_release_id:'',version:'',release_notes:'',reason:''});
 const [projects,setProjects]=useState<readonly ProjectChoice[]>([]);
 const [standards,setStandards]=useState<readonly ReleaseChoice[]>([]);
 const [projectNext,setProjectNext]=useState<number|null>(null);
 const [standardNext,setStandardNext]=useState<number|null>(null);
 const [catalogNote,setCatalogNote]=useState('');
 const [catalogAttempt,setCatalogAttempt]=useState(0);
 const [review,setReview]=useState<Command|null>(null),[confirmed,setConfirmed]=useState(false),[state,setState]=useState<CreationState|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[recovery,setRecovery]=useState('');
 const [,setGenerationRevision]=useState(0);
 const generation=useRef(0),active=useRef(false),submission=useRef<CreationSubmission|null>(null),heading=useRef<HTMLHeadingElement>(null);
 const preparedGeneration=useRef(-1),confirmation=useRef(false),recoveryRevision=useRef(0),catalogGeneration=useRef(0);
 const renderGeneration=generation.current,renderRecoveryRevision=recoveryRevision.current;
 const locked=!!submission.current;
 function invalidate(){generation.current++;confirmation.current=false;setGenerationRevision(generation.current);}
 useEffect(()=>{invalidate();if(!submission.current)setFields(current=>({...current,standard_base_release_id:''}));setReview(null);setConfirmed(false);heading.current?.focus();},[pathname,query]);
 useEffect(()=>{
  const token=++catalogGeneration.current;
  const signal=AbortSignal.timeout(15000);
  void (async()=>{
   try{
    const [projectPage,standardPage]=await Promise.all([readProjects(0,signal),readStandards(0,signal)]);
    if(token!==catalogGeneration.current)return;
    setProjects(projectPage.items);setStandards(standardPage.items);setProjectNext(projectPage.nextOffset);setStandardNext(standardPage.nextOffset);
    setCatalogNote(projectPage.items.length||standardPage.items.length?'':catalogEmpty);
   }catch{if(token===catalogGeneration.current){setProjects([]);setStandards([]);setProjectNext(null);setStandardNext(null);setCatalogNote(catalogUnavailable);}}
  })();
  return()=>{catalogGeneration.current+=1;};
 },[catalogAttempt]);
 useEffect(()=>{return()=>{generation.current++;};},[]);
 useEffect(()=>{const prevent=(event:BeforeUnloadEvent)=>{if(submission.current&&submission.current.state.phase!=='confirmed'){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',prevent);return()=>window.removeEventListener('beforeunload',prevent);},[]);
 function change(name:keyof typeof fields,value:string){if(submission.current||generation.current!==renderGeneration)return;invalidate();setFields({...fields,[name]:value});setReview(null);setConfirmed(false);setMessage('');}
 async function loadMore(kind:'project'|'standard'){
  const offset=kind==='project'?projectNext:standardNext;const token=catalogGeneration.current;
  if(offset===null||active.current||submission.current||generation.current!==renderGeneration)return;
  active.current=true;setBusy(true);
  try{
   const page=kind==='project'?await readProjects(offset,AbortSignal.timeout(15000)):await readStandards(offset,AbortSignal.timeout(15000));
   if(token!==catalogGeneration.current||submission.current)return;
   if(kind==='project'){
    const incoming=page.items as readonly ProjectChoice[];
    if(incoming.some(row=>projects.some(current=>current.id===row.id)))throw new Error('duplicate');
    setProjects([...projects,...incoming]);setProjectNext(page.nextOffset);
   }else{
    const incoming=page.items as readonly ReleaseChoice[];
    if(incoming.some(row=>standards.some(current=>current.id===row.id)))throw new Error('duplicate');
    setStandards([...standards,...incoming]);setStandardNext(page.nextOffset);
   }
  }catch{if(token===catalogGeneration.current)setCatalogNote(catalogUnavailable);}finally{active.current=false;setBusy(false);}
 }
 async function prepare(){if(active.current||submission.current||generation.current!==renderGeneration)return;confirmation.current=false;setReview(null);setConfirmed(false);const target=parseTarget({project_id:fields.project_id?fields.project_id.trim().toLowerCase():null,standard_base_release_id:fields.standard_base_release_id?fields.standard_base_release_id.trim().toLowerCase():null});
  if(!target||!fields.version.trim()||fields.version.trim().length>100||!fields.reason.trim()||fields.reason.trim().length>4000||fields.release_notes.length>4000){setMessage('Enter a version and a reason within the stated limits.');return;}
  if(!enabled){setMessage('Currently cannot save online. The public sample is read-only; real identity is not configured.');return;}
  const token=++generation.current;active.current=true;setBusy(true);
  try{const response=await fetch('/auth/application-release-context',{method:'POST',body:JSON.stringify(target),headers:{'Content-Type':'application/json',Accept:'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});const value=await readCreationResponse(response);if(token!==generation.current)return;const context=response.status===200?parseContext(value,target):null;if(!context||!await verifyContextDigest(context))throw Error('context');if(token!==generation.current)return;
   const command=parseCommand({context,body:{...target,request_id:crypto.randomUUID(),version:fields.version.trim(),release_notes:fields.release_notes===''?null:fields.release_notes,reason:fields.reason.trim(),expected_context_digest:context.context_digest}});if(!command)throw Error('input');preparedGeneration.current=token;setReview(command);setMessage('Review the project, derived customer and software, and standard release. Unbound associations stay empty.');
  }catch{if(token===generation.current)setMessage('Context unavailable or changed. Check identity, permissions and exact records.');}finally{active.current=false;setBusy(false);}
 }
 async function send(recover=false){if(active.current||!enabled)return;let controller=submission.current;if(!controller){if(!review||!confirmed||!confirmation.current||generation.current!==renderGeneration||preparedGeneration.current!==generation.current||recover)return;controller=new CreationSubmission(review,true);submission.current=controller;}active.current=true;setBusy(true);const pending=recover?controller.recover(enabled):controller.send(enabled);setState(controller.state);try{setState(await pending);}finally{active.current=false;setBusy(false);}}
 return <section><h1 tabIndex={-1} ref={heading}><Localized>{'Create application release draft'}</Localized></h1>
 <p><Localized>{'Project and standard release are optional. Choose No selection when this draft should not bind that record.'}</Localized></p>
 <p><Localized>{'Draft association does not establish approval or delivery permission, including when the SSR record says RELEASED.'}</Localized></p>
 <p><Localized>{'Create an empty DRAFT only. No snapshot, approval, files, components or upload.'}</Localized></p>
 <Localized>{!enabled&&<p role="status"><Localized>{'Currently cannot save online. The public sample is read-only; real identity is not configured.'}</Localized></p>}</Localized>
 <form onSubmit={event=>{event.preventDefault();void prepare();}}>
 <fieldset disabled={locked}><legend><Localized>{'Exact creation inputs'}</Localized></legend>
 <p><label htmlFor="asr-project_id"><Localized>{'Project'}</Localized></label><br/>
 <select id="asr-project_id" value={fields.project_id} onChange={event=>change('project_id',event.target.value)}>
  <option value=""><Localized>{'No selection'}</Localized></option>
  <Localized>{fields.project_id&&!projects.some(row=>row.id===fields.project_id)&&<option value={fields.project_id}>{fields.project_id}</option>}</Localized>
  <Localized>{projects.map(row=><option key={row.id} value={row.id}>{row.name}{' · '}{row.code}{' · '}{row.id.slice(0,8)}</option>)}</Localized>
 </select></p>
 <p><label htmlFor="asr-standard_base_release_id"><Localized>{'Standard release'}</Localized></label><br/>
 <select id="asr-standard_base_release_id" value={fields.standard_base_release_id} onChange={event=>change('standard_base_release_id',event.target.value)}>
  <option value=""><Localized>{'No selection'}</Localized></option>
  <Localized>{fields.standard_base_release_id&&!standards.some(row=>row.id===fields.standard_base_release_id)&&<option value={fields.standard_base_release_id}>{fields.standard_base_release_id}</option>}</Localized>
  <Localized>{standards.map(row=><option key={row.id} value={row.id}>{row.version}{' · '}{row.product==='Not recorded'?<Localized>{'Not recorded'}</Localized>:row.product}{' · '}<Localized>{row.status}</Localized>{' · '}{row.id.slice(0,8)}</option>)}</Localized>
 </select></p>
 <p><Localized>{'Each choice shows the record name and a short identifier. No selection is valid.'}</Localized></p>
 <Localized>{projectNext!==null&&<button type="button" disabled={busy||locked} onClick={()=>void loadMore('project')}><Localized>{'Load more projects'}</Localized></button>}</Localized>
 <Localized>{standardNext!==null&&<button type="button" disabled={busy||locked} onClick={()=>void loadMore('standard')}><Localized>{'Load more standard releases'}</Localized></button>}</Localized>
 <Localized>{catalogNote===catalogUnavailable&&<button type="button" disabled={busy||locked} onClick={()=>setCatalogAttempt(value=>value+1)}><Localized>{'Retry loading projects and standard releases'}</Localized></button>}</Localized>
 <Localized>{([['version','Version (maximum 100 characters)',100],['release_notes','Release notes (optional, maximum 4000 characters)',4000],['reason','Reason (maximum 4000 characters)',4000]] as const).map(([name,label,max])=><p key={name}><label htmlFor={'asr-'+name}><Localized>{label}</Localized></label><br/>{name==='reason'||name==='release_notes'?<textarea id={'asr-'+name} value={fields[name]} maxLength={max} required={name==='reason'} onChange={event=>change(name,event.target.value)}/>:<input id={'asr-'+name} value={fields[name]} maxLength={max} required onChange={event=>change(name,event.target.value)}/>}</p>)}</Localized>
 <button type="submit" disabled={busy}><Localized>{'Prepare immutable preview'}</Localized></button></fieldset></form>
 <Localized>{catalogNote&&<p role="status">{catalogNote}</p>}</Localized>
 <p role="status" aria-live="polite"><Localized>{message}</Localized></p>
 <Localized>{review&&<section aria-label="Creation review"><h2><Localized>{'Immutable creation preview'}</Localized></h2><dl>{Object.entries(review.context.context).map(([key,value])=><div key={key}><dt><Localized>{key}</Localized></dt><dd>{value??<Localized>{'No selection'}</Localized>}</dd></div>)}</dl>
 {review.context.context.standard_base_status&&<p><Localized>{'SSR record status'}</Localized>: <strong>{review.context.context.standard_base_status}</strong></p>}
 {review.context.context.standard_base_status&&review.context.context.standard_base_status!=='RELEASED'&&<p role="alert"><Localized>{'Warning: this SSR record is not marked RELEASED. A draft association is still allowed.'}</Localized></p>}
 {!review.context.context.project_id&&<p><Localized>{'No project is bound.'}</Localized></p>}
 {!review.context.context.standard_base_release_id&&<p><Localized>{'No standard release is bound.'}</Localized></p>}
 <p><Localized>{'Version'}</Localized>: {review.body.version}</p><p><Localized>{'Release notes'}</Localized>: {review.body.release_notes??'—'}</p><p><Localized>{'Reason'}</Localized>: {review.body.reason}</p><p><Localized>{'Request UUID'}</Localized>: {review.body.request_id}</p>
 <label><input type="checkbox" checked={confirmed} disabled={locked} onChange={event=>{if(submission.current||generation.current!==renderGeneration)return;confirmation.current=event.target.checked;setConfirmed(event.target.checked);}}/><Localized>{'I confirm this exact empty DRAFT request, including unbound project or standard release associations.'}</Localized></label>
 <p><button type="button" disabled={!enabled||!confirmed||busy||locked} onClick={()=>void send()}><Localized>{'Submit empty DRAFT'}</Localized></button> <button type="button" disabled={busy||locked} onClick={()=>{if(submission.current||generation.current!==renderGeneration)return;invalidate();setReview(null);setConfirmed(false);}}><Localized>{'Cancel preview'}</Localized></button></p></section>}</Localized>
 <Localized>{locked&&<p><label htmlFor="asr-recovery-export"><Localized>{'Save this private recovery text before leaving. It contains the original request, not credentials; keep it private.'}</Localized></label><textarea id="asr-recovery-export" readOnly value={exportCreationRecovery(submission.current!.command,window.location.origin)}/></p>}</Localized>
 <Localized>{!locked&&<section><h2><Localized>{'Recover an earlier request'}</Localized></h2><p><Localized>{'Pasting recovery text only restores the original request locally. Checking its audit receipt never resubmits it.'}</Localized></p><textarea aria-label="Original recovery request" maxLength={32768} value={recovery} onChange={event=>{if(active.current||submission.current)return;recoveryRevision.current++;setRecovery(event.target.value);}}/><button type="button" disabled={busy} onClick={()=>{if(active.current||submission.current||generation.current!==renderGeneration||recoveryRevision.current!==renderRecoveryRevision)return;invalidate();setReview(null);setConfirmed(false);try{const c=importCreationRecovery(recovery,window.location.origin);if(!c)throw Error();submission.current=new CreationSubmission(c,true,true);setReview(c);setConfirmed(false);setState({phase:'unknown',receipt:null});setRecovery('');}catch{setMessage('Invalid recovery request. No network request was sent.');}}}><Localized>{'Restore for receipt lookup only'}</Localized></button></section>}</Localized>
 <Localized>{state&&<div role="status" aria-live="polite"><Localized>{state.phase==='confirmed'?'Original audit receipt verified. Empty DRAFT created.':state.phase==='rejected'?'Request rejected. Review the reported reason; the original request will not be automatically retried.':state.phase==='unknown'?'Outcome unknown. Do not submit again. Keep this page open and check the original audit receipt.':state.phase==='sending'?'Submitting the exact request.':'Checking the original receipt.'}</Localized>
 {state.error&&<p><Localized>{state.error}</Localized></p>}
 {['unknown','rejected'].includes(state.phase)&&<button type="button" disabled={busy||!enabled} onClick={()=>void send(true)}><Localized>{'Check original audit receipt'}</Localized></button>}
 {state.receipt&&<p><Link prefetch={false} href={'/releases/application/'+state.receipt.release_id}><Localized>{'Open newly created application release'}</Localized></Link> · {state.receipt.release_id} · {state.receipt.audit_event_no}</p>}</div>}</Localized>
 </section>;
}
