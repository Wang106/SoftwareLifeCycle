'use client';
import {useState} from 'react';
import Link from 'next/link';
import {Localized} from './localized';
import {chainAuditEventNo, chainDefinitions, parseChainCommand,
  type ChainCommand, type ChainOperation} from '../lib/request-chain-command';

type Fields = { actorName: string; reason: string; onBehalfOf: string; exceptionReason: string };

export type ChainResultState = Readonly<{
  phase: 'idle' | 'sending' | 'confirmed' | 'rejected' | 'unknown';
  error: string | null;
  command: ChainCommand | null;
  receipt: Readonly<{ status: string; applied: boolean }> | null;
}>;

export function RequestChainResult({state}: { state: ChainResultState }) {
  return <Localized><section className="panel" aria-live="polite">
    <h3><Localized>{'Request chain result'}</Localized></h3>
    <p><Localized>{'Operation phase'}</Localized>: <Localized>{state.phase}</Localized></p>
    {state.error && <p><Localized>{'Result code'}</Localized>: <code>{state.error}</code></p>}
    {state.phase === 'unknown' && <p className="notice">
      <Localized>{'The outcome is unknown. Keep the request ID and the audit event number.'}</Localized></p>}
    {state.receipt && state.command && <>
      <p><Localized>{'Recorded status'}</Localized>: <Localized>{state.receipt.status}</Localized></p>
      <p><Localized>{'Applied'}</Localized>: <Localized>{state.receipt.applied ? 'yes' : 'no'}</Localized></p>
      <p className="muted"><Localized>{'This receipt proves only that one transition was recorded.'}</Localized></p>
      <p><Localized>{'Request ID'}</Localized>: <code>{state.command.body.request_id}</code></p>
      <Link href={'/activity/' + encodeURIComponent(chainAuditEventNo(state.command))} prefetch={false}>
        <Localized>{'Open the recorded audit'}</Localized></Link>
    </>}
  </section></Localized>;
}

export default function RequestChainWorkbench({operation, target, submissionEnabled = false}: {
  operation: ChainOperation; target: string; submissionEnabled?: boolean;
}) {
  const definition = chainDefinitions[operation];
  const [fields, setFields] = useState<Fields>({actorName: '', reason: '', onBehalfOf: '', exceptionReason: ''});
  const [review, setReview] = useState<ChainCommand | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<ChainResultState>({phase: 'idle', error: null, command: null, receipt: null});
  const busy = state.phase === 'sending';

  function edit(name: keyof Fields, value: string) {
    if (busy) return;
    setFields(current => ({...current, [name]: value}));
    setReview(null); setConfirmed(false); setState({phase: 'idle', error: null, command: null, receipt: null});
  }

  function prepare() {
    if (busy) return;
    const command = parseChainCommand({
      operation, target,
      body: {
        request_id: crypto.randomUUID(), actor_name: fields.actorName, reason: fields.reason,
        ...(operation === 'authorization-receipt' ? {on_behalf_of: fields.onBehalfOf} : {}),
        ...(operation === 'release-effect' ? {exception_reason: fields.exceptionReason.trim() || null} : {}),
      },
    });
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
      const response = await fetch('/auth/request-chain', {
        method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify(review), credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      const value = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (response.status === 200 && value && typeof value.status === 'string' && typeof value.applied === 'boolean') {
        setState({phase: 'confirmed', error: null, command: review,
          receipt: {status: value.status, applied: value.applied}});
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
    <p className="muted"><Localized>{'This page prepares one transition of an application request chain.'}</Localized></p>
    <div className="kv">
      <span><Localized>{'Operation'}</Localized></span><b><Localized>{operation}</Localized></b>
      <span><Localized>{'Target'}</Localized></span><b>{target}</b>
      <span><Localized>{'Available to the role'}</Localized></span><b><Localized>{definition.role}</Localized></b>
    </div>
    {!submissionEnabled && <p className="notice">
      <Localized>{'The transition is not available in this environment.'}</Localized></p>}
    <fieldset disabled={busy}>
      <label><Localized>{'Declared operator'}</Localized>
        <input name="actor_name" value={fields.actorName} maxLength={120}
          onChange={event => edit('actorName', event.target.value)} /></label>
      <label><Localized>{'Reason'}</Localized>
        <textarea name="reason" value={fields.reason} maxLength={4000}
          onChange={event => edit('reason', event.target.value)} /></label>
      {operation === 'authorization-receipt' && <label><Localized>{'On behalf of'}</Localized>
        <input name="on_behalf_of" value={fields.onBehalfOf} maxLength={200}
          onChange={event => edit('onBehalfOf', event.target.value)} /></label>}
      {operation === 'release-effect' && <label><Localized>{'Exception reason'}</Localized>
        <input name="exception_reason" value={fields.exceptionReason} maxLength={4000}
          onChange={event => edit('exceptionReason', event.target.value)} /></label>}
    </fieldset>
    <p><button type="button" onClick={prepare} disabled={busy}>
      <Localized>{'Prepare exact request'}</Localized></button></p>
    {review && <div className="panel">
      <p className="muted"><Localized>{'Review the exact request before confirming.'}</Localized></p>
      <pre><code>{JSON.stringify(review, null, 2)}</code></pre>
      <label><input type="checkbox" checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} />
        <Localized>{'Confirm the exact request before sending.'}</Localized></label>
      <p><button type="button" onClick={send} disabled={!confirmed || !submissionEnabled || busy}>
        <Localized>{'Send confirmed request'}</Localized></button></p>
    </div>}
    {state.phase !== 'idle' && <RequestChainResult state={state} />}
  </section></Localized>;
}
