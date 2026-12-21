import Link from 'next/link';
import { Localized } from '../../components/localized';

const forms = [
  { title: 'Freeze Snapshot', description: 'Freeze a release snapshot directly. A software change request and a DVP plan are not required.', href: '/commands?operation=snapshot' },
  { title: 'Application Release', description: 'Prepare an empty application release draft. Project and standard release are optional.', href: '/releases/application/new' },
  { title: 'Release Assembly', description: 'Create a standard or application release and freeze its first snapshot in one transaction, from an inline manifest or a frozen baseline package.', href: '/release-assembly' },
  { title: 'Baseline Package', description: 'Draft a reusable manifest template, then freeze it so releases can copy it.', href: '/baselines/new' },
  { title: 'Prepare controlled request', description: 'Choose from fourteen existing lifecycle request forms.', href: '/commands' },
  { title: 'Test Release', description: 'Prepare a test release draft from an exact frozen snapshot.', href: '/commands?operation=test-release' },
  { title: 'Delivery Packages', description: 'Prepare a recipient-specific delivery package revision.', href: '/commands?operation=delivery' },
  { title: 'Production Authorizations', description: 'Prepare a production authorization for an exact distribution.', href: '/commands?operation=authorization' },
];
const planned = [
  { title: 'Software Change Request', href: '/changes' },
  { title: 'Issue', href: '/issues' },
  { title: 'DVP Plan', href: '/testing/dvp' },
];

export default function Page() {
  return <>
    <div className="top"><div>
      <div className="eyebrow"><Localized>{'CREATE'}</Localized></div>
      <h1><Localized>{'Create lifecycle record'}</Localized></h1>
      <p className="muted"><Localized>{'Available forms prepare requests. Submission still requires an approved signed-in environment; the public demo remains read-only.'}</Localized></p>
      <p className="muted"><Localized>{'Start at Create → Application Release. After a successful component declaration, separately confirm private file upload in an approved, signed-in environment with upload enabled. Resource references do not upload or store files.'}</Localized></p>
    </div></div>
    <div className="creategrid"><Localized>{forms.map(item =>
      <Link className="createcard" href={item.href} prefetch={false} key={item.title}>
        <b><Localized>{item.title}</Localized></b>
        <span><Localized>{item.description}</Localized></span>
        <strong className="createaction"><Localized>{'Open form'}</Localized></strong>
      </Link>
    )}</Localized><Localized>{planned.map(item =>
      <article className="createcard createcard-unavailable" key={item.title}>
        <b><Localized>{item.title}</Localized></b>
        <span><Localized>{'Creation form not implemented'}</Localized></span>
        <Link className="createbrowse" href={item.href} prefetch={false}><Localized>{'Browse existing records'}</Localized></Link>
      </article>
    )}</Localized></div>
  </>;
}
