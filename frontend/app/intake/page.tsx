import Link from 'next/link';
import {Localized} from '../../components/localized';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <>
    <h1><Localized>{'Organization intake'}</Localized></h1>
    <p className="muted"><Localized>{'Three forms that used to require writing rows by hand. Each one sends one exact request and shows the recorded receipt.'}</Localized></p>
    <ul>
      <li><Link href="/intake/create-customer" prefetch={false}><Localized>{'Create a customer'}</Localized></Link>
        <span className="muted"><Localized>{'A customer is the top of the organization tree. Everything else points at it.'}</Localized></span></li>
      <li><Link href="/intake/create-project" prefetch={false}><Localized>{'Create a project'}</Localized></Link>
        <span className="muted"><Localized>{'A project belongs to exactly one customer. A project administrator may only add one inside its own customer.'}</Localized></span></li>
      <li><Link href="/intake/create-change" prefetch={false}><Localized>{'Draft a change request'}</Localized></Link>
        <span className="muted"><Localized>{'The draft is the start of the change chain; the closing step reads this event back to refuse self-closing.'}</Localized></span></li>
    </ul>
    <p className="muted"><Localized>{'Required role'}</Localized></p>
    <p><code>PROJECT_ADMIN</code> <Localized>{'or the platform administrator'}</Localized></p>
  </>;
}
