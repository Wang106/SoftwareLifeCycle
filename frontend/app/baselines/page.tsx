import Link from 'next/link';
import {apiGet} from '../../lib/api';
import {Localized} from '../../components/localized';

export const dynamic = 'force-dynamic';

type Row = Readonly<{
  baseline_id: string;
  baseline_no: string;
  name: string;
  software_id: string;
  status: string;
  content_hash: string | null;
  item_count: number;
  source_standard_release_id: string | null;
  created_at: string | null;
}>;

export default async function Page() {
  const data = await apiGet<{items: Row[]}>('/api/v1/baselines?limit=50');
  const rows = data && Array.isArray(data.items) ? data.items : null;
  return <Localized>
    <div className="top"><div>
      <div className="eyebrow"><Localized>{'BASELINES'}</Localized></div>
      <h1><Localized>{'Baseline packages'}</Localized></h1>
      <p className="muted"><Localized>{'A baseline is a reusable manifest template. Each release that copies it still freezes its own snapshot.'}</Localized></p>
    </div></div>
    <p>
      <Link href="/baselines/new" prefetch={false}><Localized>{'Draft a baseline package →'}</Localized></Link>{' '}
      <Link href="/release-assembly" prefetch={false}><Localized>{'Assemble a release →'}</Localized></Link>
    </p>
    {rows ? <section className="panel tablewrap">
      <table><thead><tr>
        <th><Localized>{'Baseline'}</Localized></th>
        <th><Localized>{'Name'}</Localized></th>
        <th><Localized>{'Status'}</Localized></th>
        <th><Localized>{'Items'}</Localized></th>
        <th><Localized>{'Content hash'}</Localized></th>
        <th><Localized>{'Created'}</Localized></th>
      </tr></thead><tbody>
        {rows.map(row => <tr key={row.baseline_no}>
          <td><Link href={`/baselines/${encodeURIComponent(row.baseline_no)}`} prefetch={false}><b>{row.baseline_no}</b></Link></td>
          <td><Localized>{row.name}</Localized></td>
          <td><Localized>{row.status}</Localized></td>
          <td>{row.item_count}</td>
          <td><code>{row.content_hash ? row.content_hash.slice(0, 12) + '…' : '—'}</code></td>
          <td><Localized>{row.created_at ? row.created_at.slice(0, 10) : '—'}</Localized></td>
        </tr>)}
      </tbody></table>
      {!rows.length && <p className="muted"><Localized>{'No baseline packages yet.'}</Localized></p>}
    </section> : <section className="panel">
      <h2><Localized>{'Baseline catalog unavailable'}</Localized></h2>
      <p className="muted"><Localized>{'The API is unavailable in this environment.'}</Localized></p>
    </section>}
  </Localized>;
}