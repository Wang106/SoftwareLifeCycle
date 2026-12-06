import {cookies} from 'next/headers';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {authConfig,requestChainSubmissionConfigured} from '../../../../lib/browser-auth';
import {resolveSession,SESSION_COOKIE} from '../../../../lib/browser-session';
import RequestChainWorkbench from '../../../../components/request-chain-workbench';
import {Localized} from '../../../../components/localized';
import {chainDefinitions,isChainOperation} from '../../../../lib/request-chain-command';

export const dynamic = 'force-dynamic';

export default async function Page({params}: {params: Promise<{operation: string; target: string}>}) {
  const {operation, target} = await params;
  if (!isChainOperation(operation)) notFound();
  let config = null;
  try { config = await authConfig(process.env); } catch { /* Do not expose configuration failures. */ }
  const configured = requestChainSubmissionConfigured(process.env, config);
  const values = configured ? (await cookies()).getAll(SESSION_COOKIE) : [];
  const identity = configured && config && values.length === 1
    ? await resolveSession(config.session, values[0].value) : null;
  const enabled = configured && identity?.principal.principal_type === 'USER' && identity.read_only_mode === false;
  return <>
    <h1><Localized>{'Request chain action'}</Localized></h1>
    <p className="muted"><Localized>{"One transition of one application request chain. The API decides whether the signed-in person holds the required project role."}</Localized></p>
    <RequestChainWorkbench operation={operation} target={target} submissionEnabled={enabled} />
    <p className="muted"><Localized>{'Required role'}</Localized></p>
    <p><code>{chainDefinitions[operation].role}</code></p>
    <Link href="/activity" prefetch={false}><Localized>{'Open recorded activity'}</Localized></Link>
  </>;
}
