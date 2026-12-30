'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zh = require('../lib/i18n/zh.json');
const shell = fs.readFileSync(path.join(__dirname, '../components/app-shell.tsx'), 'utf8');
const nav = shell.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
const expected = [
  [
    "My workspace",
    "工作台",
    [
      "/"
    ]
  ],
  [
    "Requirements",
    "需求管理",
    [
      "/changes"
    ]
  ],
  [
    "Software platform",
    "软件平台",
    [
      "/releases/matrix",
      "/resources",
      "/baselines"
    ]
  ],
  [
    "Test management",
    "测试管理",
    [
      "/testing/releases",
      "/testing/dvp"
    ]
  ],
  [
    "Issue management",
    "问题管理",
    [
      "/issues"
    ]
  ],
  [
    "Release control",
    "软件受控",
    [
      "/releases/standard",
      "/releases/application",
      "/approvals",
      "/release-decisions"
    ]
  ],
  [
    "Software distribution",
    "软件分发",
    [
      "/distribution/deliveries",
      "/distribution/authorizations"
    ]
  ],
  [
    "Master data",
    "基础资料",
    [
      "/projects",
      "/customers",
      "/suppliers",
      "/intake"
    ]
  ],
  [
    "System administration",
    "系统管理",
    [
      "/activity"
    ]
  ]
];
test('A02 preserves nine bilingual destinations in order and maps every existing link',()=>{
  const sections=[...nav.matchAll(/<Link [^\n]*className="nav-primary"[^\n]*<\/Link>|<details [\s\S]*?<\/details>/g)];
  assert.equal(sections.length,9);
  sections.forEach(([block],i)=>{
    const [key,label,routes]=expected[i];
    assert.equal(block.match(/<Localized>\{"([^"]+)"\}/)[1],key);
    assert.equal(zh[key],label);
    assert.deepEqual([...block.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),routes);
    if(block.startsWith('<details')){
      const triggers=block.match(/open=\{inSection\((.*?)\)\}/)[1];
      assert.deepEqual([...triggers.matchAll(/'([^']+)'/g)].map(m=>m[1]),routes);
    }
  });
  assert.deepEqual([...nav.matchAll(/<small><Localized>\{"([^"]+)"\}/g)].map(m=>zh[m[1]]),
    ['个人空间','生命周期','配置','历史记录']);
});
test('the shared drawer keeps unique active links across all destinations', () => {
  const links=[...nav.matchAll(/<Link\b([^>]*?)href="([^"]+)"/g)];
  assert.equal(links.length,23);
  assert.equal(new Set(links.map(link=>link[2])).size,links.length);
  for (const [,attrs] of links) assert.match(attrs, /\bhighlightCurrent\b/);
  assert.doesNotMatch(nav,/DELIVERY & PRODUCTION/);
});
