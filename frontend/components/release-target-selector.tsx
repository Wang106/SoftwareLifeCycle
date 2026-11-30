'use client';
import { useEffect, useRef, useState } from 'react';
import { Localized } from './localized';
import {
  compareReleaseChoices, parseReleaseCatalogPage, type ReleaseChoice, type ReleaseKind,
} from '../lib/release-target-selection';

type Offsets = Record<ReleaseKind, number | null>;
const initialOffsets: Offsets = { application: 0, standard: 0 };
const unavailable = 'Created releases are unavailable. Enter the release UUID manually.';
const empty = 'No created releases were returned. Enter the release UUID manually.';
const applied = 'Selected release UUID applied to preparation only. No request was sent.';

async function readPage(kind: ReleaseKind, offset: number, signal: AbortSignal) {
  const response = await fetch(`/api/release-target-options?kind=${kind}&limit=100&offset=${offset}`, {
    headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (!response.ok || (type !== 'application/json' && !type.endsWith('+json'))) throw new Error('unavailable');
  const page = parseReleaseCatalogPage(await response.json(), { kind, limit: 100, offset });
  if (!page) throw new Error('unavailable');
  return page;
}

export default function ReleaseTargetSelector({ contextKey, enabled = false, locked = false, target, onSelect }: {
  contextKey: string; enabled?: boolean; locked?: boolean; target: string;
  onSelect: (id: string) => boolean;
}) {
  const [items, setItems] = useState<readonly ReleaseChoice[]>([]);
  const [more, setMore] = useState<Offsets | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const current = useRef({ contextKey, enabled, locked, onSelect });
  current.current = { contextKey, enabled, locked, onSelect };
  const pending = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const generation = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const token = ++generation.current;
    const controller = new AbortController();
    setLoading(true); setMessage(''); setItems([]); setMore(null);
    void (async () => {
      try {
        const pages = await Promise.all((['application', 'standard'] as const).map(kind => readPage(kind, 0, controller.signal)));
        if (token !== generation.current || !current.current.enabled) return;
        const next = pages.flatMap(page => page.items).sort(compareReleaseChoices);
        const seen = new Set<string>();
        if (next.some(row => seen.has(row.id) || !seen.add(row.id))) throw new Error('duplicate');
        setItems(next);
        setMore({ application: pages[0].nextOffset, standard: pages[1].nextOffset });
        setMessage(next.length ? '' : empty);
      } catch {
        if (token !== generation.current || !current.current.enabled) return;
        setItems([]); setMore(null); setMessage(unavailable);
      } finally { if (token === generation.current) setLoading(false); }
    })();
    return () => { generation.current += 1; controller.abort(); };
  }, [enabled, contextKey, attempt]);

  async function loadMore() {
    const offsets = more;
    const token = generation.current;
    if (!current.current.enabled || current.current.locked || pending.current || loading || !offsets) return;
    const kinds = (['application', 'standard'] as const).filter(kind => offsets[kind] !== null);
    if (!kinds.length) return;
    pending.current = true; setLoading(true); setMessage('');
    try {
      const pages = await Promise.all(kinds.map(kind => readPage(kind, offsets[kind] as number, AbortSignal.timeout(15000))));
      if (token !== generation.current || !current.current.enabled || current.current.locked) return;
      const incoming = pages.flatMap(page => page.items);
      const seen = new Set(itemsRef.current.map(row => row.id));
      if (incoming.some(row => seen.has(row.id))) throw new Error('duplicate');
      const merged = [...itemsRef.current, ...incoming].sort(compareReleaseChoices);
      const next: Offsets = { ...offsets };
      kinds.forEach((kind, index) => { next[kind] = pages[index].nextOffset; });
      itemsRef.current = merged; setItems(merged); setMore(next);
    } catch {
      if (token === generation.current && current.current.enabled) setMessage(unavailable);
    } finally { pending.current = false; if (token === generation.current) setLoading(false); }
  }

  function choose(id: string) {
    if (!current.current.enabled || current.current.locked || pending.current || loading) return;
    const row = items.find(item => item.id === id);
    if (!row) return;
    if (current.current.onSelect(row.id)) setMessage(applied);
  }

  const selected = items.find(item => item.id === target.trim().toLowerCase())?.id ?? '';
  const hasMore = Boolean(more && (more.application !== null || more.standard !== null));
  return <Localized><section className="panel">
    <h3><Localized>{'Created releases'}</Localized></h3>
    <p><Localized>{'Each choice lists the version, release type, software or product, status and a UUID summary.'}</Localized></p>
    <p><Localized>{'Choosing a release fills its UUID only. It does not permit a snapshot, and manual UUID entry stays available.'}</Localized></p>
    {!enabled && <p><Localized>{'Release selection is unavailable in this session. Manual release UUID entry remains available.'}</Localized></p>}
    {loading && <p role="status"><Localized>{'Loading created releases…'}</Localized></p>}
    {items.length > 0 && <label><Localized>{'Choose a created release'}</Localized><select name="releaseTarget" value={selected} disabled={!enabled || locked || loading} onChange={event => { if (event.target.value) choose(event.target.value); }}>
      <option value=""><Localized>{'Choose a created release'}</Localized></option>
      {items.map(row => <option key={row.id} value={row.id}>{row.version}{' · '}<Localized>{row.releaseType}</Localized>{' · '}{row.product === 'Not recorded' ? <Localized>{'Not recorded'}</Localized> : row.product}{' · '}<Localized>{row.status}</Localized>{' · '}{row.id.slice(0, 8)}</option>)}
    </select></label>}
    {items.length > 0 && <p><Localized>{'Created releases loaded'}</Localized>: {items.length}</p>}
    {hasMore && <button type="button" disabled={!enabled || locked || loading} onClick={() => void loadMore()}><Localized>{'Load more created releases'}</Localized></button>}
    {!loading && message === unavailable && <button type="button" disabled={!enabled || locked} onClick={() => setAttempt(value => value + 1)}><Localized>{'Retry loading created releases'}</Localized></button>}
    {message && <p role="status"><Localized>{message}</Localized></p>}
  </section></Localized>;
}
