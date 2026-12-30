import './globals.css';
import { cookies } from 'next/headers';
import { resolveLocale } from '../lib/i18n';
import { LanguageProvider, Localized } from '../components/localized';
import { NavigationPriorityProvider } from '../components/navigation-priority';
import { AppShell } from '../components/app-shell';

export async function generateMetadata() {
  const locale = resolveLocale((await cookies()).get('slc_language')?.value);
  return { title: locale === 'zh' ? 'SoftwareLifeCycle · 软件生命周期治理' : 'SoftwareLifeCycle · Software lifecycle governance' };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = resolveLocale((await cookies()).get('slc_language')?.value);
  return <html lang={locale === 'zh' ? 'zh-CN' : 'en'}><body>
    <LanguageProvider initialLocale={locale}>
      <NavigationPriorityProvider>
        <AppShell commitTime={process.env.NEXT_PUBLIC_SLC_COMMIT_TIME}><Localized>{children}</Localized></AppShell>
      </NavigationPriorityProvider>
    </LanguageProvider>
  </body></html>;
}
