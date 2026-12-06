'use client';
import {useState} from 'react';
import Link from 'next/link';
import {Localized} from './localized';
import {intakeAuditEventNo, intakeDefinitions, parseIntakeCommand,
  type IntakeCommand, type IntakeOperation} from '../lib/intake-command';

type Values = Record<string, string>;

export type IntakeResultState = Readonly<{
  phase: 'idle' | 'sending' | 'confirmed' | 'rejected' | 'unknown';
  error: string | null;
  command: IntakeCommand | null;
  receipt: Readonly<{reference: string; status: string; created: boolean}> | null;
}>;

export function IntakeResult({state}: { state: IntakeResultState }) {
  return <Localized><section className="panel" aria-live="polite">
    <h3><Localized>{'Creation result'}</Localized></h3>
    <p><Localized>{'Operation phase'}</Localized>: <Localized>{state.phase}</Localized></p>
    {state.error && <p><Localized>{'Result code'}</Localized>: <code>{state.error}</code></p>}
    {state.phase === 'unknown' && <p className="notice">
      <Localized>{'The outcome is unknown. Keep the request ID and the audit event number.'}</Localized></p>}
    {state.receipt && state.command && <>
      <p><Localized>{intakeDefinitions[state.command.operation].echoLabel}</Localized>: <code>{state.receipt.reference}</code></p>
      <p><Localized>{'Recorded status'}</Localized>: <Localized>{state.receipt.status}</Localized></p>
      <p><Localized>{'Created now'}</Localized>: <Localized>{state.receipt.created ? 'yes' : 'no'}</Localized></p>
      <p className="muted"><Localized>{'This receipt proves only that one row and one audit event were recorded.'}</Localized></p>
      <p><Localized>{'Request ID'}</Localized>: <code>{state.command.body.request_id}</code></p>
      <Link href={'/activity/' + encodeURIComponent(intakeAuditEventNo(state.command))} prefetch={false}>
        <Localized>{'Open the recorded audit'}</Localized></Link>
    </>}
  </section></Localized>;
}

export default function IntakeWorkbench({operation, submissionEnabled = false}: {
  operation: IntakeOperation; submissionEnabled?: boolean;
}) {
  const definition = intakeDefinitions[operation];
  const empty: Values = Object.fromEntries(definition.fields.map(field => [field.key, '']));
  const [values, setValues] = useState<Values>({...empty, actorName: '', reason: ''});
  const [review, setReview] = useState<IntakeCommand | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<IntakeResultState>({phase: 'idle', error: null, command: null, receipt: null});
  const busy = state.phase === 'sending';

  function edit(name: string, value: string) {
    if (busy) return;
    setValues(current => ({...current, [name]: value}));
    setReview(null); setConfirmed(false); setState({phase: 'idle', error: null, command: null, receipt: null});
  }

  function prepare() {
    if (busy) return;
    const body: Record<string, string | null> = {
      request_id: crypto.randomUUID(), actor_name: values.actorName, reason: values.reason,
    };
    for (const field of definition.fields) {
      const raw = (values[field.key] ?? '').trim();
      body[field.key] = !raw && field.optional ? null : raw;
    }
    const command = parseIntakeCommand({operation, body});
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
      const response = await fetch('/auth/intake', {
        method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify(review), credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      const value = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (response.status === 200 && value && typeof value.reference === 'string' &&
          typeof value.status === 'string' && typeof value.created === 'boolean') {
        setState({phase: 'confirmed', error: null, command: review,
          receipt: {reference: value.reference, status: value.status, created: value.created}});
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
    </div>
    {!submissionEnabled && <p className="notice">
      <Localized>{'Creation is not available in this environment.'}</Localized></p>}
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
              <option value="">{field.optional ? '—' : ''}</option>
              {field.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          : field.multiline
            ? <textarea name={field.key} value={values[field.key] ?? ''} maxLength={field.max}
                onChange={event => edit(field.key, event.target.value)} />
            : <input name={field.key} value={values[field.key] ?? ''} maxLength={field.max}
                onChange={event => edit(field.key, event.target.value)} />}
      </label>)}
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
    {state.phase !== 'idle' && <IntakeResult state={state} />}
  </section></Localized>;
}
