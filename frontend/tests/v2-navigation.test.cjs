'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zh = require('../lib/i18n/zh.json');
const shell = fs.readFileSync(path.join(__dirname, '../components/app-shell.tsx'), 'utf8');
const nav = shell.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
const sections = new Map();
let group;
for (const [,label,attrs,url] of nav.matchAll(/<small><Localized>\{"([^"]+)"\}<\/Localized><\/small>|<Link\b([^>]*?)href="([^"]+)"/g)) {
  if (label) {
    group = [];
    sections.set(label, group);
  } else {
    group.push({url, attrs});
  }
}
const routes = name => sections.get(name).map(link => link.url);

test('platform, issue management and distribution are separate bilingual groups', () => {
  assert.equal(zh['SOFTWARE PLATFORM'], '软件平台');
  assert.equal(zh['ISSUE MANAGEMENT'], '问题管理');
  assert.equal(zh['SOFTWARE DISTRIBUTION'], '软件分发');
  assert.deepEqual(routes('SOFTWARE PLATFORM'), ['/releases/standard', '/releases/application', '/releases/matrix']);
  assert.deepEqual(routes('ISSUE MANAGEMENT'), ['/issues']);
  assert.deepEqual(routes('SOFTWARE DISTRIBUTION'), ['/distribution/deliveries', '/distribution/authorizations']);
});

test('the shared drawer keeps unique active links and omits manufacturing history', () => {
  const links = [...sections.values()].flat();
  assert.equal(new Set(links.map(link => link.url)).size, links.length);
  for (const {attrs} of links) assert.match(attrs, /\bhighlightCurrent\b/);
  assert.doesNotMatch(nav, /href="\/(manufacturing|deployments|production)(\/|")/);
  assert.doesNotMatch(nav, /DELIVERY & PRODUCTION/);
});

test('historical deep links expose only their own list with segment-safe matching', () => {
  assert.ok(nav.includes('<CurrentHistoryLink pathname={pathname} />'));
  const history = shell.slice(shell.indexOf('function CurrentHistoryLink'), shell.indexOf('export function AppShell'));
  for (const url of ['/production/batches', '/production/changeovers', '/deployments', '/manufacturing/sites']) {
    const condition = "pathname === '" + url + "' || pathname?.startsWith('" + url + "/')";
    assert.ok(history.includes('if (' + condition + ') {\n    return <Link allowBackground highlightCurrent href="' + url + '"'));
  }
  assert.ok(history.includes('return null;'));
});
