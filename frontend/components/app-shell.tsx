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

export function AppShell({ children, commitTime }: { children: ReactNode; commitTime?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const appbarRef = useRef<HTMLElement>(null);
  const navId = useId();
  const titleId = useId();
  const inSection = (...paths: string[]) => paths.some(path => pathname === path || pathname?.startsWith(path + '/'));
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
      <Link allowBackground className="brand" href="/">
        <svg aria-hidden="true" viewBox="0 0 36 36"><path fill="#2966ea" d="M2 10 18 1 34 10 18 19Z"/><path fill="#6999ff" d="m2 18 5-3 11 6 11-6 5 3-16 9Z"/><path fill="#1b47ba" d="m2 26 5-3 11 6 11-6 5 3-16 9Z"/></svg>
        <div><Localized>{"SWLC"}</Localized><span><Localized>{"SoftwareLifeCycle"}</Localized></span></div>
      </Link>
      <nav className="nav">
        <small><Localized>{"Personal space"}</Localized></small>
        <Link allowBackground highlightCurrent className="nav-primary" href="/"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"/></svg><Localized>{"My workspace"}</Localized></Link>
        <small><Localized>{"Lifecycle"}</Localized></small>
        <Link allowBackground highlightCurrent className="nav-primary" href="/changes"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6 M9 16h4"/></svg><Localized>{"Requirements"}</Localized></Link>
        <details key={'section-2:'+pathname} open={inSection('/releases/matrix', '/resources', '/baselines')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5"/></svg><Localized>{"Software platform"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/releases/matrix"><Localized>{"Release Matrix"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/resources"><Localized>{"Resources"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/baselines"><Localized>{"Baselines"}</Localized></Link>
        </details>
        <details key={'section-3:'+pathname} open={inSection('/testing/releases', '/testing/dvp')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 3h6 M10 3v7l-7 10q0 1 2 1h14q2 0 2-1l-7-10V3 M7 15h10"/></svg><Localized>{"Test management"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/testing/releases"><Localized>{"Test Releases"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/testing/dvp"><Localized>{"Testing / DVP"}</Localized></Link>
        </details>
        <Link allowBackground highlightCurrent className="nav-primary" href="/issues"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v6 M12 17v.1"/></svg><Localized>{"Issue management"}</Localized></Link>
        <details key={'section-5:'+pathname} open={inSection('/releases/standard', '/releases/application', '/approvals', '/release-decisions')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 12l3 3 5-6"/></svg><Localized>{"Release control"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/releases/standard"><Localized>{"Standard release (SSR)"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/releases/application"><Localized>{"Application release (ASR)"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/approvals"><Localized>{"Approvals"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/release-decisions"><Localized>{"Release Decisions"}</Localized></Link>
        </details>
        <details key={'section-6:'+pathname} open={inSection('/distribution/deliveries', '/distribution/authorizations')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 10l20-8-8 20-3-9z M11 13L22 2"/></svg><Localized>{"Software distribution"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/distribution/deliveries"><Localized>{"Distribution"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/distribution/authorizations"><Localized>{"Authorizations"}</Localized></Link>
        </details>
        <small><Localized>{"Configuration"}</Localized></small>
        <details key={'section-7:'+pathname} open={inSection('/projects', '/customers', '/suppliers', '/intake')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0"/></svg><Localized>{"Master data"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/projects"><Localized>{"Projects"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/customers"><Localized>{"Customers"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/suppliers"><Localized>{"Suppliers"}</Localized></Link>
          <Link allowBackground highlightCurrent href="/intake"><Localized>{"Organization Intake"}</Localized></Link>
        </details>
        <details key={'section-8:'+pathname} open={inSection('/activity')}>
          <summary><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h4m4 0h10 M3 12h11m4 0h3 M3 18h4m4 0h10 M7 4h4v4H7z M14 10h4v4h-4z M7 16h4v4H7z"/></svg><Localized>{"System administration"}</Localized></summary>
          <Link allowBackground highlightCurrent href="/activity"><Localized>{"Activity log"}</Localized></Link>
        </details>
        <Localized>{inSection('/manufacturing/sites','/deployments','/production/changeovers','/production/batches') &&
          <small><Localized>{"Historical records"}</Localized></small>}</Localized>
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
      </nav>
      <div className="sidefoot"><Localized>{"SoftwareLifeCycle"}</Localized></div>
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
      <Localized>{commitTime
        ? <><span><Localized>{'Commit (UTC+8)'}</Localized></span> <code>{commitTime}</code></>
        : <Localized>{'Commit time unavailable'}</Localized>}</Localized>
    </div>
  </div>;
}
