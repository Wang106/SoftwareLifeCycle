import HardwareRegistration from '../../../../components/hardware-registration';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { Localized } from '../../../../components/localized';
import { authConfig, privateDistributionSelectionConfigured } from '../../../../lib/browser-auth';
import { readProjectHardware, SESSION_COOKIE } from '../../../../lib/browser-session';
import { groupHardware, hardwarePath, pageSize } from '../../../../lib/project-hardware';
import { apiGet } from '../../../../lib/api';
import type { OrganizationSummary } from '../../../../lib/organization-views';

export const dynamic = 'force-dynamic';

async function lookup(project: string, customer: string, offset: number) {
  if (!hardwarePath(project, customer, offset)) return { state: 'unavailable' } as const;
  try {
    const config = await authConfig(process.env);
    if (!config || !privateDistributionSelectionConfigured(process.env, config))
      return { state: 'disabled' } as const;
    return await readProjectHardware(config.session, (await cookies()).get(SESSION_COOKIE)?.value,
      project, customer, offset);
  } catch {
    return { state: 'unavailable' } as const;
  }
}

export default async function HardwarePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const customer = typeof query.customer === 'string' ? query.customer : '';
  const offset = query.offset === undefined ? 0 :
    typeof query.offset === 'string' && /^\d{1,6}$/.test(query.offset) ? Number(query.offset) : -1;
  const result = await lookup(id, customer, offset);
  const parent = '/projects/' + encodeURIComponent(id);
  const page = (start: number) => parent + '/hardware?' + new URLSearchParams({customer, offset: String(start)});
  const summary = result.state === 'ready'
    ? await apiGet<OrganizationSummary>('/api/v1/organization-views/projects/' + id + '/summary', {timeoutMs: 3000})
    : null;
  return <Localized>
    <p><Link href={parent}><Localized>{'← Back to project'}</Localized></Link></p>
    <h1><Localized>{'Project BMS hardware'}</Localized></h1>
    {summary?.kind === 'projects' && summary.id === id && summary.customer_id === customer &&
      <p>{summary.customer_name} · {summary.code} · {summary.name}</p>}
    <p className="muted"><Localized>{'Registered combinations only. Check release approval before distribution.'}</Localized></p>
    {result.state === 'disabled' ? <section className="panel"><Localized>{'Private hardware lookup is disabled.'}</Localized></section>
      : result.state === 'signin' ? <section className="panel"><Link href="/account"><Localized>{'Sign in to view hardware'}</Localized></Link></section>
      : result.state !== 'ready' ? <section className="panel"><Localized>{'Hardware unavailable. Check project access or reopen the project.'}</Localized></section>
      : <>
        {process.env.PROJECT_HARDWARE_ASSIGNMENT_MODE === 'enabled' &&
          summary?.kind === 'projects' && summary.id === id && summary.customer_id === customer &&
          <HardwareRegistration key={id+customer} project={id} customer={customer}/>}
        {!result.items.length && <section className="panel"><Localized>{offset ? 'No more assignments.' : 'No hardware assigned to this project.'}</Localized></section>}
        {groupHardware(result.items).map(group => {
          const row = group[0];
          return <section className="panel" key={row.assignment_id}>
            <div className="eyebrow"><Localized>{'Internal project'}</Localized> · {row.internal_project_code}</div>
            <h2>{row.supplier_name} ({row.supplier_code})</h2>
            <div className="kv">
              <span><Localized>{'BMS model'}</Localized></span><b>{row.model_code}</b>
              <span><Localized>{'Hardware versions on this page'}</Localized></span>
              <div>{group.map(item => <span className="status" key={item.assignment_id}>{item.hardware_code}</span>)}</div>
            </div>
          </section>;
        })}
        <div className="top">
          {offset > 0 && <Link prefetch={false} href={page(offset-pageSize)}><Localized>{'← Previous page'}</Localized></Link>}
          {result.hasMore && offset < 100000 && <Link prefetch={false} href={page(offset+pageSize)}><Localized>{'Next page →'}</Localized></Link>}
        </div>
      </>}
  </Localized>;
}
