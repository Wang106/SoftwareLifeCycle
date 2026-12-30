'use client';

import { useRef, useState } from 'react';
import { Localized } from './localized';
import { pageSize, type Candidate } from '../lib/project-hardware';

export default function HardwareRegistration({project, customer}: {project:string; customer:string}) {
  const busy = useRef(false);
  const [blocked,setBlocked] = useState(false);
  const [rows,setRows] = useState<Candidate[] | null>(null);
  const [offset,setOffset] = useState(0);
  const [more,setMore] = useState(false);
  const [choice,setChoice] = useState('');
  const [reason,setReason] = useState('');
  const [pending,setPending] = useState(false);
  const [retry,setRetry] = useState('');
  const [failed,setFailed] = useState(false);
  const [receipt,setReceipt] = useState('');
  const scope = {project_id:project, customer_id:customer};
  async function send(body:string, start?:number) {
    if (busy.current || blocked) return;
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch('/api/project-hardware', {method:'POST',body,
        headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error'});
      if (response.status >= 500) throw Error();
      if ([401,403,404,409].includes(response.status)) {
        setRows(null);
        setChoice('');
        setReason('');
        setRetry('');
        setBlocked(true);
        return;
      }
      if (!response.ok) {
        setFailed(true);
        return;
      }
      const data = await response.json();
      if (start !== undefined) {
        setRows(data.items);
        setMore(data.has_more);
        setChoice('');
        setOffset(start);
      } else {
        const expected = 'BMS-HW-'+JSON.parse(body).request_id.replaceAll('-','');
        if (data.audit_event_no !== expected) throw Error();
        setReceipt(data.audit_event_no);
        setRetry('');
      }
    } catch {
      if (start === undefined) setRetry(body);
      else setFailed(true);
    } finally { busy.current = false; setPending(false); }
  }
  const load = (start:number) => send(JSON.stringify({...scope,offset:start}),start);
  function submit() {
    if (retry) return send(retry);
    const row = rows?.[Number(choice)];
    if (!row || !choice || !reason.trim() || !globalThis.crypto?.randomUUID) {
      setFailed(true);
      return;
    }
    return send(JSON.stringify({...scope,request_id:crypto.randomUUID(),reason:reason.trim(),
      internal_project_id:row.internal_project_id,supplier_id:row.supplier_id,
      model_id:row.model_id,hardware_id:row.hardware_id}));
  }
  if (blocked) return <Localized><section className="panel" role="alert">
    <Localized>{'Access or hardware changed. Reopen the project and check the register before submitting again.'}</Localized>
  </section></Localized>;
  return <Localized><section className="panel" aria-busy={pending}>
    {receipt ? <div role="status">
      <Localized>{'Hardware registered. Audit reference'}</Localized> <code>{receipt}</code>
      <p><button onClick={()=>window.location.reload()}><Localized>{'Refresh hardware list'}</Localized></button></p>
    </div> : <>
      {failed && <p role="alert"><Localized>{'Request failed. Check access and project details.'}</Localized></p>}
      {!rows ? <button disabled={pending} onClick={()=>load(0)}><Localized>{'Register existing hardware'}</Localized></button> :
        <form onSubmit={e=>{e.preventDefault();if (!pending) void submit();}}>
          <fieldset disabled={pending || !!retry}>
            <legend><Localized>{'Register existing hardware'}</Localized></legend>
            {!rows.length ? <p><Localized>{'No available hardware on this page.'}</Localized></p> :
              <label><Localized>{'Internal project / supplier / BMS / hardware'}</Localized>
                <select required value={choice} onChange={e=>setChoice(e.target.value)}>
                  <option value=""><Localized>{'Choose a combination'}</Localized></option>
                  {rows.map((r,i)=><option key={r.internal_project_id+r.hardware_id} value={i}>
                    {[r.internal_project_code,r.supplier_name+' ('+r.supplier_code+')',r.model_code,r.hardware_code].join(' / ')}
                  </option>)}
                </select>
              </label>}
            <div className="top">
              {offset>0 && <button type="button" onClick={()=>load(offset-pageSize)}><Localized>{'← Previous page'}</Localized></button>}
              {more && offset<100000 && <button type="button" onClick={()=>load(offset+pageSize)}><Localized>{'Next page →'}</Localized></button>}
            </div>
            {!!rows.length && <label><Localized>{'Reason for registration'}</Localized>
              <input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/>
            </label>}
          </fieldset>
          {retry && <p role="alert"><Localized>{'Outcome unknown. Retry the same request or check the register.'}</Localized></p>}
          {!!rows.length && <button type="submit" disabled={pending || !choice || !reason.trim()}>
            <Localized>{retry ? 'Retry same request' : 'Confirm registration'}</Localized>
          </button>}
        </form>}
    </>}
  </section></Localized>;
}
