import Link from 'next/link';
import {cookies} from 'next/headers';
import {authConfig, assemblySubmissionConfigured} from '../../lib/browser-auth';
import {resolveSession, SESSION_COOKIE} from '../../lib/browser-session';
import AssemblyWorkbench from '../../components/assembly-workbench';
import {Localized} from '../../components/localized';
import {assemblyDefinitions} from '../../lib/release-assembly-command';

export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const prefill = (value: unknown) => typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : '';

export default async function Page({searchParams}: {searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  const search = await searchParams;
  let config = null;
  try { config = await authConfig(process.env); } catch { /* Do not expose configuration failures. */ }
  const configured = assemblySubmissionConfigured(process.env, config);
  const values = configured ? (await cookies()).getAll(SESSION_COOKIE) : [];
  const identity = configured && config && values.length === 1
    ? await resolveSession(config.session, values[0].value) : null;
  const enabled = configured && identity?.principal.principal_type === 'USER' && identity.read_only_mode === false;
  const initial = {software_id: prefill(search.software_id), baseline_package_id: prefill(search.baseline_id)};
  return <>
    <h1><Localized>{'Release assembly'}</Localized></h1>
    <p className="muted"><Localized>{'Create a release and freeze its first snapshot in one transaction, from an inline manifest or a frozen baseline package.'}</Localized></p>
    <AssemblyWorkbench operation="assemble-release" submissionEnabled={enabled} initialValues={initial} />
    <p className="muted"><Localized>{'Required role'}</Localized></p>
    <p><code>{assemblyDefinitions['assemble-release'].role}</code></p>
    <Link href="/baselines" prefetch={false}><Localized>{'Baseline packages'}</Localized></Link>
  </>;
}