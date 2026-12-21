import Link from 'next/link';
import {cookies} from 'next/headers';
import {authConfig, assemblySubmissionConfigured} from '../../../lib/browser-auth';
import {resolveSession, SESSION_COOKIE} from '../../../lib/browser-session';
import AssemblyWorkbench from '../../../components/assembly-workbench';
import {Localized} from '../../../components/localized';
import {assemblyDefinitions} from '../../../lib/release-assembly-command';

export const dynamic = 'force-dynamic';

export default async function Page() {
  let config = null;
  try { config = await authConfig(process.env); } catch { /* Do not expose configuration failures. */ }
  const configured = assemblySubmissionConfigured(process.env, config);
  const values = configured ? (await cookies()).getAll(SESSION_COOKIE) : [];
  const identity = configured && config && values.length === 1
    ? await resolveSession(config.session, values[0].value) : null;
  const enabled = configured && identity?.principal.principal_type === 'USER' && identity.read_only_mode === false;
  return <>
    <h1><Localized>{'Baseline packages'}</Localized></h1>
    <p className="muted"><Localized>{'One baseline draft. The API decides whether the signed-in person may write it.'}</Localized></p>
    <AssemblyWorkbench operation="baseline-create" submissionEnabled={enabled} />
    <p className="muted"><Localized>{'Required role'}</Localized></p>
    <p><code>{assemblyDefinitions['baseline-create'].role}</code></p>
    <Link href="/baselines" prefetch={false}><Localized>{'All baseline packages'}</Localized></Link>
  </>;
}