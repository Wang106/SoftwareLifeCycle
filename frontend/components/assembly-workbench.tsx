'use client';
import {useState} from 'react';
import Link from 'next/link';
import {Localized} from './localized';
import {assemblyDefinitions, parseAssemblyCommand, parseManifestItems, readAssemblyReceipt,
  type AssemblyCommand, type AssemblyOperation, type AssemblyReceipt} from '../lib/release-assembly-command';

type Values = Record<string, string>;

export type AssemblyResultState = Readonly<{
  phase: 'idle' | 'sending' | 'confirmed' | 'rejected' | 'unknown';
  error: string | null;
  command: AssemblyCommand | null;
  receipt: AssemblyReceipt | null;
}>;

const MANIFEST_EXAMPLE = `[
  {
    "component_code": "BMS-CTRL",
    "component_version": "1.4.0",
    "filename": "bms_ctrl_v1.4.0.hex",
    "artifact_type": "FIRMWARE",
    "storage_reference": "releases/bms_ctrl_v1.4.0.hex",
    "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "classification": "CONFIDENTIAL",
    "distribution_level": "INTERNAL_ONLY",
    "rules": []
  }
]`;

export function AssemblyResult({state}: { state: AssemblyResultState }) {
  return <Localized><section className="panel" aria-live="polite">
    <h3><Localized>{'Assembly result'}</Localized></h3>
    <p><Localized>{'Operation phase'}</Localized>: <Localized>{state.phase}</Localized></p>
    {state.error && <p><Localized>{'Result code'}</Localized>: <code>{state.error}</code></p>}
    {state.phase === 'unknown' && <p className="notice">
      <Localized>{'The outcome is unknown. Keep the request ID and the audit event number.'}</Localized></p>}
    {state.receipt && state.command && <>
      <p><Localized>{'Recorded reference'}</Localized>: <code>{state.receipt.reference}</code></p>
      <p><Localized>{'Recorded status'}</Localized>: <Localized>{state.receipt.status}</Localized></p>
      <p><Localized>{'Created now'}</Localized>: <Localized>{state.receipt.created ? 'yes' : 'no'}</Localized></p>
      {state.receipt.details.map(detail => <p key={detail.label}>
        <Localized>{detail.label}</Localized>: <code>{detail.value}</code></p>)}
      <p className="muted"><Localized>{'This receipt proves only that one row, one audit event and one snapshot were recorded.'}</Localized></p>
      <p><Localized>{'Request ID'}</Localized>: <code>{state.command.body.request_id}</code></p>
      <p><Link href={state.receipt.resource} prefetch={false}><Localized>{'Open the recorded record'}</Localized></Link></p>
      <p><Link href={'/activity/' + encodeURIComponent(state.receipt.audit_event_no)} prefetch={false}>
        <Localized>{'Open the recorded audit'}</Localized></Link></p>
    </>}
  </section></Localized>;
}

export default function AssemblyWorkbench({operation, target = '', submissionEnabled = false, initialValues}: {
  operation: AssemblyOperation; target?: string; submissionEnabled?: boolean;
  initialValues?: Readonly<Record<string, string>>;
}) {
  const definition = assemblyDefinitions[operation];
  const empty: Values = Object.fromEntries(definition.fields.map(field => [field.key, '']));
  const [values, setValues] = useState<Values>(() =>
    ({...empty, actorName: '', reason: '', manifest: '', ...initialValues}));
  const [review, setReview] = useState<AssemblyCommand | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<AssemblyResultState>({phase: 'idle', error: null, command: null, receipt: null});
  const busy = state.phase === 'sending';

  function edit(name: string, value: string) {
    if (busy) return;
    setValues(current => ({...current, [name]: value}));
    setReview(null); setConfirmed(false); setState({phase: 'idle', error: null, command: null, receipt: null});
  }

  function prepare() {
    if (busy) return;
    const body: Record<string, unknown> = {
      request_id: crypto.randomUUID(), actor_name: values.actorName, reason: values.reason,
    };
    for (const field of definition.fields) {
      const raw = (values[field.key] ?? '').trim();
      body[field.key] = !raw && field.optional ? null : raw;
    }
    if (definition.manifest !== 'none') {
      const raw = (values.manifest ?? '').trim();
      if (!raw) {
        body.items = null;
      } else {
        let declared: unknown;
        try { declared = JSON.parse(raw); } catch { declared = undefined; }
        const items = declared === undefined ? null : parseManifestItems(declared);
        if (!items) {
          setState({phase: 'rejected', error: 'invalid_manifest', command: null, receipt: null});
          setReview(null); return;
        }
        body.items = items;
      }
    }
    const command = parseAssemblyCommand({operation, target, body});
    if (!command) {
      setState({phase: 'rejected', error: 'invalid_request', command: null, receipt: null});
      setReview(null); return;
    }
    setReview(command); setConfirmed(false);
    setState({phase: 'idle', error: null, command: null, receipt: null});
  }

  async function send() {
    if (busy || !review || !confirmed || !submissionEnabled) return;
    setState({phase: 'sending', error: null, command: review, receipt: null});
    try {
      const response = await fetch('/auth/release-assembly', {
        method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify(review), credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      const value = await response.json().catch(() => null) as Record<string, unknown> | null;
      const receipt = response.status === 200 ? readAssemblyReceipt(value) : null;
      if (receipt && receipt.request_id === review.body.request_id) {
        setState({phase: 'confirmed', error: null, command: review, receipt});
      } else if (response.status === 502) {
        setState({phase: 'unknown', error: 'outcome_unknown', command: review, receipt: null});
      } else {
        setState({phase: 'rejected', command: review, receipt: null,
          error: typeof value?.error === 'string' ? value.error : 'invalid_request'});
      }
    } catch {
      setState({phase: 'unknown', error: 'outcome_unknown', command: review, receipt: null});
    }
  }

  return <Localized><section className="panel">
    <h2><Localized>{definition.label}</Localized></h2>
    <p className="muted"><Localized>{definition.description}</Localized></p>
    <div className="kv">
      <span><Localized>{'Operation'}</Localized></span><b><Localized>{operation}</Localized></b>
      <span><Localized>{'Available to the role'}</Localized></span><b><Localized>{definition.role}</Localized></b>
      {definition.target && <><span><Localized>{definition.targetLabel}</Localized></span><b><code>{target}</code></b></>}
    </div>
    {!submissionEnabled && <p className="notice">
      <Localized>{'Assembly and baseline writes are not available in this environment.'}</Localized></p>}
    <fieldset disabled={busy}>
      <label><Localized>{'Declared operator'}</Localized>
        <input name="actor_name" value={values.actorName} maxLength={120}
          onChange={event => edit('actorName', event.target.value)} /></label>
      <label><Localized>{'Reason'}</Localized>
        <textarea name="reason" value={values.reason} maxLength={4000}
          onChange={event => edit('reason', event.target.value)} /></label>
      {definition.fields.map(field => <label key={field.key}>
        <Localized>{field.label}</Localized>{field.optional &&
          <span className="muted"><Localized>{'optional'}</Localized></span>}
        {field.choices
          ? <select name={field.key} value={values[field.key] ?? ''}
              onChange={event => edit(field.key, event.target.value)}>
              <option value="">—</option>
              {field.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          : field.multiline
            ? <textarea name={field.key} value={values[field.key] ?? ''} maxLength={field.max}
                onChange={event => edit(field.key, event.target.value)} />
            : <input name={field.key} value={values[field.key] ?? ''} maxLength={field.max}
                onChange={event => edit(field.key, event.target.value)} />}
      </label>)}
      {definition.manifest !== 'none' && <>
        <label><Localized>{'Manifest items (JSON)'}</Localized>
          <textarea name="manifest" value={values.manifest ?? ''} rows={12} spellCheck={false}
            onChange={event => edit('manifest', event.target.value)} /></label>
        <p className="muted"><Localized>{
          definition.manifest === 'inline'
            ? 'Leave the manifest empty when a baseline package UUID is given; otherwise declare at least one item.'
            : 'Leave the manifest empty when a source standard release UUID is given; otherwise declare at least one item.'
        }</Localized></p>
        <details><summary><Localized>{'Manifest example'}</Localized></summary>
          <pre><code>{MANIFEST_EXAMPLE}</code></pre></details>
      </>}
    </fieldset>
    <p><button type="button" onClick={prepare} disabled={busy}>
      <Localized>{'Prepare exact request'}</Localized></button></p>
    {state.phase === 'rejected' && state.error === 'invalid_manifest' && <p className="notice">
      <Localized>{'The manifest is not a valid list of release items. Each item needs canonical text, a 64-character lowercase sha256 and the known classification, distribution and AI policy values.'}</Localized></p>}
    {review && <div className="panel">
      <p className="muted"><Localized>{'Review the exact request before confirming.'}</Localized></p>
      <pre><code>{JSON.stringify(review, null, 2)}</code></pre>
      <label><input type="checkbox" checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} />
        <Localized>{'Confirm the exact request before sending.'}</Localized></label>
      <p><button type="button" onClick={send} disabled={!confirmed || !submissionEnabled || busy}>
        <Localized>{'Send confirmed request'}</Localized></button></p>
    </div>}
    {state.phase !== 'idle' && !(state.phase === 'rejected' && state.error === 'invalid_manifest') &&
      <AssemblyResult state={state} />}
  </section></Localized>;
}