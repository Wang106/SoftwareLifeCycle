import {cookies} from 'next/headers';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {authConfig,intakeSubmissionConfigured} from '../../../lib/browser-auth';
import {resolveSession,SESSION_COOKIE} from '../../../lib/browser-session';
import IntakeWorkbench from '../../../components/intake-workbench';
import {Localized} from '../../../components/localized';
import {intakeDefinitions,isIntakeOperation} from '../../../lib/intake-command';

export const dynamic = 'force-dynamic';

export default async function Page({params}: {params: Promise<{operation: string}>}) {
  const {operation} = await params;
  if (!isIntakeOperation(operation)) notFound();
  let config = null;
  try { config = await authConfig(process.env); } catch { /* Do not expose configuration failures. */ }
  const configured = intakeSubmissionConfigured(process.env, config);
  const values = configured ? (await cookies()).getAll(SESSION_COOKIE) : [];
  const identity = configured && config && values.length === 1
    ? await resolveSession(config.session, values[0].value) : null;
  const enabled = configured && identity?.principal.principal_type === 'USER' && identity.read_only_mode === false;
  return <>
    <h1><Localized>{'Organization intake'}</Localized></h1>
    <p className="muted"><Localized>{'One customer, one project or one change draft. The API decides whether the signed-in person may create it.'}</Localized></p>
    <IntakeWorkbench operation={operation} submissionEnabled={enabled} />
    <p className="muted"><Localized>{'Required role'}</Localized></p>
    <p><code>{intakeDefinitions[operation].role}</code></p>
    <Link href="/intake" prefetch={false}><Localized>{'Other creation forms'}</Localized></Link>
  </>;
}
