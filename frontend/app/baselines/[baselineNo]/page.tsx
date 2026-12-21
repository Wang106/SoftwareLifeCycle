import Link from 'next/link';
import {cookies} from 'next/headers';
import {apiGet} from '../../../lib/api';
import {authConfig, assemblySubmissionConfigured} from '../../../lib/browser-auth';
import {resolveSession, SESSION_COOKIE} from '../../../lib/browser-session';
import AssemblyWorkbench from '../../../components/assembly-workbench';
import {Localized} from '../../../components/localized';

export const dynamic = 'force-dynamic';

type Item = Readonly<{
  component_code: string;
  component_version: string | null;
  filename: string;
  artifact_type: string;
  sha256: string | null;
  classification: string;
  distribution_level: string;
  ai_access_policy: string;
}>;

type Detail = Readonly<{
  baseline_id: string;
  baseline_no: string;
  name: string;
  software_id: string;
  software_code: string | null;
  status: string;
  content_hash: string | null;
  item_count: number;
  source_standard_release_id: string | null;
  created_at: string | null;
  items: Item[];
}>;

export default async function Page({params}: {params: Promise<{baselineNo: string}>}) {
  const {baselineNo} = await params;
  const detail = await apiGet<Detail>('/api/v1/baselines/' + encodeURIComponent(baselineNo));
  let config = null;
  try { config = await authConfig(process.env); } catch { /* Do not expose configuration failures. */ }
  const configured = assemblySubmissionConfigured(process.env, config);
  const values = configured ? (await cookies()).getAll(SESSION_COOKIE) : [];
  const identity = configured && config && values.length === 1
    ? await resolveSession(config.session, values[0].value) : null;
  const enabled = configured && identity?.principal.principal_type === 'USER' && identity.read_only_mode === false;
  if (!detail || typeof detail.baseline_no !== 'string') {
    return <Localized>
      <div className="top"><div><div className="eyebrow"><Localized>{'BASELINES'}</Localized></div>
        <h1><Localized>{'Baseline package'}</Localized></h1></div></div>
      <section className="panel"><h2><Localized>{'Baseline unavailable'}</Localized></h2>
        <p className="muted"><Localized>{'The API is unavailable or this baseline does not exist.'}</Localized></p>
        <p><Link href="/baselines" prefetch={false}><Localized>{'All baseline packages'}</Localized></Link></p></section>
    </Localized>;
  }
  const items = Array.isArray(detail.items) ? detail.items : [];
  return <Localized>
    <div className="top"><div>
      <div className="eyebrow"><Localized>{'BASELINES'}</Localized></div>
      <h1><code>{detail.baseline_no}</code> <Localized>{detail.name}</Localized></h1>
    </div></div>
    <section className="panel">
      <div className="kv">
        <span><Localized>{'Status'}</Localized></span><b><Localized>{detail.status}</Localized></b>
        <span><Localized>{'Baseline ID'}</Localized></span><b><code>{detail.baseline_id}</code></b>
        <span><Localized>{'Software'}</Localized></span><b><Localized>{detail.software_code ?? '—'}</Localized> <code>{detail.software_id}</code></b>
        <span><Localized>{'Items'}</Localized></span><b>{detail.item_count}</b>
        <span><Localized>{'Content hash'}</Localized></span><b><code>{detail.content_hash ?? '—'}</code></b>
        <span><Localized>{'Source standard release'}</Localized></span><b><code>{detail.source_standard_release_id ?? '—'}</code></b>
        <span><Localized>{'Created'}</Localized></span><b><Localized>{detail.created_at ? detail.created_at.slice(0, 10) : '—'}</Localized></b>
      </div>
      <p className="muted"><Localized>{'A baseline is a template, not a snapshot: freezing it fixes this digest, and every release that copies it still freezes its own snapshot.'}</Localized></p>
      <p><Link href="/baselines" prefetch={false}><Localized>{'All baseline packages'}</Localized></Link></p>
    </section>
    <section className="panel tablewrap">
      <h2><Localized>{'Manifest items'}</Localized></h2>
      {items.length ? <table><thead><tr>
        <th><Localized>{'Component'}</Localized></th><th><Localized>{'Version'}</Localized></th>
        <th><Localized>{'File'}</Localized></th><th><Localized>{'Artifact type'}</Localized></th>
        <th><Localized>{'SHA-256'}</Localized></th><th><Localized>{'Classification'}</Localized></th>
        <th><Localized>{'Distribution'}</Localized></th><th><Localized>{'AI access'}</Localized></th>
      </tr></thead><tbody>
        {items.map((item, index) => <tr key={item.component_code + '\u0000' + (item.component_version ?? '') + '\u0000' + item.filename + '\u0000' + index}>
          <td><code>{item.component_code}</code></td>
          <td><Localized>{item.component_version ?? '—'}</Localized></td>
          <td><code>{item.filename}</code></td>
          <td><Localized>{item.artifact_type}</Localized></td>
          <td><code>{item.sha256 ? item.sha256.slice(0, 12) + '…' : '—'}</code></td>
          <td><Localized>{item.classification}</Localized></td>
          <td><Localized>{item.distribution_level}</Localized></td>
          <td><Localized>{item.ai_access_policy}</Localized></td>
        </tr>)}
      </tbody></table> : <p className="muted"><Localized>{'This baseline has no manifest items.'}</Localized></p>}
    </section>
    {detail.status === 'DRAFT' && <AssemblyWorkbench operation="baseline-freeze" target={baselineNo} submissionEnabled={enabled} />}
    {detail.status === 'FROZEN' && <>
      <section className="panel">
        <h2><Localized>{'Assemble a release from this baseline'}</Localized></h2>
        <p className="muted"><Localized>{'The assembly form opens with this baseline package UUID prefilled; the release still freezes its own snapshot.'}</Localized></p>
        <p><Link href={'/release-assembly?baseline_id=' + encodeURIComponent(detail.baseline_id) + '&software_id=' + encodeURIComponent(detail.software_id)} prefetch={false}>
          <Localized>{'Open the release assembly form'}</Localized></Link></p>
      </section>
      <AssemblyWorkbench operation="baseline-retire" target={baselineNo} submissionEnabled={enabled} />
    </>}
    {detail.status === 'RETIRED' && <section className="panel">
      <p className="notice"><Localized>{'This baseline is retired: new releases cannot copy it, and existing releases keep their recorded use.'}</Localized></p>
    </section>}
  </Localized>;
}