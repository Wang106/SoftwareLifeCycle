'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { renderToStaticMarkup } = require('react-dom/server');

const css = fs.readFileSync('app/globals.css', 'utf8');
const shellSource = fs.readFileSync('components/app-shell.tsx', 'utf8');
const layout = fs.readFileSync('app/layout.tsx', 'utf8');
const dictionary = require('../lib/i18n/zh.json');
const narrowAt = css.indexOf('@media(max-width:900px)');

test('desktop shell keeps the sticky rail and does not show the menu button', () => {
  assert.match(css, /\.shell\{[^}]*grid-template-columns:248px 1fr/);
  assert.match(css, /\.side\{[^}]*position:sticky[^}]*overflow-y:auto[^}]*display:flex/);
  assert.ok(css.indexOf('.nav-toggle{display:none}') >= 0 && css.indexOf('.nav-toggle{display:none}') < narrowAt);
  assert.match(layout, /<AppShell commitTime=\{process\.env\.NEXT_PUBLIC_SLC_COMMIT_TIME\}><Localized>\{children\}<\/Localized><\/AppShell>/);
  assert.doesNotMatch(layout, /className="side"|className="nav-toggle"/);
});

test('narrow layout keeps the rail closed until the drawer class opens it below the top bar', () => {
  const block = css.slice(narrowAt).match(/@media\(max-width:900px\)\{([\s\S]*?)\}\s*@media\(max-width:520px\)/);
  assert.ok(block, 'narrow shell rules stay in the 900px block');
  assert.match(block[1], /\.side\{display:none\}/);
  assert.match(block[1], /\.nav-toggle\{display:inline-flex/);
  assert.match(block[1], /\.shell\.nav-open \.side\{[^}]*display:flex;position:fixed[^}]*top:var\(--appbar-bottom,60px\)/);
  assert.match(block[1], /\.shell\.nav-open \.nav-backdrop\{[^}]*position:fixed[^}]*top:var\(--appbar-bottom,60px\)/);
  assert.doesNotMatch(css.slice(0, narrowAt), /\.side\{display:none\}/);
});

function harness() {
  let pathname = '/';
  let mediaMatches = true;
  const values = [];
  const effects = [];
  const scheduled = new Map();
  const keydown = [];
  const mediaListeners = [];
  let index = 0;
  let tree;
  const documentStub = {
    documentElement: { style: { setProperty() {} } },
    body: { style: { overflow: '' } },
    addEventListener(type, fn) { if (type === 'keydown') keydown.push(fn); },
    removeEventListener(type, fn) {
      const at = keydown.indexOf(fn);
      if (at >= 0) keydown.splice(at, 1);
    },
  };
  const windowStub = {
    matchMedia() {
      return {
        get matches() { return mediaMatches; },
        addEventListener(type, fn) { if (type === 'change') mediaListeners.push(fn); },
        removeEventListener(type, fn) {
          const at = mediaListeners.indexOf(fn);
          if (at >= 0) mediaListeners.splice(at, 1);
        },
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const hooks = {
    useState(initial) {
      const i = index++;
      if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial;
      return [values[i], next => { values[i] = typeof next === 'function' ? next(values[i]) : next; }];
    },
    useRef(initial) {
      const i = index++;
      if (!(i in values)) values[i] = { current: initial };
      return values[i];
    },
    useId() {
      const i = index++;
      if (!(i in values)) values[i] = 'nav-id-' + i;
      return values[i];
    },
    useEffect(fn, deps) {
      const i = index++;
      const old = effects[i];
      const changed = !old || !deps || deps.some((dep, j) => !Object.is(dep, old.deps[j]));
      if (changed) scheduled.set(i, { fn, deps: deps ? [...deps] : deps });
      else scheduled.delete(i);
    },
  };
  const code = ts.transpileModule(shellSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const sandbox = {
    exports: {},
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime' || name === 'react/jsx-dev-runtime') return require(name);
      if (name === 'next/navigation') return { usePathname: () => pathname };
      if (name === './localized') return { Localized: ({ children }) => children };
      if (name === './navigation-priority') {
        return {
          PriorityLink: ({ href, children, allowBackground, highlightCurrent, ...props }) =>
            require('react/jsx-runtime').jsx('a', { ...props, href, children }),
        };
      }
      return require(name);
    },
    window: windowStub,
    document: documentStub,
  };
  vm.runInNewContext(code, sandbox, { filename: 'app-shell.js' });
  function nodes(node) {
    if (arguments.length === 0) node = tree;
    if (Array.isArray(node)) return node.flatMap(item => nodes(item));
    if (!node || typeof node !== 'object') return [];
    return [node, ...nodes(node.props?.children)];
  }
  function text(node) {
    if (Array.isArray(node)) return node.map(text).join('');
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (node && typeof node === 'object') return text(node.props?.children);
    return '';
  }
  function draw() {
    index = 0;
    tree = sandbox.exports.AppShell({ children: 'PAGE' });
    return tree;
  }
  function flush() {
    const batch = [...scheduled.entries()];
    scheduled.clear();
    for (const [i, next] of batch) {
      const old = effects[i];
      if (typeof old?.cleanup === 'function') old.cleanup();
      effects[i] = { deps: next.deps, cleanup: next.fn() };
    }
  }
  function visibleLabel() {
    return nodes(button()).find(node => node.type === 'span' && node.props['aria-hidden'] !== true && !String(node.props.className || '').includes('nav-toggle-icon'));
  }
  function button() { return nodes().find(node => node.type === 'button' && node.props.className === 'nav-toggle'); }
  function backdrop() { return nodes().find(node => node.props?.className === 'nav-backdrop'); }
  function aside() { return nodes().find(node => node.type === 'aside'); }
  draw();
  return {
    draw, flush, button, backdrop, aside, nodes, text, keydown, mediaListeners, document: documentStub,
    html() { return renderToStaticMarkup(tree); },
    setPath(next) { pathname = next; },
    setMedia(matches) { mediaMatches = matches; },
    open() { button().props.onClick(); draw(); },
    visibleLabel,
    content() { return nodes().find(node => node.props?.className === 'content'); },
    shellClass() { return tree.props.className; },
  };
}

const workspaceRoutes = [
  "/",
  "/changes",
  "/testing/dvp",
  "/testing/releases",
  "/releases/standard",
  "/releases/application",
  "/releases/matrix",
  "/issues",
  "/suppliers",
  "/customers",
  "/projects",
  "/distribution/deliveries",
  "/distribution/authorizations",
  "/approvals",
  "/release-decisions",
  "/resources",
  "/activity",
  "/intake",
  "/baselines"
];
function visibleRoutes(h) {
  const nav = h.nodes().find(node => node.props?.className === 'nav');
  return Array.from(h.nodes(nav), node => node.props?.href).filter(href => typeof href === 'string');
}

test('history deep links add only the current list on desktop and mobile', () => {
  for (const narrow of [false, true]) {
    const h = harness();
    h.flush();
    h.setMedia(narrow);
    h.draw();
    if (narrow) h.open();
    for (const url of ["/manufacturing/sites","/deployments","/production/changeovers","/production/batches"]) {
      for (const path of [url, url + '/record/history']) {
        h.setPath(path);
        h.draw();
        assert.deepEqual(visibleRoutes(h).sort(), [...workspaceRoutes, url].sort());
      }
      h.setPath(url + '-archive');
      h.draw();
      assert.deepEqual(visibleRoutes(h), workspaceRoutes);
    }
  }
});

test('menu stays closed on a wide viewport and opens an accessible drawer on a narrow one', () => {
  const h = harness();
  h.flush();
  h.draw();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.button().props.type, 'button');
  assert.equal(h.button().props['aria-expanded'], false);
  assert.equal(h.button().props['aria-controls'], h.aside().props.id);
  assert.equal(h.aside().props['aria-labelledby'], h.nodes().find(node => node.props?.className === 'nav-drawer-title' && node.props.id)?.props.id);
  assert.equal(h.backdrop(), undefined);
  assert.equal(h.aside().props.role, undefined);
  assert.equal(h.content().props.inert, undefined);
  assert.equal(h.text(h.visibleLabel()), 'Menu');
  assert.deepEqual(visibleRoutes(h), workspaceRoutes);
  h.setMedia(false);
  h.open();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.button().props['aria-expanded'], false);
  h.setMedia(true);
  h.open();
  assert.equal(h.shellClass(), 'shell nav-open');
  assert.equal(h.button().props['aria-expanded'], true);
  assert.equal(h.aside().props.role, 'dialog');
  assert.equal(h.aside().props['aria-modal'], true);
  assert.equal(h.aside().props.tabIndex, -1);
  assert.equal(h.content().props.inert, true);
  assert.equal(h.backdrop().props.type, 'button');
  assert.equal(h.text(h.visibleLabel()), 'Close menu');
  assert.ok(h.text(h.backdrop()).includes('Dismiss navigation'));
  const html = h.html();
  assert.match(html, /class="shell nav-open"/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, />PAGE</);
});

test('backdrop, navigation link, Escape and route change close the drawer and restore scrolling', () => {
  const h = harness();
  h.flush();
  h.setMedia(true);
  h.open();
  h.flush();
  assert.equal(h.document.body.style.overflow, 'hidden');
  assert.equal(h.keydown.length, 1);
  h.backdrop().props.onClick();
  h.draw();
  h.flush();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.backdrop(), undefined);
  assert.equal(h.document.body.style.overflow, '');
  assert.equal(h.keydown.length, 0);

  h.open();
  h.aside().props.onClick({ target: { closest: () => null } });
  h.draw();
  assert.equal(h.shellClass(), 'shell nav-open');
  h.aside().props.onClick({ target: { closest: selector => (selector === 'a[href]' ? {} : null) } });
  h.draw();
  h.flush();
  assert.equal(h.shellClass(), 'shell');

  h.open();
  h.flush();
  h.keydown[0]({ key: 'Enter' });
  h.draw();
  assert.equal(h.shellClass(), 'shell nav-open');
  h.keydown[0]({ key: 'Escape' });
  h.draw();
  h.flush();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.document.body.style.overflow, '');

  h.open();
  h.flush();
  h.setPath('/projects');
  h.draw();
  h.flush();
  h.draw();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.button().props['aria-expanded'], false);
});

test('crossing back to a wide viewport closes an open drawer', () => {
  const h = harness();
  h.flush();
  h.draw();
  h.setMedia(true);
  h.open();
  h.flush();
  assert.equal(h.mediaListeners.length, 1);
  h.setMedia(false);
  h.mediaListeners[0]();
  h.draw();
  assert.equal(h.shellClass(), 'shell');
  assert.equal(h.button().props['aria-expanded'], false);
  assert.equal(h.aside().props.role, undefined);
});

test('menu copy is wrapped for localization and has Chinese text', () => {
  for (const label of ['Menu', 'Close menu', 'Dismiss navigation', 'Primary navigation']) {
    assert.match(shellSource, new RegExp(`\\{'${label}'\\}`));
    assert.match(dictionary[label], /[\u4e00-\u9fff]/);
  }
});
