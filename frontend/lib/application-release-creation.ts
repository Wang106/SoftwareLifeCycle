import { validUuid } from './command-draft';
import { record, exactFields } from './first-command-transport';
export type Target=Readonly<{project_id:string|null;standard_base_release_id:string|null}>;
export type Context=Readonly<{project_id:string|null;project_code:string|null;project_name:string|null;customer_id:string|null;customer_code:string|null;customer_name:string|null;software_id:string|null;software_code:string|null;software_name:string|null;standard_base_release_id:string|null;standard_base_version:string|null;standard_base_status:string|null}>;
export type ContextEnvelope=Readonly<{version:1;context:Context;context_digest:string}>;
export type Body=Readonly<Target & {request_id:string;version:string;release_notes:string|null;reason:string;expected_context_digest:string}>;
export type Command=Readonly<{context:ContextEnvelope;body:Body}>;
export type Receipt=Readonly<Body & {release_id:string;release_type:'APPLICATION';applied_status:'DRAFT';customer_id:string|null;software_id:string|null;standard_base_version:string|null;standard_base_status:string|null;audit_event_no:string;actor_principal_id:string;created_at:string}>;
const optionalId=(v:unknown):string|null|undefined=>v===null?null:id(v)?v:undefined;
const id=(v:unknown):v is string=>typeof v==='string'&&validUuid(v)&&v===v.toLowerCase();
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&!/[\p{Cs}\p{Cc}]/u.test(v.replace(/[\n\t]/g,''));
const canonical=(v:unknown,max:number):v is string=>text(v,max)&&!!v.trim()&&v.trim()===v;
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const targetKeys=['project_id','standard_base_release_id'];
const contextKeys=[...targetKeys,'project_code','project_name','customer_id','customer_code','customer_name','software_id','software_code','software_name','standard_base_version','standard_base_status'];
const bodyKeys=[...targetKeys,'request_id','version','release_notes','reason','expected_context_digest'];
export function parseTarget(value:unknown):Target|null{
 const d=record(value);if(!d||!exactFields(d,targetKeys))return null;
 const project_id=optionalId(d.project_id),standard_base_release_id=optionalId(d.standard_base_release_id);
 return project_id===undefined||standard_base_release_id===undefined?null:Object.freeze({project_id,standard_base_release_id});
}
export function parseContext(value:unknown,target:Target):ContextEnvelope|null{
 const e=record(value),c=record(e?.context),expected=parseTarget(target);
 if(!expected||!e||!exactFields(e,['version','context','context_digest'])||e.version!==1||!digest(e.context_digest)||!c||!exactFields(c,contextKeys))return null;
 const parsed=parseTarget({project_id:c.project_id,standard_base_release_id:c.standard_base_release_id});
 const customer=optionalId(c.customer_id),software=optionalId(c.software_id);
 if(!parsed||parsed.project_id!==expected.project_id||parsed.standard_base_release_id!==expected.standard_base_release_id||customer===undefined||software===undefined)return null;
 const projectBound=parsed.project_id!==null,standardBound=parsed.standard_base_release_id!==null;
 if(projectBound===(customer===null)||standardBound===(software===null))return null;
 const textOk=(key:string,bound:boolean)=>bound?canonical(c[key],1000):c[key]===null;
 if(!['project_code','project_name','customer_code','customer_name'].every(key=>textOk(key,projectBound)))return null;
 if(!['software_code','software_name','standard_base_version'].every(key=>textOk(key,standardBound)))return null;
 if(standardBound?!canonical(c.standard_base_status,30)||c.standard_base_status==='REVOKED':c.standard_base_status!==null)return null;
 return Object.freeze({version:1,context:Object.freeze({...c}) as Context,context_digest:e.context_digest});
}
export function parseCommand(value:unknown):Command|null{
 const d=record(value),b=record(d?.body);if(!d||!exactFields(d,['context','body'])||!b||!exactFields(b,bodyKeys))return null;
 const target=parseTarget({project_id:b.project_id,standard_base_release_id:b.standard_base_release_id});if(!target)return null;const context=parseContext(d.context,target);
 if(!context||!id(b.request_id)||(!canonical(b.version,100)||/[\p{Cs}\p{Cc}]/u.test(b.version))||!canonical(b.reason,4000)||(b.release_notes!==null&&!text(b.release_notes,4000))||b.expected_context_digest!==context.context_digest)return null;
 const result=Object.freeze({context,body:Object.freeze({...b}) as Body});return new TextEncoder().encode(JSON.stringify(result)).length<=32768?result:null;
}
export function parseReceipt(value:unknown,command:Command,actor?:string):Receipt|null{
 const d=record(value),c=parseCommand(command);if(!d||!c||!exactFields(d,[...bodyKeys,'release_id','release_type','applied_status','customer_id','software_id','standard_base_version','standard_base_status','audit_event_no','actor_principal_id','created_at']))return null;
 if(!bodyKeys.every(k=>d[k]===c.body[k as keyof Body])||(!id(d.release_id)||d.release_id!==c.body.request_id)||!id(d.actor_principal_id)||(actor!==undefined&&d.actor_principal_id!==actor)||d.release_type!=='APPLICATION'||d.applied_status!=='DRAFT'||!['customer_id','software_id','standard_base_version','standard_base_status'].every(k=>d[k]===c.context.context[k as keyof Context])||d.audit_event_no!=='EVT-ASR-'+c.body.request_id.replaceAll('-','')||typeof d.created_at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(d.created_at)||!Number.isFinite(Date.parse(d.created_at)))return null;
 return Object.freeze({...d}) as Receipt;
}
/** Bounded streamed JSON; reject malformed UTF-8 and non-JSON responses. */
export async function readCreationResponse(response:Response):Promise<unknown>{
 if(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||Number(response.headers.get('content-length')||0)>32768){await response.body?.cancel();throw Error('invalid_response');}
 const reader=response.body?.getReader();if(!reader)throw Error('invalid_response');let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>32768){await reader.cancel();throw Error('invalid_response');}chunks.push(part.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export type CreationState=Readonly<{phase:'idle'|'sending'|'checking'|'unknown'|'rejected'|'confirmed';receipt:Receipt|null;error?:string}>;
/** Original immutable request, one POST attempt only. Recovery is read-only original-audit lookup. */
export class CreationSubmission{
 readonly command:Command;private attempted=false;private current:CreationState=Object.freeze({phase:'idle',receipt:null});
 constructor(command:unknown,confirmed:boolean,recoveryOnly=false){const c=parseCommand(command);if(!c||confirmed!==true)throw Error('invalid_review');this.command=c;this.attempted=recoveryOnly;if(recoveryOnly)this.current=Object.freeze({phase:'unknown',receipt:null});}
 get state(){return this.current;}
 send(enabled:boolean,fetcher:typeof fetch=fetch){return this.run(false,enabled,fetcher);}
 recover(enabled:boolean,fetcher:typeof fetch=fetch){return this.run(true,enabled,fetcher);}
 private async run(recover:boolean,enabled:boolean,fetcher:typeof fetch):Promise<CreationState>{
  if(recover)this.attempted=true;
  if(['sending','checking','confirmed'].includes(this.current.phase)||(!recover&&this.attempted))return this.current;
  if(!enabled)return this.current=Object.freeze({phase:this.attempted?'unknown':'rejected',receipt:null});
  if(!recover)this.attempted=true;this.current=Object.freeze({phase:recover?'checking':'sending',receipt:null});
  try{const response=await fetcher('/auth/application-release-'+(recover?'receipt':'create'),{method:'POST',body:JSON.stringify(this.command),headers:{'Content-Type':'application/json',Accept:'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});const value=await readCreationResponse(response);const receipt=[200,201].includes(response.status)?parseReceipt(value,this.command):null;if(receipt)return this.current=Object.freeze({phase:'confirmed',receipt});const error=record(value)?.error;const known:Record<number,string[]>={400:['invalid_request'],401:['session_required'],403:['submission_forbidden','cross_origin_request','read_only_mode'],404:['target_not_found'],409:['context_conflict','request_conflict','version_conflict'],413:['request_too_large'],415:['json_required'],422:['invalid_request'],503:['application_release_creation_disabled']};if(typeof error==='string'&&known[response.status]?.includes(error))return this.current=Object.freeze({phase:recover?'unknown':'rejected',receipt:null,error});}catch{/* A lost reply never establishes failure. */}
  return this.current=Object.freeze({phase:'unknown',receipt:null});
 }
}

/** Digest consistency is not authentication; the fixed authenticated API remains authoritative. */
export async function verifyContextDigest(envelope:ContextEnvelope):Promise<boolean>{
 const context=Object.fromEntries(Object.entries(envelope.context).sort(([a],[b])=>a<b?-1:a>b?1:0));
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({context,version:1})));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')===envelope.context_digest;
}
export function exportCreationRecovery(command:Command,origin:string):string{
 return JSON.stringify({version:1,app_origin:origin,command});
}
export function importCreationRecovery(raw:string,origin:string):Command|null{
 if(new TextEncoder().encode(raw).length>32768)return null;
 try{const value=record(JSON.parse(raw));if(!value||!exactFields(value,['version','app_origin','command'])||value.version!==1||value.app_origin!==origin)return null;return parseCommand(value.command);}catch{return null;}
}

export type OptionsQuery=Readonly<{project_id:string;limit:number;after:string|null}>;
export type StandardOption=Readonly<{standard_base_release_id:string;software_id:string;software_code:string;software_name:string;standard_base_version:string;standard_base_status:string}>;
export type OptionsPage=Readonly<{version:1;project_id:string;items:readonly StandardOption[];next_after:string|null}>;
export function parseOptionsQuery(value:unknown):OptionsQuery|null{
 const q=record(value);return q&&exactFields(q,['project_id','limit','after'])&&id(q.project_id)&&typeof q.limit==='number'&&Number.isInteger(q.limit)&&q.limit>=1&&q.limit<=50&&(q.after===null||id(q.after))?Object.freeze({project_id:q.project_id,limit:q.limit,after:q.after}):null;
}
export function parseOptionsPage(value:unknown,input:OptionsQuery):OptionsPage|null{
 const q=parseOptionsQuery(input),p=record(value);
 if(!q||!p||!exactFields(p,['version','project_id','items','next_after'])||p.version!==1||p.project_id!==q.project_id||!Array.isArray(p.items)||p.items.length>q.limit)return null;
 let previous=q.after;const items:StandardOption[]=[];
 for(const value of p.items){const r=record(value);if(!r||!exactFields(r,['standard_base_release_id','software_id','software_code','software_name','standard_base_version','standard_base_status'])||!id(r.standard_base_release_id)||!id(r.software_id)||(previous!==null&&r.standard_base_release_id<=previous)||!['software_code','software_name','standard_base_version','standard_base_status'].every(k=>canonical(r[k],1000))||r.standard_base_status==='REVOKED')return null;previous=r.standard_base_release_id;items.push(Object.freeze({...r}) as StandardOption);}
 if(p.next_after!==null&&(items.length!==q.limit||p.next_after!==previous||!id(p.next_after)))return null;
 return Object.freeze({version:1,project_id:q.project_id,items:Object.freeze(items),next_after:p.next_after as string|null});
}
