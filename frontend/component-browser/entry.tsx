// Test-only component entry. This is not a Next route or an authenticated session.
import HardwareRegistration from '../components/hardware-registration';
import {createRoot} from 'react-dom/client';
import AuthorizationApprovalWorkbench from '../components/authorization-approval-workbench';
import {LanguageProvider} from '../components/localized';

const pages:Record<string,{contextEnabled?:boolean;submissionEnabled?:boolean;recoveryEnabled?:boolean}>={
  '/component/hardware':{},
  '/component/approval':{contextEnabled:true,submissionEnabled:true,recoveryEnabled:true},
  '/component/readonly':{contextEnabled:true,submissionEnabled:false,recoveryEnabled:true},
  // Deliberately omit capabilities to exercise the component's default-off props.
  '/component/disabled':{},
};
const props=pages[window.location.pathname];
if(!props||window.location.search||window.location.hash)throw Error('Unsupported component fixture page');
const root=document.getElementById('component-root');
if(!root)throw Error('Missing component fixture root');
createRoot(root).render(<LanguageProvider initialLocale="en">
  <p>Isolated synthetic component fixture. Not a login or production route.</p>
  {window.location.pathname === '/component/hardware'
    ? <HardwareRegistration project="11111111-1111-4111-8111-111111111111" customer="22222222-2222-4222-8222-222222222222"/>
    : <AuthorizationApprovalWorkbench authorizationNo="AUTH-原始" {...props}/>}
</LanguageProvider>);
