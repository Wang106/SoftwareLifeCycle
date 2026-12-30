'use client';

import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Localized } from './localized';
import { PriorityLink as Link } from './navigation-priority';

const NARROW_NAV = '(max-width: 900px)';

function linkTarget(target: EventTarget | null) {
  const node = target as { closest?: (selector: string) => unknown } | null;
  return Boolean(node && typeof node.closest === 'function' && node.closest('a[href]'));
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const appbarRef = useRef<HTMLElement>(null);
  const navId = useId();
  const titleId = useId();
  const drawer = open && narrow;

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(NARROW_NAV);
    const sync = () => {
      setNarrow(query.matches);
      if (!query.matches) setOpen(false);
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const bar = appbarRef.current;
    if (!bar || typeof bar.getBoundingClientRect !== 'function') return;
    const root = document.documentElement;
    const sync = () => {
      const bottom = bar.getBoundingClientRect().bottom;
      root.style.setProperty('--appbar-bottom', `${Math.max(0, Math.round(bottom))}px`);
    };
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
    };
  }, []);

  useEffect(() => {
    if (!drawer) return;
    asideRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [drawer]);

  function toggle() {
    const matches = typeof window.matchMedia === 'function' && window.matchMedia(NARROW_NAV).matches;
    setNarrow(matches);
    setOpen(current => (matches ? !current : false));
  }

  function onAsideClick(event: MouseEvent<HTMLElement>) {
    if (linkTarget(event.target)) setOpen(false);
  }

  return <div className={drawer ? 'shell nav-open' : 'shell'}>
    <aside ref={asideRef} id={navId} className="side" tabIndex={drawer ? -1 : undefined} role={drawer ? 'dialog' : undefined} aria-modal={drawer ? true : undefined} aria-labelledby={titleId} onClick={onAsideClick}>
      <p id={titleId} className="nav-drawer-title"><Localized>{'Primary navigation'}</Localized></p>
      <Link allowBackground className="brand" href="/"><Localized>{"SoftwareLifeCycle"}</Localized><span><Localized>{"Automotive Governance"}</Localized></span></Link>
      <nav className="nav">
        <small><Localized>{"WORKSPACE"}</Localized></small>
        <Link allowBackground highlightCurrent href="/"><Localized>{"Dashboard"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/changes"><Localized>{"Changes"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/testing/dvp"><Localized>{"Testing / DVP"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/testing/releases"><Localized>{"Test Releases"}</Localized></Link>
        <small><Localized>{"SOFTWARE PLATFORM"}</Localized></small>
        <Link allowBackground highlightCurrent href="/releases/standard"><Localized>{"Standard Releases"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/releases/application"><Localized>{"Application Releases"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/releases/matrix"><Localized>{"Release Matrix"}</Localized></Link>
        <small><Localized>{"ISSUE MANAGEMENT"}</Localized></small>
        <Link allowBackground highlightCurrent href="/issues"><Localized>{"Issues"}</Localized></Link>
        <small><Localized>{"ORGANIZATION"}</Localized></small>
        <Link allowBackground highlightCurrent href="/suppliers"><Localized>{"Suppliers"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/customers"><Localized>{"Customers"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/projects"><Localized>{"Projects"}</Localized></Link>
        <small><Localized>{"SOFTWARE DISTRIBUTION"}</Localized></small>
        <Link allowBackground highlightCurrent href="/distribution/deliveries"><Localized>{"Distribution"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/distribution/authorizations"><Localized>{"Authorizations"}</Localized></Link>
        <Localized>{(pathname === '/manufacturing/sites' || pathname?.startsWith('/manufacturing/sites/')) && (
          <Link allowBackground highlightCurrent href="/manufacturing/sites"><Localized>{"Manufacturing Sites"}</Localized></Link>
        )}</Localized>
        <Localized>{(pathname === '/deployments' || pathname?.startsWith('/deployments/')) && (
          <Link allowBackground highlightCurrent href="/deployments"><Localized>{"Deployments"}</Localized></Link>
        )}</Localized>
        <Localized>{(pathname === '/production/changeovers' || pathname?.startsWith('/production/changeovers/')) && (
          <Link allowBackground highlightCurrent href="/production/changeovers"><Localized>{"Software Changeovers"}</Localized></Link>
        )}</Localized>
        <Localized>{(pathname === '/production/batches' || pathname?.startsWith('/production/batches/')) && (
          <Link allowBackground highlightCurrent href="/production/batches"><Localized>{"Production Batches"}</Localized></Link>
        )}</Localized>
        <small><Localized>{"GOVERNANCE"}</Localized></small>
        <Link allowBackground highlightCurrent href="/approvals"><Localized>{"Approvals"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/release-decisions"><Localized>{"Release Decisions"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/resources"><Localized>{"Resources"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/activity"><Localized>{"Activity"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/intake"><Localized>{"Organization Intake"}</Localized></Link>
        <Link allowBackground highlightCurrent href="/baselines"><Localized>{"Baselines"}</Localized></Link>
      </nav>
      <div className="sidefoot"><Localized>{"V1 · Local First"}</Localized></div>
    </aside>
    <Localized>{drawer ? <button type="button" className="nav-backdrop" onClick={() => setOpen(false)}><span className="nav-drawer-title"><Localized>{'Dismiss navigation'}</Localized></span></button> : null}</Localized>
    <main className="main">
      <header className="appbar" ref={appbarRef}>
        <button ref={toggleRef} type="button" className="nav-toggle" aria-expanded={drawer} aria-controls={navId} onClick={toggle}>
          <span className={drawer ? 'nav-toggle-icon nav-toggle-icon-close' : 'nav-toggle-icon'} aria-hidden="true" />
          <span className={drawer ? 'nav-drawer-title' : undefined} aria-hidden={drawer ? true : undefined}><Localized>{'Menu'}</Localized></span>
          <span className={drawer ? undefined : 'nav-drawer-title'} aria-hidden={drawer ? undefined : true}><Localized>{'Close menu'}</Localized></span>
        </button>
        <Link allowBackground className="search" href="/search"><Localized>{"⌕ Search software, release, issue…"}</Localized></Link>
        <div className="appactions">
          <Link allowBackground href="/account"><Localized>{"Account"}</Localized></Link>
          <Link allowBackground href="/create"><Localized>{"＋ Create"}</Localized></Link>
          <Link allowBackground href="/activity"><Localized>{"◉"}</Localized></Link>
        </div>
      </header>
      <div className="content" inert={drawer ? true : undefined}><Localized>{children}</Localized></div>
    </main>
    <div className="commit-stamp">
      <Localized>{process.env.NEXT_PUBLIC_SLC_COMMIT_TIME
        ? <><span><Localized>{'Commit (UTC+8)'}</Localized></span> <code>{process.env.NEXT_PUBLIC_SLC_COMMIT_TIME}</code></>
        : <Localized>{'Commit time unavailable'}</Localized>}</Localized>
    </div>
  </div>;
}
